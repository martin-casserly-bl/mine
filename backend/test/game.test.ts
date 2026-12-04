import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { once } from 'node:events';
import supertest from 'supertest';
import { createApp } from '../src/app.js';
import { ApiError, Store } from '../src/store.js';
import { AVATAR_IDS, type Snapshot } from '../../shared/types.js';

test('the server settles an active claim when the seagull pecks', () => {
  let now = 1000;
  const store = new Store(':memory:', () => now);
  try {
    const alice = store.createUser('Alice');
    const bob = store.createUser('Bob');
    const first = store.claim(alice.user);
    assert.ok(AVATAR_IDS.includes(alice.user.avatar));
    assert.equal(first.claim?.avatar, alice.user.avatar);
    now += 1234;
    assert.equal(store.snapshot().claim?.startedAt, 1000);
    assert.equal(store.userForToken(alice.token)?.numberOfClicks, 0);
    assert.throws(() => store.claim(bob.user), (error: unknown) => error instanceof ApiError && error.status === 409);
    assert.throws(() => store.claim(alice.user), (error: unknown) => error instanceof ApiError && error.status === 409);
    assert.equal(store.snapshot().claim?.id, first.claim?.id);
    assert.equal(store.userForToken(alice.token)?.numberOfClicks, 0);
    assert.ok(first.seagull);
    assert.equal(store.advanceSeagull(), null);
    now = first.seagull.pecksAt;
    const cancelled = store.advanceSeagull();
    assert.ok(cancelled);
    assert.equal(cancelled.claim, null);
    const duration = first.seagull.pecksAt - 1000;
    assert.equal(cancelled.lastTimeClaimed, duration);
    assert.equal(cancelled.longestTimeClaimed, duration);
    assert.deepEqual(store.userForToken(alice.token), { ...alice.user, numberOfClicks: 1, totalTimeClaimed: duration });
    assert.equal(store.advanceSeagull(), null);
    now += 10000;
    assert.equal(store.userForToken(alice.token)?.totalTimeClaimed, duration);
  } finally { store.close(); }
});

test('a same-user click cannot restart an active claim timer', () => {
  let now = 1000;
  const store = new Store(':memory:', () => now);
  try {
    const { user, token } = store.createUser('Alice');
    const first = store.claim(user);
    now += 100;
    assert.throws(() => store.claim(user), (error: unknown) => error instanceof ApiError && error.status === 409);
    assert.equal(store.snapshot().claim?.id, first.claim?.id);
    assert.equal(store.snapshot().claim?.startedAt, 1000);
    assert.equal(store.userForToken(token)?.numberOfClicks, 0);
    assert.ok(first.seagull);
    now = first.seagull.pecksAt;
    store.advanceSeagull();
    assert.equal(store.userForToken(token)?.totalTimeClaimed, now - 1000);
  } finally { store.close(); }
});

test('leaderboard is computed as a deterministic top ten ordered by total time, then clicks', () => {
  let now = 1000;
  let randomness = 0;
  let chooseBehavior = true;
  const store = new Store(':memory:', () => now, () => {
    chooseBehavior = !chooseBehavior;
    return chooseBehavior ? randomness : 0;
  });
  try {
    for (let i = 0; i < 12; i++) {
      const { user } = store.createUser(`User${String(i).padStart(2, '0')}`);
      randomness = i / 12;
      const claim = store.claim(user);
      assert.ok(claim.seagull);
      now = claim.seagull.pecksAt;
      store.advanceSeagull();
    }
    const board = store.snapshot().leaderboard;
    assert.equal(board.length, 10);
    assert.equal(board[0].username, 'User11');
    assert.equal(board[9].username, 'User02');
    assert.deepEqual(Object.keys(board[0]).sort(), ['avatar', 'numberOfClicks', 'totalTimeClaimed', 'username']);
    const { user } = store.createUser('Tied');
    randomness = 0;
    for (let i = 0; i < 2; i++) {
      const claim = store.claim(user);
      assert.ok(claim.seagull);
      now = claim.seagull.pecksAt;
      store.advanceSeagull();
    }
    assert.equal(store.snapshot().leaderboard[0].username, 'Tied');
  } finally { store.close(); }
});

test('users, sessions, statistics and an active claim survive reopening SQLite', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mine-test-'));
  const filename = path.join(directory, 'mine.sqlite');
  let now = 1000;
  let store = new Store(filename, () => now);
  try {
    const { user, token } = store.createUser('Persistent');
    const claim = store.claim(user);
    store.close();
    now += 2500;
    store = new Store(filename, () => now);
    assert.equal(store.snapshot().claim?.id, claim.claim?.id);
    assert.equal(store.userForToken(token)?.avatar, user.avatar);
    assert.ok(claim.seagull);
    assert.deepEqual(store.snapshot().seagull, claim.seagull);
    now = claim.seagull.pecksAt;
    store.advanceSeagull();
    assert.equal(store.userForToken(token)?.totalTimeClaimed, now - 1000);
    assert.equal(store.userForToken('invalid'), null);
    now += 31 * 86400_000;
    assert.equal(store.userForToken(token), null);
  } finally {
    store.close();
    rmSync(directory, { recursive: true });
  }
});

test('existing users receive a stable default avatar when the database is upgraded', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mine-test-'));
  const filename = path.join(directory, 'mine.sqlite');
  const legacyDb = new DatabaseSync(filename);
  legacyDb.exec(`
    CREATE TABLE users (
      id TEXT PRIMARY KEY,
      username TEXT NOT NULL COLLATE NOCASE UNIQUE,
      number_of_clicks INTEGER NOT NULL DEFAULT 0,
      total_time_claimed INTEGER NOT NULL DEFAULT 0
    );
    INSERT INTO users (id, username) VALUES ('legacy', 'Legacy');
  `);
  legacyDb.close();
  const store = new Store(filename);
  try {
    assert.equal(store.snapshot().leaderboard.find(entry => entry.username === 'Legacy')?.avatar, 'crab');
  } finally {
    store.close();
    rmSync(directory, { recursive: true });
  }
});

test('an active legacy claim receives a seagull without losing its statistics', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mine-test-'));
  const filename = path.join(directory, 'mine.sqlite');
  const legacyDb = new DatabaseSync(filename);
  legacyDb.exec(`
    CREATE TABLE users (id TEXT PRIMARY KEY, username TEXT NOT NULL UNIQUE,
      avatar TEXT NOT NULL DEFAULT 'crab', number_of_clicks INTEGER NOT NULL DEFAULT 0,
      total_time_claimed INTEGER NOT NULL DEFAULT 0);
    INSERT INTO users VALUES ('user', 'Legacy', 'crab', 2, 500);
    CREATE TABLE game (id INTEGER PRIMARY KEY, revision INTEGER NOT NULL DEFAULT 0, claim_id TEXT,
      user_id TEXT, started_at INTEGER, last_time INTEGER, longest_time INTEGER);
    INSERT INTO game VALUES (1, 3, 'claim', 'user', 1000, 100, 200);
  `);
  legacyDb.close();
  const store = new Store(filename, () => 2000, () => 0);
  try {
    const snapshot = store.snapshot();
    assert.equal(snapshot.claim?.id, 'claim');
    assert.equal(snapshot.seagull?.claimId, 'claim');
    assert.equal(snapshot.seagull?.startsAt, 4500);
    assert.equal(snapshot.leaderboard[0].totalTimeClaimed, 500);
    assert.equal(snapshot.revision, 4);
  } finally {
    store.close();
    rmSync(directory, { recursive: true });
  }
});

test('restart resumes a shot and settles an overdue claim without connected clients', () => {
  const directory = mkdtempSync(path.join(tmpdir(), 'mine-test-'));
  const filename = path.join(directory, 'mine.sqlite');
  let now = 1000;
  let store = new Store(filename, () => now, () => 0);
  let closeStreams: (() => void) | undefined;
  try {
    const { user, token } = store.createUser('Persistent');
    const claimed = store.claim(user);
    assert.ok(claimed.seagull);
    now = claimed.seagull.startsAt;
    store.shoot(user, claimed.seagull.id);
    store.close();
    now += 1000 + 2500 + 4440 + 500;
    store = new Store(filename, () => now, () => 0);
    ({ closeStreams } = createApp(store));
    const settled = store.snapshot();
    assert.equal(settled.claim, null);
    assert.equal(settled.seagull, null);
    assert.equal(store.userForToken(token)?.numberOfClicks, 1);
    assert.equal(store.userForToken(token)?.totalTimeClaimed, now - 1000 - 500);
  } finally {
    closeStreams?.();
    store.close();
    rmSync(directory, { recursive: true });
  }
});

test('the server pecks when no clients are connected', async () => {
  let now = 1000;
  const store = new Store(':memory:', () => now, () => 0);
  const { user, token } = store.createUser('Absent');
  const claimed = store.claim(user);
  assert.ok(claimed.seagull);
  now = claimed.seagull.pecksAt - 20;
  const { closeStreams } = createApp(store);
  try {
    now = claimed.seagull.pecksAt;
    await new Promise(resolve => setTimeout(resolve, 100));
    assert.equal(store.snapshot().claim, null);
    assert.equal(store.userForToken(token)?.numberOfClicks, 1);
  } finally { closeStreams(); store.close(); }
});

test('only the claim owner can shoot the seagull, and a shot is accepted once', async () => {
  let now = 1000;
  const store = new Store(':memory:', () => now, () => 0);
  const { app, closeStreams } = createApp(store);
  try {
    const anonymous = supertest(app);
    await anonymous.post('/api/claims').send({ userId: 'made-up' }).expect(401);
    await anonymous.post('/api/users').send({ username: '<script>' }).expect(400);
    await anonymous.post('/api/users').set('Content-Type', 'application/json').send('{').expect(400);
    await anonymous.post('/api/users').send({ username: 'a'.repeat(3000) }).expect(413);
    await anonymous.post('/api/users').set('Origin', 'https://elsewhere.test').send({ username: 'Alice' }).expect(403);
    const alice = supertest.agent(app);
    const bob = supertest.agent(app);
    const aliceCreated = await alice.post('/api/users').send({ username: 'Alice' }).expect(201);
    assert.ok(AVATAR_IDS.includes(aliceCreated.body.user.avatar));
    assert.match(String(aliceCreated.headers['set-cookie']), /HttpOnly/);
    await anonymous.post('/api/users').send({ username: 'alice' }).expect(409);
    await alice.post('/api/users').send({ username: 'Second' }).expect(409);
    const bobCreated = await bob.post('/api/users').send({ username: 'Bob' }).expect(201);
    assert.ok(AVATAR_IDS.includes(bobCreated.body.user.avatar));
    const responses = await Promise.all([
      alice.post('/api/claims').send({}),
      bob.post('/api/claims').send({}),
    ]);
    assert.deepEqual(responses.map(response => response.status).sort(), [200, 409]);
    const latest: Snapshot = (await anonymous.get('/api/state').expect(200)).body;
    assert.equal(latest.revision, 1);
    assert.equal(latest.claim?.avatar, latest.claim?.username === 'Alice'
      ? aliceCreated.body.user.avatar : bobCreated.body.user.avatar);
    assert.equal(latest.leaderboard.reduce((sum, entry) => sum + entry.numberOfClicks, 0), 0);
    const owner = latest.claim?.username === 'Alice' ? alice : bob;
    const nonOwner = owner === alice ? bob : alice;
    await owner.post('/api/claims').send({}).expect(409);
    assert.ok(latest.seagull);
    await anonymous.post('/api/seagull/shoot').send({ seagullId: latest.seagull.id }).expect(401);
    await owner.post('/api/claims/cancel').send({ claimId: latest.claim?.id }).expect(404);
    await owner.post('/api/seagull/shoot').send({}).expect(400);
    await owner.post('/api/seagull/shoot').send({ seagullId: latest.seagull.id }).expect(409);
    now = latest.seagull.startsAt;
    await nonOwner.post('/api/seagull/shoot').send({ seagullId: latest.seagull.id }).expect(403);
    assert.equal(store.snapshot().seagull?.shotAt, null);
    assert.equal(store.snapshot().revision, latest.revision);
    await owner.post('/api/seagull/shoot').send({ seagullId: latest.seagull.id }).expect(200);
    await owner.post('/api/seagull/shoot').send({ seagullId: latest.seagull.id }).expect(409);
    assert.equal(store.snapshot().claim?.id, latest.claim?.id);
    now += 1000;
    assert.ok(store.advanceSeagull());
    const next = store.snapshot().seagull;
    assert.ok(next);
    await nonOwner.post('/api/seagull/shoot').send({ seagullId: latest.seagull.id }).expect(409);
    now = next.startsAt;
    const shots = await Promise.all([
      owner.post('/api/seagull/shoot').send({ seagullId: next.id }),
      owner.post('/api/seagull/shoot').send({ seagullId: next.id }),
    ]);
    assert.deepEqual(shots.map(response => response.status).sort(), [200, 409]);
    now += 1000;
    assert.ok(store.advanceSeagull());
    const final = store.snapshot().seagull;
    assert.ok(final);
    now = final.pecksAt;
    await owner.post('/api/seagull/shoot').send({ seagullId: final.id }).expect(409);
    assert.ok(store.advanceSeagull());
    const board = await anonymous.get('/api/leaderboard').expect(200);
    assert.equal(board.body.reduce((sum: number, entry: { numberOfClicks: number }) => sum + entry.numberOfClicks, 0), 1);
    await anonymous.get('/api/not-found').expect(404);
  } finally { closeStreams(); store.close(); }
});

test('API responses prevent caching and proxy transformations on success and errors', async () => {
  const store = new Store(':memory:');
  const { app, closeStreams } = createApp(store);
  try {
    const api = supertest(app);
    for (const endpoint of ['/api/me', '/api/state', '/api/leaderboard']) {
      await api.get(endpoint).expect(200).expect('Cache-Control', 'no-store, no-transform');
    }
    await api.post('/api/users').send({ username: 'Alice' })
      .expect(201).expect('Cache-Control', 'no-store, no-transform');
    await api.post('/api/claims').send({})
      .expect(401).expect('Cache-Control', 'no-store, no-transform');
    await api.get('/api/not-found')
      .expect(404).expect('Cache-Control', 'no-store, no-transform');
  } finally { closeStreams(); store.close(); }
});

test('secure sessions work behind a trusted local HTTPS proxy', async () => {
  const store = new Store(':memory:');
  const { app, closeStreams } = createApp(store, true);
  try {
    const response = await supertest(app).post('/api/users')
      .set('Host', 'mine.example').set('Origin', 'https://mine.example')
      .set('X-Forwarded-Proto', 'https').send({ username: 'Secure' }).expect(201);
    assert.match(String(response.headers['set-cookie']), /Secure/);
  } finally { closeStreams(); store.close(); }
});

test('two event streams receive matching live state and reconnect with the current claim', async () => {
  let now = 1000;
  const store = new Store(':memory:', () => now, () => 0);
  const { app, closeStreams } = createApp(store);
  const server = app.listen(0, '127.0.0.1');
  const controllers: AbortController[] = [];
  try {
    await once(server, 'listening');
    const address = server.address();
    assert.ok(address && typeof address !== 'string');
    const url = `http://127.0.0.1:${address.port}`;
    const subscribe = async () => {
      const controller = new AbortController();
      controllers.push(controller);
      const response = await fetch(`${url}/api/events`, { signal: AbortSignal.any([controller.signal, AbortSignal.timeout(10000)]) });
      assert.equal(response.headers.get('content-type'), 'text/event-stream');
      assert.equal(response.headers.get('cache-control'), 'no-store, no-transform');
      assert.equal(response.headers.get('x-accel-buffering'), 'no');
      assert.ok(response.body);
      const reader = response.body.pipeThrough(new TextDecoderStream()).getReader();
      let buffer = '';
      return async (): Promise<Snapshot> => {
        while (true) {
          const end = buffer.indexOf('\n\n');
          if (end !== -1) {
            const event = buffer.slice(0, end);
            buffer = buffer.slice(end + 2);
            if (event.startsWith('data: ')) return JSON.parse(event.slice(6)) as Snapshot;
          } else {
            const result = await reader.read();
            if (result.done) throw new Error('Event stream ended unexpectedly.');
            buffer += result.value;
          }
        }
      };
    };
    const [first, second] = await Promise.all([subscribe(), subscribe()]);
    assert.equal((await first()).revision, 0);
    assert.equal((await second()).revision, 0);
    const agent = supertest.agent(app);
    await agent.post('/api/users').send({ username: 'Live' }).expect(201);
    await Promise.all([first(), second()]);
    const shooter = supertest.agent(app);
    await shooter.post('/api/users').send({ username: 'Shooter' }).expect(201);
    await Promise.all([first(), second()]);
    const claimed = await agent.post('/api/claims').send({}).expect(200);
    const updates = await Promise.all([first(), second()]);
    for (const update of updates) assert.deepEqual(update, claimed.body);
    const reconnected = await subscribe();
    const restored = await reconnected();
    assert.equal(restored.claim?.id, claimed.body.claim.id);
    assert.deepEqual(restored.seagull, claimed.body.seagull);
    now = claimed.body.seagull.startsAt;
    await shooter.post('/api/seagull/shoot').send({ seagullId: claimed.body.seagull.id }).expect(403);
    const shot = await agent.post('/api/seagull/shoot').send({ seagullId: claimed.body.seagull.id }).expect(200);
    for (const next of [first, second, reconnected]) assert.deepEqual(await next(), shot.body);
    const late = await subscribe();
    assert.deepEqual((await late()).seagull, shot.body.seagull);
    now += 1000 + 2500 + 4440;
    for (const next of [first, second, reconnected, late]) assert.equal((await next()).seagull?.shotAt, null);
    for (const next of [first, second, reconnected, late]) assert.equal((await next()).claim, null);
  } finally {
    for (const controller of controllers) controller.abort();
    closeStreams();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    store.close();
  }
});

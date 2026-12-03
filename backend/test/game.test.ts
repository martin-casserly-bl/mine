import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { test } from 'node:test';
import { once } from 'node:events';
import supertest from 'supertest';
import { createApp } from '../src/app.js';
import { ApiError, Store } from '../src/store.js';
import type { Snapshot } from '../../shared/types.js';

test('takeovers and seagull cancellation settle the outgoing user exactly once', () => {
  let now = 1000;
  const store = new Store(':memory:', () => now);
  try {
    const alice = store.createUser('Alice');
    const bob = store.createUser('Bob');
    const first = store.claim(alice.user);
    now += 1234;
    assert.equal(store.snapshot().claim?.startedAt, 1000);
    assert.equal(store.userForToken(alice.token)?.numberOfClicks, 0);
    const second = store.claim(bob.user);
    assert.equal(second.claim?.userId, bob.user.id);
    assert.notEqual(second.claim?.id, first.claim?.id);
    assert.deepEqual(store.userForToken(alice.token), { ...alice.user, numberOfClicks: 1, totalTimeClaimed: 1234 });
    now += 500;
    assert.throws(() => store.cancel(alice.user, first.claim?.id), (error: unknown) => error instanceof ApiError && error.status === 409);
    assert.throws(() => store.cancel(alice.user, second.claim?.id), (error: unknown) => error instanceof ApiError && error.status === 403);
    assert.equal(store.snapshot().revision, second.revision);
    const cancelled = store.cancel(bob.user, second.claim?.id);
    assert.equal(cancelled.claim, null);
    assert.equal(cancelled.lastTimeClaimed, 500);
    assert.equal(cancelled.longestTimeClaimed, 1234);
    assert.deepEqual(store.userForToken(bob.token), { ...bob.user, numberOfClicks: 1, totalTimeClaimed: 500 });
    assert.throws(() => store.cancel(bob.user, second.claim?.id), ApiError);
    now += 10000;
    assert.equal(store.userForToken(bob.token)?.totalTimeClaimed, 500);
  } finally { store.close(); }
});

test('same-user clicks end the previous interval and restart the timer', () => {
  let now = 1000;
  const store = new Store(':memory:', () => now);
  try {
    const { user, token } = store.createUser('Alice');
    const first = store.claim(user);
    now += 100;
    const second = store.claim(user);
    assert.notEqual(second.claim?.id, first.claim?.id);
    assert.equal(second.claim?.startedAt, 1100);
    assert.equal(store.userForToken(token)?.numberOfClicks, 1);
    assert.equal(store.userForToken(token)?.totalTimeClaimed, 100);
    now -= 500;
    store.cancel(user, second.claim?.id);
    assert.equal(store.userForToken(token)?.totalTimeClaimed, 100);
  } finally { store.close(); }
});

test('leaderboard is computed as a deterministic top ten ordered by total time, then clicks', () => {
  let now = 1000;
  const store = new Store(':memory:', () => now);
  try {
    for (let i = 0; i < 12; i++) {
      const { user } = store.createUser(`User${String(i).padStart(2, '0')}`);
      const claim = store.claim(user);
      now += (i + 1) * 100;
      store.cancel(user, claim.claim?.id);
    }
    const board = store.snapshot().leaderboard;
    assert.equal(board.length, 10);
    assert.equal(board[0].username, 'User11');
    assert.equal(board[9].username, 'User02');
    assert.deepEqual(Object.keys(board[0]).sort(), ['numberOfClicks', 'totalTimeClaimed', 'username']);
    const { user } = store.createUser('Tied');
    for (let i = 0; i < 2; i++) {
      const claim = store.claim(user);
      now += 600;
      store.cancel(user, claim.claim?.id);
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
    store.cancel(user, claim.claim?.id);
    assert.equal(store.userForToken(token)?.totalTimeClaimed, 2500);
    assert.equal(store.userForToken('invalid'), null);
    now += 31 * 86400_000;
    assert.equal(store.userForToken(token), null);
  } finally {
    store.close();
    rmSync(directory, { recursive: true });
  }
});

test('API validates identities, rejects impersonation and serializes simultaneous claims', async () => {
  let now = 1000;
  const store = new Store(':memory:', () => now++);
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
    assert.match(String(aliceCreated.headers['set-cookie']), /HttpOnly/);
    await anonymous.post('/api/users').send({ username: 'alice' }).expect(409);
    await alice.post('/api/users').send({ username: 'Second' }).expect(409);
    await bob.post('/api/users').send({ username: 'Bob' }).expect(201);
    const responses = await Promise.all([
      alice.post('/api/claims').send({}).expect(200),
      bob.post('/api/claims').send({}).expect(200),
    ]);
    assert.deepEqual(responses.map(response => response.body.revision).sort(), [1, 2]);
    const latest: Snapshot = (await anonymous.get('/api/state').expect(200)).body;
    assert.equal(latest.revision, 2);
    assert.equal(latest.leaderboard.reduce((sum, entry) => sum + entry.numberOfClicks, 0), 1);
    const owner = latest.claim?.username === 'Alice' ? alice : bob;
    const nonOwner = owner === alice ? bob : alice;
    await nonOwner.post('/api/claims/cancel').send({ claimId: latest.claim?.id }).expect(403);
    await owner.post('/api/claims/cancel').send({}).expect(400);
    await owner.post('/api/claims/cancel').send({ claimId: latest.claim?.id }).expect(200);
    await owner.post('/api/claims/cancel').send({ claimId: latest.claim?.id }).expect(409);
    const board = await anonymous.get('/api/leaderboard').expect(200);
    assert.equal(board.body.reduce((sum: number, entry: { numberOfClicks: number }) => sum + entry.numberOfClicks, 0), 2);
    await anonymous.get('/api/not-found').expect(404);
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
  const store = new Store(':memory:');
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
    const claimed = await agent.post('/api/claims').send({}).expect(200);
    const updates = await Promise.all([first(), second()]);
    for (const update of updates) assert.deepEqual(update, claimed.body);
    const reconnected = await subscribe();
    assert.equal((await reconnected()).claim?.id, claimed.body.claim.id);
    await agent.post('/api/claims/cancel').send({ claimId: claimed.body.claim.id }).expect(200);
    for (const next of [first, second, reconnected]) assert.equal((await next()).claim, null);
  } finally {
    for (const controller of controllers) controller.abort();
    closeStreams();
    server.closeAllConnections();
    await new Promise<void>(resolve => server.close(() => resolve()));
    store.close();
  }
});

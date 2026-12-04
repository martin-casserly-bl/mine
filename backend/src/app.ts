import express, { type ErrorRequestHandler, type Response } from 'express';
import { randomUUID } from 'node:crypto';
import { trace, SpanStatusCode } from '@opentelemetry/api';
import { ApiError, Store } from './store.js';
import { SEAGULL_SHOT_MS, type Snapshot } from '../../shared/types.js';

const sessionToken = (cookie = '') => cookie.split(';').map(part => part.trim())
  .find(part => part.startsWith('mine_session='))?.slice('mine_session='.length);

export function createApp(store: Store, secureCookies = false) {
  const app = express();
  const clients = new Set<Response>();
  const tracer = trace.getTracer('mine-api');
  app.disable('x-powered-by');
  app.set('trust proxy', 'loopback');
  app.use((req, res, next) => {
    tracer.startActiveSpan(`${req.method} ${req.path}`, span => {
      const traceid = span.spanContext().traceId.replace(/^0+$/, '') || randomUUID().replaceAll('-', '');
      res.setHeader('X-Trace-Id', traceid);
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.on('finish', () => {
        span.setAttribute('http.response.status_code', res.statusCode);
        if (res.statusCode >= 500) span.setStatus({ code: SpanStatusCode.ERROR });
        console.log(JSON.stringify({ level: 'info', event: 'request', method: req.method, status: res.statusCode, traceid }));
        span.end();
      });
      next();
    });
  });
  app.use('/api', (_req, res, next) => {
    res.setHeader('Cache-Control', 'no-store, no-transform');
    next();
  });
  app.use('/api', (req, _res, next) => {
    if (req.method !== 'GET' && req.get('origin') && req.get('origin') !== `${req.protocol}://${req.get('host')}`) {
      throw new ApiError(403, 'Cross-origin mutations are not allowed.');
    }
    next();
  });
  app.use(express.json({ limit: '2kb' }));

  const publish = (snapshot: Snapshot) => {
    const event = `data: ${JSON.stringify(snapshot)}\n\n`;
    for (const client of clients) {
      if (!client.write(event)) client.destroy();
    }
  };
  let timer: ReturnType<typeof setTimeout> | undefined;
  let closed = false;
  const schedule = () => {
    clearTimeout(timer);
    if (closed) return;
    let update = store.advanceSeagull();
    while (update) {
      publish(update);
      update = store.advanceSeagull();
    }
    const snapshot = store.snapshot();
    const gull = snapshot.seagull;
    if (!gull) return;
    const deadline = gull.shotAt === null ? gull.pecksAt : gull.shotAt + SEAGULL_SHOT_MS;
    timer = setTimeout(runScheduler, Math.min(2147483647, Math.max(0, deadline - snapshot.serverTime)));
  };
  const runScheduler = () => {
    try { schedule(); }
    catch (error) {
      console.error(JSON.stringify({ level: 'error', event: 'seagull_scheduler_failed', message: error instanceof Error ? error.message : String(error) }));
      if (!closed) timer = setTimeout(runScheduler, 1000);
    }
  };
  const requireUser = (cookie: string | undefined) => {
    const user = store.userForToken(sessionToken(cookie));
    if (!user) throw new ApiError(401, 'Choose a username before claiming the button.');
    return user;
  };

  app.get('/api/me', (req, res) => res.json({ user: store.userForToken(sessionToken(req.headers.cookie)) }));
  app.post('/api/users', (req, res) => {
    if (store.userForToken(sessionToken(req.headers.cookie))) throw new ApiError(409, 'This browser already has a user.');
    const { user, token } = store.createUser(req.body?.username);
    res.cookie('mine_session', token, { httpOnly: true, sameSite: 'strict', secure: secureCookies, maxAge: 30 * 86400_000, path: '/' });
    res.status(201).json({ user });
    publish(store.snapshot());
  });
  app.get('/api/state', (_req, res) => res.json(store.snapshot()));
  app.get('/api/leaderboard', (_req, res) => res.json(store.snapshot().leaderboard));
  app.post('/api/claims', (req, res) => {
    const snapshot = store.claim(requireUser(req.headers.cookie));
    publish(snapshot);
    schedule();
    res.json(snapshot);
  });
  app.post('/api/seagull/shoot', (req, res) => {
    const snapshot = store.shoot(requireUser(req.headers.cookie), req.body?.seagullId);
    publish(snapshot);
    schedule();
    res.json(snapshot);
  });
  app.get('/api/events', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders();
    clients.add(res);
    res.write(`data: ${JSON.stringify(store.snapshot())}\n\n`);
    const heartbeat = setInterval(() => res.write(': heartbeat\n\n'), 15000);
    req.on('close', () => { clearInterval(heartbeat); clients.delete(res); });
  });
  app.use('/api', (_req, _res, next) => next(new ApiError(404, 'API endpoint not found.')));
  const errors: ErrorRequestHandler = (error: unknown, _req, res, _next) => {
    const status = error instanceof ApiError ? error.status
      : error instanceof SyntaxError && 'body' in error ? 400
      : error instanceof Error && 'status' in error && error.status === 413 ? 413 : 500;
    const message = error instanceof ApiError ? error.message
      : status === 400 ? 'Invalid JSON body.'
      : status === 413 ? 'Request body is too large.' : 'An internal error occurred.';
    console.error(JSON.stringify({ level: status >= 500 ? 'error' : 'warn', event: 'request_failed', status, traceid: res.getHeader('X-Trace-Id') }));
    res.status(status).json({ error: message });
  };
  app.use(errors);
  schedule();
  return { app, closeStreams: () => {
    closed = true;
    clearTimeout(timer);
    for (const client of clients) client.end();
    clients.clear();
  } };
}

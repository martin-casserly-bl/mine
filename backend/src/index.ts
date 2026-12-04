import { mkdirSync } from 'node:fs';
import path from 'node:path';
import { NodeTracerProvider } from '@opentelemetry/sdk-trace-node';
import express from 'express';
import { createApp } from './app.js';
import { Store } from './store.js';

new NodeTracerProvider().register();
const filename = path.resolve(process.env.DATABASE_PATH ?? 'data/mine.sqlite');
mkdirSync(path.dirname(filename), { recursive: true });
const store = new Store(filename);
const { app, closeStreams } = createApp(store, process.env.NODE_ENV === 'production');
app.use(express.static(path.resolve('dist/frontend')));
const port = Number(process.env.PORT ?? 3000);
const server = app.listen(port, () => {
  const address = server.address();
  console.log(JSON.stringify({ level: 'info', event: 'listening', port: typeof address === 'object' && address ? address.port : port }));
});
server.on('error', error => {
  console.error(JSON.stringify({ level: 'error', event: 'server_failed', code: 'code' in error ? error.code : 'unknown' }));
  closeStreams();
  store.close();
  process.exitCode = 1;
});
for (const signal of ['SIGINT', 'SIGTERM']) {
  process.once(signal, () => {
    closeStreams();
    server.close(() => { store.close(); process.exitCode = 0; });
  });
}

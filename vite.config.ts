import { defineConfig } from 'vite';

export default defineConfig({
  root: 'frontend',
  build: { outDir: '../dist/frontend', emptyOutDir: true },
  server: {
    port: 5200,
    proxy: {
      '/api': {
        target: 'http://127.0.0.1:3000',
        configure(proxy) {
          proxy.on('proxyReq', (proxyReq, req) => {
            if (typeof req.headers.host === 'string') {
              proxyReq.setHeader('host', req.headers.host);
            }
          });
        },
      },
    },
  },
});

'use strict';

const path = require('path');
require('dotenv').config({ path: path.resolve(__dirname, '..', '.env'), quiet: true });

const http = require('http');
const { createPortalApp } = require('./app');

const app = createPortalApp();
const server = http.createServer((req, res) => {
  app.handler(req, res);
});

let sepayPollTimer = null;
if (app.config.sepayApiToken && app.config.sepayPollIntervalMs > 0) {
  sepayPollTimer = setInterval(() => {
    app.paymentService.syncSepayTransactions().catch(() => null);
  }, app.config.sepayPollIntervalMs);
  if (typeof sepayPollTimer.unref === 'function') sepayPollTimer.unref();
}

server.listen(app.config.port, app.config.host, () => {
  console.log(
    JSON.stringify({
      time: new Date().toISOString(),
      level: 'INFO',
      msg: 'DAG Portal started',
      addr: `${app.config.host}:${app.config.port}`,
      siteOrigin: app.config.siteOrigin,
      dohBaseUrl: app.config.dohBaseUrl,
      sepayAutoSync: Boolean(app.config.sepayApiToken),
    }),
  );
});

function shutdown() {
  if (sepayPollTimer) {
    clearInterval(sepayPollTimer);
    sepayPollTimer = null;
  }
  server.close(() => {
    app.close();
    process.exit(0);
  });
}

process.on('SIGINT', shutdown);
process.on('SIGTERM', shutdown);

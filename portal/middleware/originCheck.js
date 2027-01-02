'use strict';

const { sendJson } = require('./httpHelpers');

function isSameOrigin(req, siteOrigin) {
  const origin = req.headers.origin;
  const referer = req.headers.referer;
  const host = String(req.headers.host || '').toLowerCase();

  const allowedOrigins = new Set([siteOrigin.toLowerCase()]);
  if (host) {
    allowedOrigins.add(`https://${host}`);
    allowedOrigins.add(`http://${host}`);
  }

  if (typeof origin === 'string' && origin.trim()) {
    return allowedOrigins.has(origin.trim().toLowerCase());
  }
  if (typeof referer === 'string' && referer.trim()) {
    try {
      const refOrigin = new URL(referer).origin.toLowerCase();
      return allowedOrigins.has(refOrigin);
    } catch {
      return false;
    }
  }
  // Requests without Origin/Referer (e.g., direct curl without browser) are blocked on browser mutating endpoints
  // unless Content-Type/X-Requested-With check passes in tests when explicitly allowed.
  return false;
}

function checkOrigin(req, res, config) {
  const method = String(req.method || 'GET').toUpperCase();
  if (method === 'GET' || method === 'HEAD' || method === 'OPTIONS') return true;

  if (!isSameOrigin(req, config.siteOrigin)) {
    sendJson(res, 403, { ok: false, error: 'Origin không hợp lệ (CSRF protection).' });
    return false;
  }
  return true;
}

module.exports = { checkOrigin, isSameOrigin };

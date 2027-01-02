'use strict';

const { parseCookies, sendJson } = require('./httpHelpers');
const { constantTimeEqual } = require('../services/securityService');

const USER_COOKIE = 'dag_session';
const ADMIN_COOKIE = 'dag_admin_session';

function requireUser(req, res, authService) {
  const cookies = parseCookies(req);
  const auth = authService.authenticateSession(cookies[USER_COOKIE], 'user');
  if (!auth) {
    sendJson(res, 401, { ok: false, error: 'Vui lòng đăng nhập lại.' });
    return null;
  }
  return auth;
}

function requireAdmin(req, res, authService) {
  const cookies = parseCookies(req);
  const auth = authService.authenticateSession(cookies[ADMIN_COOKIE], 'admin');
  if (!auth) {
    sendJson(res, 401, { ok: false, error: 'Cần đăng nhập quản trị viên.' });
    return null;
  }
  return auth;
}

function requireInternalProxySecret(req, res, config) {
  const expected = config.wardSecret;
  if (!expected) {
    sendJson(res, 503, { ok: false, error: 'WARD_SECRET chưa được cấu hình.' });
    return false;
  }
  const got = String(req.headers['x-b1s-proxy-secret'] || '');
  if (!got || !constantTimeEqual(got, expected)) {
    sendJson(res, 401, { ok: false, error: 'Unauthorized proxy secret.' });
    return false;
  }
  return true;
}

module.exports = {
  USER_COOKIE,
  ADMIN_COOKIE,
  requireUser,
  requireAdmin,
  requireInternalProxySecret,
};

'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const REPO_ROOT = path.resolve(__dirname, '..', '..');

function envStr(key, fallback = '') {
  const v = process.env[key];
  return typeof v === 'string' && v.trim() ? v.trim() : fallback;
}

function envInt(key, fallback) {
  const raw = envStr(key, '');
  if (!raw) return fallback;
  const n = Number.parseInt(raw, 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

function envBool(key, fallback) {
  const raw = envStr(key, '').toLowerCase();
  if (!raw) return fallback;
  if (['1', 'true', 'yes', 'on'].includes(raw)) return true;
  if (['0', 'false', 'no', 'off'].includes(raw)) return false;
  return fallback;
}

function loadOrCreateSecret(secretFile, envValue) {
  if (envValue) return envValue;
  if (process.env.NODE_ENV === 'test') {
    return crypto.createHash('sha256').update(secretFile).digest('hex');
  }
  fs.mkdirSync(path.dirname(secretFile), { recursive: true });
  if (fs.existsSync(secretFile)) {
    const existing = fs.readFileSync(secretFile, 'utf8').trim();
    if (existing.length >= 32) return existing;
  }
  const generated = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(secretFile, generated, { encoding: 'utf8', mode: 0o600 });
  return generated;
}

function loadConfig(overrides = {}) {
  const dataDir = overrides.dataDir || envStr('PORTAL_DATA_DIR', path.join(REPO_ROOT, 'portal', 'data'));
  const siteOrigin = (overrides.siteOrigin || envStr('SITE_ORIGIN', 'https://5gdag.site')).replace(/\/+$/, '');
  const dohBaseUrl = (overrides.dohBaseUrl || envStr('DOH_BASE_URL', 'https://doh.5gdag.site')).replace(/\/+$/, '');

  return {
    port: overrides.port ?? envInt('PORT', 3000),
    host: overrides.host || envStr('HOST', '0.0.0.0'),
    dataDir,
    dbPath: overrides.dbPath || envStr('PORTAL_DB_PATH', path.join(dataDir, 'portal.db')),
    siteOrigin,
    dohBaseUrl,
    caCertPath: overrides.caCertPath || envStr('CA_CERT_PATH', path.join(REPO_ROOT, 'ca', 'root-ca.crt')),
    sessionSecret:
      overrides.sessionSecret ||
      loadOrCreateSecret(path.join(dataDir, '.session.secret'), envStr('SESSION_SECRET', '')),
    dohTokenSecret:
      overrides.dohTokenSecret ||
      envStr('DOH_TOKEN_SECRET', ''),
    wardSecret:
      overrides.wardSecret ||
      envStr('WARD_SECRET', ''),
    adminPassword: overrides.adminPassword !== undefined ? overrides.adminPassword : '',
    cookieSecure:
      overrides.cookieSecure !== undefined
        ? overrides.cookieSecure
        : envBool('COOKIE_SECURE', siteOrigin.startsWith('https://')),
    sessionTtlMs: overrides.sessionTtlMs || 7 * 24 * 60 * 60 * 1000,
    adminSessionTtlMs: overrides.adminSessionTtlMs || 12 * 60 * 60 * 1000,
    usernameChangeCooldownMs: overrides.usernameChangeCooldownMs ?? envInt('USERNAME_CHANGE_COOLDOWN_SEC', 60) * 1000,
    sepayApiToken: overrides.sepayApiToken !== undefined ? overrides.sepayApiToken : envStr('SEPAY_API_TOKEN', ''),
    sepayApiUrl: overrides.sepayApiUrl !== undefined ? overrides.sepayApiUrl : envStr('SEPAY_API_URL', ''),
    sepayAccountNumber:
      overrides.sepayAccountNumber !== undefined ? overrides.sepayAccountNumber : envStr('SEPAY_ACCOUNT_NUMBER', ''),
    sepayPollIntervalMs: overrides.sepayPollIntervalMs ?? envInt('SEPAY_POLL_INTERVAL_SEC', 10) * 1000,
    vietqrBankCode: overrides.vietqrBankCode || envStr('VIETQR_BANK_CODE', 'ACB'),
    vietqrAccountNo: overrides.vietqrAccountNo || envStr('VIETQR_ACCOUNT_NO', '19599691'),
    vietqrAccountName: overrides.vietqrAccountName || envStr('VIETQR_ACCOUNT_NAME', 'NGUYEN HAI DANG'),
    orderTtlMs: overrides.orderTtlMs ?? envInt('PAYMENT_ORDER_TTL_SEC', 600) * 1000,
  };
}

module.exports = { loadConfig, REPO_ROOT };

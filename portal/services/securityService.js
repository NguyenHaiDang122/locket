'use strict';

const crypto = require('crypto');

const SCRYPT_N = 16384;
const SCRYPT_R = 8;
const SCRYPT_P = 1;
const KEY_LEN = 64;

function constantTimeEqual(a, b) {
  const left = crypto.createHash('sha256').update(String(a == null ? '' : a)).digest();
  const right = crypto.createHash('sha256').update(String(b == null ? '' : b)).digest();
  return crypto.timingSafeEqual(left, right);
}

function hashPassword(password) {
  const salt = crypto.randomBytes(16).toString('hex');
  const derived = crypto.scryptSync(String(password), salt, KEY_LEN, {
    N: SCRYPT_N,
    r: SCRYPT_R,
    p: SCRYPT_P,
  });
  return `scrypt$${salt}$${derived.toString('hex')}`;
}

function verifyPassword(password, storedHash) {
  if (typeof storedHash !== 'string') return false;
  const parts = storedHash.split('$');
  if (parts.length !== 3 || parts[0] !== 'scrypt') return false;
  const [, salt, hexHash] = parts;
  if (!salt || !hexHash) return false;
  try {
    const expected = Buffer.from(hexHash, 'hex');
    const actual = crypto.scryptSync(String(password), salt, expected.length, {
      N: SCRYPT_N,
      r: SCRYPT_R,
      p: SCRYPT_P,
    });
    if (actual.length !== expected.length) return false;
    return crypto.timingSafeEqual(actual, expected);
  } catch {
    return false;
  }
}

function generateSessionToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashSessionToken(token, sessionSecret) {
  return crypto
    .createHmac('sha256', String(sessionSecret || ''))
    .update(String(token || ''))
    .digest('hex');
}

/**
 * Matches proxy/doh.go `dohUserTokenUID`:
 * `<base64url(userId)>.<hex(hmac-sha256(userId, secret))[:32]>`
 */
function signDohToken(userId, dohTokenSecret) {
  const uid = String(userId || '').trim();
  const secret = String(dohTokenSecret || '').trim();
  if (!uid || !secret) {
    throw new Error('Missing uid or DOH_TOKEN_SECRET');
  }
  const uidB64 = Buffer.from(uid, 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', secret).update(uid, 'utf8').digest('hex').slice(0, 32);
  return `${uidB64}.${sig}`;
}

module.exports = {
  constantTimeEqual,
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
  signDohToken,
};

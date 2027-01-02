'use strict';

const { clientIp, sendJson } = require('./httpHelpers');

class RateLimiter {
  constructor({ windowMs = 10 * 60 * 1000, max = 30 } = {}) {
    this.windowMs = windowMs;
    this.max = max;
    this.buckets = new Map();
  }

  allow(key, now = Date.now()) {
    if (this.buckets.size > 5000) {
      for (const [k, v] of this.buckets) {
        if (v.resetAt <= now) this.buckets.delete(k);
      }
    }
    let entry = this.buckets.get(key);
    if (!entry || entry.resetAt <= now) {
      entry = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, entry);
    }
    entry.count += 1;
    if (entry.count > this.max) {
      return { ok: false, retryAfterSec: Math.max(1, Math.ceil((entry.resetAt - now) / 1000)) };
    }
    return { ok: true, remaining: this.max - entry.count };
  }
}

function rateLimitMiddleware(limiter, scope) {
  return (req, res) => {
    const key = `${scope}:${clientIp(req)}`;
    const verdict = limiter.allow(key);
    if (!verdict.ok) {
      res.setHeader('Retry-After', String(verdict.retryAfterSec));
      sendJson(res, 429, {
        ok: false,
        error: `Bạn thao tác quá nhanh, vui lòng thử lại sau ${verdict.retryAfterSec} giây.`,
      });
      return false;
    }
    return true;
  };
}

module.exports = { RateLimiter, rateLimitMiddleware };

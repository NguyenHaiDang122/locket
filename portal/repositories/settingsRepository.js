'use strict';

const { PLANS } = require('../services/plans');

class SettingsRepository {
  constructor(db) {
    this.db = db;
  }

  get(key, fallback = null) {
    const row = this.db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row ? row.value : fallback;
  }

  set(key, value, now = new Date().toISOString()) {
    this.db
      .prepare(`
        INSERT INTO settings (key, value, updated_at)
        VALUES (?, ?, ?)
        ON CONFLICT(key) DO UPDATE SET value = excluded.value, updated_at = excluded.updated_at
      `)
      .run(key, String(value), now);
  }

  getPlanPrices() {
    const t7 = Number.parseInt(this.get('plan_price_trial_7d', String(PLANS.trial_7d.defaultPriceVnd)), 10);
    const m3 = Number.parseInt(this.get('plan_price_months_3', String(PLANS.months_3.defaultPriceVnd)), 10);
    const lt = Number.parseInt(this.get('plan_price_lifetime', String(PLANS.lifetime.defaultPriceVnd)), 10);
    return {
      trial_7d: Number.isFinite(t7) && (t7 === 0 || t7 >= 1000) ? t7 : 0,
      months_3: Number.isFinite(m3) && m3 >= 1000 ? m3 : PLANS.months_3.defaultPriceVnd,
      lifetime: Number.isFinite(lt) && lt >= 1000 ? lt : PLANS.lifetime.defaultPriceVnd,
    };
  }

  setPlanPrices({ trial7d, months3, lifetime }, now = new Date().toISOString()) {
    const cur = this.getPlanPrices();
    if (trial7d !== undefined && trial7d !== null && trial7d !== '') {
      const n = Number.parseInt(String(trial7d).replace(/[^\d]/g, ''), 10);
      if (!Number.isFinite(n) || (n !== 0 && (n < 1000 || n > 50000000))) {
        return { ok: false, error: 'Giá gói dùng thử 7 ngày phải là 0đ hoặc từ 1.000đ đến 50.000.000đ.' };
      }
      this.set('plan_price_trial_7d', n, now);
    } else {
      this.set('plan_price_trial_7d', cur.trial_7d, now);
    }

    if (months3 !== undefined && months3 !== null && months3 !== '') {
      const n = Number.parseInt(String(months3).replace(/[^\d]/g, ''), 10);
      if (!Number.isFinite(n) || n < 1000 || n > 50000000) {
        return { ok: false, error: 'Giá gói 3 tháng phải từ 1.000đ đến 50.000.000đ.' };
      }
      this.set('plan_price_months_3', n, now);
    } else {
      this.set('plan_price_months_3', cur.months_3, now);
    }

    if (lifetime !== undefined && lifetime !== null && lifetime !== '') {
      const n = Number.parseInt(String(lifetime).replace(/[^\d]/g, ''), 10);
      if (!Number.isFinite(n) || n < 1000 || n > 50000000) {
        return { ok: false, error: 'Giá gói vĩnh viễn phải từ 1.000đ đến 50.000.000đ.' };
      }
      this.set('plan_price_lifetime', n, now);
    } else {
      this.set('plan_price_lifetime', cur.lifetime, now);
    }

    return { ok: true, prices: this.getPlanPrices() };
  }
}

module.exports = { SettingsRepository };

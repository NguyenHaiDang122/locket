'use strict';

const PLANS = Object.freeze({
  trial_7d: Object.freeze({
    id: 'trial_7d',
    label: 'Dùng thử 7 ngày',
    durationDays: 7,
    defaultPriceVnd: 0,
  }),
  months_3: Object.freeze({
    id: 'months_3',
    label: 'Gói 3 Tháng (90 ngày)',
    durationDays: 90,
    defaultPriceVnd: 29000,
  }),
  lifetime: Object.freeze({
    id: 'lifetime',
    label: 'Gói Vĩnh viễn',
    durationDays: null,
    defaultPriceVnd: 99000,
  }),
});

function normalizePlan(rawPlan, fallback = 'trial_7d') {
  const key = String(rawPlan || '').trim().toLowerCase();
  return Object.prototype.hasOwnProperty.call(PLANS, key) ? key : fallback;
}

function computeExpiresAt(planId, fromDate = new Date()) {
  const plan = PLANS[normalizePlan(planId)];
  if (!plan.durationDays) return null;
  const ms = fromDate.getTime() + plan.durationDays * 24 * 60 * 60 * 1000;
  return new Date(ms).toISOString();
}

function isUserExpired(user, nowMs = Date.now()) {
  if (!user || !user.expires_at) return false;
  const exp = Date.parse(user.expires_at);
  return Number.isFinite(exp) && exp <= nowMs;
}

function formatPriceVnd(amount) {
  const n = Number(amount || 0);
  if (!Number.isFinite(n) || n <= 0) return '0₫';
  return `${Math.round(n).toLocaleString('vi-VN')}₫`;
}

function buildPlanCatalog(priceMap = {}) {
  return Object.values(PLANS).map((p) => {
    const raw = Number(priceMap[p.id]);
    const priceVnd = p.id === 'trial_7d'
      ? (Number.isFinite(raw) && raw >= 1000 ? raw : 0)
      : Math.max(1000, Number.isFinite(raw) && raw >= 1000 ? raw : p.defaultPriceVnd);
    return {
      id: p.id,
      label: p.label,
      durationDays: p.durationDays,
      priceVnd,
      priceFormatted: formatPriceVnd(priceVnd),
      isFree: priceVnd === 0,
    };
  });
}

module.exports = {
  PLANS,
  normalizePlan,
  computeExpiresAt,
  isUserExpired,
  formatPriceVnd,
  buildPlanCatalog,
};

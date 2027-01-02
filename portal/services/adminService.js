'use strict';

const { sanitizeUser } = require('./authService');
const { PLANS, normalizePlan, computeExpiresAt, buildPlanCatalog } = require('./plans');
const { sanitizeOrder } = require('./paymentService');

class AdminService {
  constructor({ config, userRepo, sessionRepo, auditRepo, settingsRepo, orderRepo }) {
    this.config = config;
    this.userRepo = userRepo;
    this.sessionRepo = sessionRepo;
    this.auditRepo = auditRepo;
    this.settingsRepo = settingsRepo;
    this.orderRepo = orderRepo;
  }

  getDashboard({ filter = 'all', search = '', orderPage = null, report = false } = {}) {
    const nowIso = new Date().toISOString();
    const prices = this.settingsRepo ? this.settingsRepo.getPlanPrices() : {};
    const limit = orderPage === null ? 40 : 5;
    const total = orderPage === null || !this.orderRepo ? 0 : this.orderRepo.countOrders();
    const pages = Math.max(1, Math.ceil(total / limit));
    const page = Math.min(pages, Math.max(1, Math.floor(Number(orderPage)) || 1));
    const orders = this.orderRepo ? this.orderRepo.listRecent({ limit, offset: (page - 1) * limit, nowIso }).map(sanitizeOrder) : [];
    return {
      stats: this.userRepo.getStats(nowIso),
      ...(report ? { daily: this.userRepo.dailyOverview(nowIso) } : {}),
      users: this.userRepo.listUsers({ filter, search, nowIso }).map(sanitizeUser),
      orders,
      orderPagination: { page, pages, total },
      prices,
      plans: buildPlanCatalog(prices),
      sepayConfigured: Boolean(this.config && this.config.sepayApiToken),
      audit: this.auditRepo.listRecent(30),
    };
  }

  updatePlanPrices({ trial7d, months3, lifetime }, ipAddress = '') {
    const now = new Date().toISOString();
    const res = this.settingsRepo.setPlanPrices({ trial7d, months3, lifetime }, now);
    if (!res.ok) return { ok: false, status: 400, error: res.error };

    this.auditRepo.log({
      actorType: 'admin',
      actorId: 'admin',
      action: 'update_plan_prices',
      target: `t7=${res.prices.trial_7d},3m=${res.prices.months_3},lt=${res.prices.lifetime}`,
      ipAddress,
      now,
    });
    return {
      ok: true,
      status: 200,
      prices: res.prices,
      plans: buildPlanCatalog(res.prices),
    };
  }

  approveUser(userId, options = {}, ipAddress = '') {
    const opts = typeof options === 'string' ? { note: options } : options || {};
    const user = this.userRepo.findById(userId);
    if (!user) return { ok: false, status: 404, error: 'Không tìm thấy tài khoản.' };
    if (!user.locket_username) {
      return { ok: false, status: 400, error: 'Tài khoản chưa nhập username Locket.' };
    }

    const planId = normalizePlan(opts.plan, user.plan || 'trial_7d');
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const expiresAt = computeExpiresAt(planId, nowDate);
    const note = String(opts.note || '').slice(0, 200);

    const updated = this.userRepo.updateApproval(userId, {
      status: 'approved',
      plan: planId,
      expiresAt,
      note,
      approvedBy: 'admin',
      now,
    });
    this.auditRepo.log({
      actorType: 'admin',
      actorId: 'admin',
      action: 'approve_locket',
      target: `${user.username}:${user.locket_username}`,
      detail: `plan=${planId}${expiresAt ? ` exp=${expiresAt}` : ' exp=lifetime'}${note ? ` note=${note}` : ''}`,
      ipAddress,
      now,
    });
    return { ok: true, status: 200, user: sanitizeUser(updated), plan: PLANS[planId] };
  }

  rejectUser(userId, note = '', ipAddress = '') {
    const user = this.userRepo.findById(userId);
    if (!user) return { ok: false, status: 404, error: 'Không tìm thấy tài khoản.' };
    const now = new Date().toISOString();
    const updated = this.userRepo.updateApproval(userId, {
      status: 'rejected',
      expiresAt: null,
      note: String(note || 'Từ chối kích hoạt').slice(0, 200),
      approvedBy: null,
      now,
    });
    this.auditRepo.log({
      actorType: 'admin',
      actorId: 'admin',
      action: 'reject_locket',
      target: `${user.username}:${user.locket_username || ''}`,
      detail: String(note || '').slice(0, 200),
      ipAddress,
      now,
    });
    return { ok: true, status: 200, user: sanitizeUser(updated) };
  }

  banUser(userId, ipAddress = '') {
    const user = this.userRepo.findById(userId);
    if (!user) return { ok: false, status: 404, error: 'Không tìm thấy tài khoản.' };
    const now = new Date().toISOString();
    const updated = this.userRepo.updateAccountStatus(userId, 'banned', now);
    this.sessionRepo.deleteAllForUser(userId);
    this.auditRepo.log({
      actorType: 'admin',
      actorId: 'admin',
      action: 'ban_user',
      target: user.username,
      ipAddress,
      now,
    });
    return { ok: true, status: 200, user: sanitizeUser(updated) };
  }

  unbanUser(userId, ipAddress = '') {
    const user = this.userRepo.findById(userId);
    if (!user) return { ok: false, status: 404, error: 'Không tìm thấy tài khoản.' };
    const now = new Date().toISOString();
    const updated = this.userRepo.updateAccountStatus(userId, 'active', now);
    this.auditRepo.log({
      actorType: 'admin',
      actorId: 'admin',
      action: 'unban_user',
      target: user.username,
      ipAddress,
      now,
    });
    return { ok: true, status: 200, user: sanitizeUser(updated) };
  }

  clearUserBinding(userId, ipAddress = '') {
    const user = this.userRepo.findById(userId);
    if (!user) return { ok: false, status: 404, error: 'Không tìm thấy tài khoản.' };
    const now = new Date().toISOString();
    const updated = this.userRepo.clearLocketBinding(userId, now);
    this.auditRepo.log({
      actorType: 'admin',
      actorId: 'admin',
      action: 'clear_locket_binding',
      target: `${user.username}:${user.locket_username || ''}`,
      ipAddress,
      now,
    });
    return { ok: true, status: 200, user: sanitizeUser(updated) };
  }

  getProxyApprovedSnapshot() {
    const nowIso = new Date().toISOString();
    return {
      usernames: this.userRepo.listApprovedUsernames(nowIso),
      denied_user_ids: this.userRepo.listDeniedDohUserIds(nowIso),
    };
  }
}

module.exports = { AdminService };

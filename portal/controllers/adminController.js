'use strict';

const {
  clientIp,
  parseCookies,
  serializeCookie,
  appendSetCookie,
  readJsonBody,
  sendJson,
} = require('../middleware/httpHelpers');
const { ADMIN_COOKIE, requireAdmin } = require('../middleware/auth');

class AdminController {
  constructor({ config, authService, adminService, paymentService }) {
    this.config = config;
    this.authService = authService;
    this.adminService = adminService;
    this.paymentService = paymentService;
  }

  async login(req, res) {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const result = this.authService.loginAdmin({
      password: parsed.data.password,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }
    appendSetCookie(
      res,
      serializeCookie(ADMIN_COOKIE, result.token, {
        maxAgeSec: this.config.adminSessionTtlMs / 1000,
        secure: this.config.cookieSecure,
      }),
    );
    return sendJson(res, 200, { ok: true });
  }

  logout(req, res) {
    const cookies = parseCookies(req);
    this.authService.logout(cookies[ADMIN_COOKIE]);
    appendSetCookie(
      res,
      serializeCookie(ADMIN_COOKIE, '', {
        maxAgeSec: 0,
        secure: this.config.cookieSecure,
      }),
    );
    return sendJson(res, 200, { ok: true });
  }

  dashboard(req, res, url) {
    const auth = requireAdmin(req, res, this.authService);
    if (!auth) return;

    const filter = url.searchParams.get('filter') || 'all';
    const search = url.searchParams.get('search') || '';
    const data = this.adminService.getDashboard({ filter, search, orderPage: url.searchParams.get('orderPage'), report: url.searchParams.get('report') === 'daily' });
    return sendJson(res, 200, { ok: true, ...data });
  }

  async approve(req, res, userId) {
    const auth = requireAdmin(req, res, this.authService);
    if (!auth) return;

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const result = this.adminService.approveUser(
      userId,
      { plan: parsed.data.plan, note: parsed.data.note || '' },
      clientIp(req),
    );
    return sendJson(res, result.status, result.ok ? { ok: true, user: result.user } : { ok: false, error: result.error });
  }

  async reject(req, res, userId) {
    const auth = requireAdmin(req, res, this.authService);
    if (!auth) return;

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const result = this.adminService.rejectUser(userId, parsed.data.note || '', clientIp(req));
    return sendJson(res, result.status, result.ok ? { ok: true, user: result.user } : { ok: false, error: result.error });
  }

  ban(req, res, userId) {
    const auth = requireAdmin(req, res, this.authService);
    if (!auth) return;

    const result = this.adminService.banUser(userId, clientIp(req));
    return sendJson(res, result.status, result.ok ? { ok: true, user: result.user } : { ok: false, error: result.error });
  }

  unban(req, res, userId) {
    const auth = requireAdmin(req, res, this.authService);
    if (!auth) return;

    const result = this.adminService.unbanUser(userId, clientIp(req));
    return sendJson(res, result.status, result.ok ? { ok: true, user: result.user } : { ok: false, error: result.error });
  }

  clearBinding(req, res, userId) {
    const auth = requireAdmin(req, res, this.authService);
    if (!auth) return;

    const result = this.adminService.clearUserBinding(userId, clientIp(req));
    return sendJson(res, result.status, result.ok ? { ok: true, user: result.user } : { ok: false, error: result.error });
  }

  async updatePrices(req, res) {
    const auth = requireAdmin(req, res, this.authService);
    if (!auth) return;

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const result = this.adminService.updatePlanPrices(
      {
        trial7d: parsed.data.trial_7d,
        months3: parsed.data.months_3,
        lifetime: parsed.data.lifetime,
      },
      clientIp(req),
    );
    return sendJson(
      res,
      result.status,
      result.ok ? { ok: true, prices: result.prices, plans: result.plans } : { ok: false, error: result.error },
    );
  }

  rejectOrder(req, res, orderId) {
    if (!requireAdmin(req, res, this.authService)) return;
    const result = this.paymentService.adminRejectOrder(orderId);
    return sendJson(res, result.status, result);
  }

  confirmOrder(req, res, orderId) {
    const auth = requireAdmin(req, res, this.authService);
    if (!auth) return;

    const result = this.paymentService.adminConfirmOrder(orderId, clientIp(req));
    return sendJson(
      res,
      result.status,
      result.ok ? { ok: true, order: result.order, user: result.user } : { ok: false, error: result.error },
    );
  }
}

module.exports = { AdminController };

'use strict';

const {
  clientIp,
  parseCookies,
  serializeCookie,
  appendSetCookie,
  readJsonBody,
  sendJson,
} = require('../middleware/httpHelpers');
const { USER_COOKIE, requireUser } = require('../middleware/auth');
const { sanitizeUser } = require('../services/authService');
const { buildPlanCatalog } = require('../services/plans');

class AuthController {
  constructor({ config, authService, settingsRepo, paymentService }) {
    this.config = config;
    this.authService = authService;
    this.settingsRepo = settingsRepo;
    this.paymentService = paymentService;
  }

  async register(req, res) {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const { account, email, password } = parsed.data;
    const result = this.authService.register({
      account,
      email,
      password,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }

    appendSetCookie(
      res,
      serializeCookie(USER_COOKIE, result.token, {
        maxAgeSec: this.config.sessionTtlMs / 1000,
        secure: this.config.cookieSecure,
      }),
    );
    return sendJson(res, 201, { ok: true, user: result.user });
  }

  async login(req, res) {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const { account, password } = parsed.data;
    const result = this.authService.login({
      account,
      password,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }

    appendSetCookie(
      res,
      serializeCookie(USER_COOKIE, result.token, {
        maxAgeSec: this.config.sessionTtlMs / 1000,
        secure: this.config.cookieSecure,
      }),
    );
    return sendJson(res, 200, { ok: true, user: result.user });
  }

  logout(req, res) {
    const cookies = parseCookies(req);
    this.authService.logout(cookies[USER_COOKIE]);
    appendSetCookie(
      res,
      serializeCookie(USER_COOKIE, '', {
        maxAgeSec: 0,
        secure: this.config.cookieSecure,
      }),
    );
    return sendJson(res, 200, { ok: true });
  }

  me(req, res) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;
    const prices = this.settingsRepo ? this.settingsRepo.getPlanPrices() : {};
    const pendingOrder = this.paymentService ? this.paymentService.getActivePendingOrder({ userId: auth.user.id }) : null;
    return sendJson(res, 200, {
      ok: true,
      user: sanitizeUser(auth.user),
      plans: buildPlanCatalog(prices),
      pendingOrder,
    });
  }
}

module.exports = { AuthController };

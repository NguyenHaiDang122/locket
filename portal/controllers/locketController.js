'use strict';

const { clientIp, readJsonBody, sendJson } = require('../middleware/httpHelpers');
const { requireUser } = require('../middleware/auth');

class LocketController {
  constructor({ authService, locketService }) {
    this.authService = authService;
    this.locketService = locketService;
  }

  async checkUsername(req, res, url) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;

    const rawUsername = url.searchParams.get('username') || '';
    const result = await this.locketService.checkUsernameAvailability({
      userId: auth.user.id,
      rawUsername,
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }
    return sendJson(res, 200, result);
  }

  async saveUsername(req, res) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const result = await this.locketService.saveUsername({
      userId: auth.user.id,
      rawUsername: parsed.data.locketUsername,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }
    return sendJson(res, 200, {
      ok: true,
      changed: result.changed,
      user: result.user,
      message: result.message,
    });
  }

  async activate(req, res) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const result = await this.locketService.activateUsername({
      userId: auth.user.id,
      rawUsername: parsed.data.locketUsername,
      plan: parsed.data.plan,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, {
        ok: false,
        code: result.code || undefined,
        error: result.error,
      });
    }
    return sendJson(res, 200, {
      ok: true,
      mode: result.mode || 'activated',
      user: result.user,
      order: result.order || null,
      message: result.message,
    });
  }

  downloadMobileconfig(req, res) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;

    const result = this.locketService.generateUserMobileconfig({
      userId: auth.user.id,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('Content-Disposition', `attachment; filename="${result.filename}"`);
    res.writeHead(200, { 'Content-Type': 'application/x-apple-aspen-config' });
    res.end(result.xml);
  }
}

module.exports = { LocketController };

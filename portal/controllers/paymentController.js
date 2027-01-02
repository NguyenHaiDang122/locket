'use strict';

const { clientIp, readJsonBody, sendJson } = require('../middleware/httpHelpers');
const { requireUser } = require('../middleware/auth');

class PaymentController {
  constructor({ authService, paymentService }) {
    this.authService = authService;
    this.paymentService = paymentService;
  }

  async createOrder(req, res) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;

    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const result = await this.paymentService.createOrReuseOrder({
      userId: auth.user.id,
      rawUsername: parsed.data.locketUsername,
      plan: parsed.data.plan,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, {
        ok: false,
        code: result.code || undefined,
        order: result.order || undefined,
        error: result.error,
      });
    }
    return sendJson(res, result.status, {
      ok: true,
      reused: result.reused,
      user: result.user,
      order: result.order,
    });
  }

  listOrders(req, res) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;

    const orders = this.paymentService.listUserOrders({ userId: auth.user.id });
    return sendJson(res, 200, { ok: true, orders });
  }

  async getOrder(req, res, orderCode) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;

    let result = this.paymentService.getOrderStatus({
      userId: auth.user.id,
      orderCode,
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }
    if (result.order && result.order.status === 'pending' && this.paymentService.config.sepayApiToken) {
      const force = String(req.url || '').includes('sync=1');
      await this.paymentService.syncSepayTransactions({ force }).catch(() => null);
      result = this.paymentService.getOrderStatus({
        userId: auth.user.id,
        orderCode,
      });
    }
    return sendJson(res, 200, { ok: true, order: result.order, user: result.user });
  }

  cancelOrder(req, res, orderCode) {
    const auth = requireUser(req, res, this.authService);
    if (!auth) return;

    const result = this.paymentService.cancelOrder({
      userId: auth.user.id,
      orderCode,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }
    return sendJson(res, 200, { ok: true, order: result.order });
  }

  async sepayWebhook(req, res) {
    const parsed = await readJsonBody(req);
    if (!parsed.ok) return sendJson(res, parsed.status, { ok: false, error: parsed.error });

    const result = this.paymentService.handleSepayWebhook({
      headers: req.headers,
      body: parsed.data,
      ipAddress: clientIp(req),
    });
    if (!result.ok) {
      return sendJson(res, result.status, { ok: false, error: result.error });
    }
    return sendJson(res, 200, {
      success: true,
      ok: true,
      ignored: Boolean(result.ignored),
      reason: result.reason || '',
      order: result.order || null,
    });
  }
}

module.exports = { PaymentController };

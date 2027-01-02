'use strict';

const crypto = require('crypto');
const { constantTimeEqual } = require('./securityService');
const { sanitizeUser } = require('./authService');
const { PLANS, normalizePlan, computeExpiresAt, formatPriceVnd } = require('./plans');

const ORDER_ALPHABET = '23456789ABCDEFGHJKLMNPQRSTUVWXYZ';

function generateOrderCode() {
  const bytes = crypto.randomBytes(6);
  let suffix = '';
  for (let i = 0; i < 6; i += 1) {
    suffix += ORDER_ALPHABET[bytes[i] % ORDER_ALPHABET.length];
  }
  return `DAG${suffix}`;
}

function buildVietQrUrl({ bankCode, accountNo, accountName, amount, orderCode }) {
  const bank = encodeURIComponent(bankCode);
  const acc = encodeURIComponent(accountNo);
  const params = new URLSearchParams({
    amount: String(amount),
    addInfo: orderCode,
    accountName,
  });
  return `https://img.vietqr.io/image/${bank}-${acc}-compact2.png?${params.toString()}`;
}

function sanitizeOrder(order) {
  if (!order) return null;
  const planId = normalizePlan(order.plan, 'months_3');
  return {
    id: order.id,
    orderCode: order.order_code,
    userId: order.user_id,
    webUsername: order.web_username || null,
    locketUsername: order.locket_username,
    plan: planId,
    planLabel: PLANS[planId].label,
    amount: order.amount,
    amountFormatted: formatPriceVnd(order.amount),
    bankCode: order.bank_code,
    accountNo: order.account_no,
    accountName: order.account_name,
    transferContent: order.order_code,
    qrUrl: order.bank_code === 'FREE'
      ? ''
      : buildVietQrUrl({
        bankCode: order.bank_code,
        accountNo: order.account_no,
        accountName: order.account_name,
        amount: order.amount,
        orderCode: order.order_code,
      }),
    status: order.status,
    sepayTxId: order.sepay_tx_id || null,
    paidAt: order.paid_at || null,
    expiresAt: order.expires_at,
    createdAt: order.created_at,
    serverNow: new Date().toISOString(),
  };
}

function extractSepayToken(headers = {}) {
  const auth = String(headers.authorization || headers.Authorization || '').trim();
  if (/^(Apikey|Bearer)\s+/i.test(auth)) {
    return auth.replace(/^(Apikey|Bearer)\s+/i, '').trim();
  }
  const direct = headers['x-sepay-token'] || headers['x-api-key'] || '';
  return String(direct).trim();
}

function extractOrderCodeFromText(payload = {}) {
  const raw = [payload.code, payload.transaction_content, payload.content, payload.description]
    .filter(Boolean)
    .join(' ')
    .toUpperCase();
  const match = /\b(DAG[A-Z0-9]{6,10})\b/.exec(raw);
  return match ? match[1] : '';
}

function parseMoney(val) {
  const n = Number.parseFloat(String(val ?? 0).replace(/,/g, ''));
  return Number.isFinite(n) ? n : 0;
}

const DEFAULT_SEPAY_API_URLS = [
  'https://my.sepay.vn/userapi/transactions/list?limit=20',
  'https://userapi.sepay.vn/v2/transactions?per_page=20',
];

class PaymentService {
  constructor({ config, userRepo, orderRepo, settingsRepo, auditRepo, locketService, sepayFetch }) {
    this.config = config;
    this.userRepo = userRepo;
    this.orderRepo = orderRepo;
    this.settingsRepo = settingsRepo;
    this.auditRepo = auditRepo;
    this.locketService = locketService;
    this.sepayFetch = sepayFetch || (typeof fetch === 'function' ? fetch.bind(globalThis) : null);
    this._lastSyncAt = 0;
    this._syncInFlight = null;
    this._workingSepayUrl = '';
    this._seenUnderpaidTxIds = new Set();
  }

  async createOrReuseOrder({ userId, rawUsername, plan, ipAddress = '' }) {
    const requestedPlan = normalizePlan(plan, '');
    if (!requestedPlan) {
      return {
        ok: false,
        status: 400,
        error: 'Gói dịch vụ không hợp lệ.',
      };
    }

    const prices = this.settingsRepo.getPlanPrices();
    if (requestedPlan === 'trial_7d' && Number(prices.trial_7d || 0) <= 0) {
      return {
        ok: false,
        status: 400,
        error: 'Gói dùng thử 7 ngày hiện đang miễn phí, không cần tạo đơn thanh toán VietQR.',
      };
    }

    const user = this.userRepo.findById(userId);
    const effectiveRaw = rawUsername || (user && user.locket_username) || '';
    const saveRes = await this.locketService.saveUsername({
      userId,
      rawUsername: effectiveRaw,
      ipAddress,
    });
    if (!saveRes.ok) return saveRes;

    const cleanUser = saveRes.user;
    if (requestedPlan === 'trial_7d' && this.userRepo.hasUsedTrial(userId, cleanUser.locketUsername)) {
      return {
        ok: false,
        status: 409,
        code: 'trial_already_used',
        error: 'Người dùng này đã nhận gói dùng thử. Vui lòng chọn gói khác để tiếp tục.',
      };
    }

    const amount = prices[requestedPlan];
    const nowDate = new Date();
    const now = nowDate.toISOString();

    this.orderRepo.expireStaleOrders(now);

    const existing = this.orderRepo.findActivePendingForUser(userId, now);
    if (existing) {
      const existingSanitized = sanitizeOrder(existing);
      return {
        ok: false,
        status: 409,
        code: 'pending_order_exists',
        order: existingSanitized,
        error: `Bạn đang có đơn ${existingSanitized.orderCode} (${existingSanitized.planLabel} · ${existingSanitized.amountFormatted}) chưa thanh toán. Vui lòng hủy đơn cũ trước khi tạo đơn mới.`,
      };
    }

    const expiresAt = new Date(nowDate.getTime() + this.config.orderTtlMs).toISOString();
    let order = null;
    for (let attempt = 0; attempt < 5; attempt += 1) {
      const code = generateOrderCode();
      try {
        order = this.orderRepo.create({
          orderCode: code,
          userId,
          locketUsername: cleanUser.locketUsername,
          plan: requestedPlan,
          amount,
          bankCode: this.config.vietqrBankCode,
          accountNo: this.config.vietqrAccountNo,
          accountName: this.config.vietqrAccountName,
          expiresAt,
          now,
        });
        break;
      } catch (err) {
        if (!String(err && err.message).includes('UNIQUE') || attempt === 4) {
          throw err;
        }
      }
    }

    this.auditRepo.log({
      actorType: 'user',
      actorId: userId,
      action: 'create_payment_order',
      target: order.order_code,
      detail: `${cleanUser.locketUsername} plan=${requestedPlan} amount=${amount}`,
      ipAddress,
      now,
    });

    return {
      ok: true,
      status: 201,
      reused: false,
      user: cleanUser,
      order: sanitizeOrder(order),
    };
  }

  getActivePendingOrder({ userId }) {
    const now = new Date().toISOString();
    this.orderRepo.expireStaleOrders(now);
    const active = this.orderRepo.findActivePendingForUser(userId, now);
    return sanitizeOrder(active);
  }

  listUserOrders({ userId }) {
    const now = new Date().toISOString();
    return this.orderRepo.listByUser(userId, { limit: 50, nowIso: now }).map(sanitizeOrder);
  }

  getOrderStatus({ userId, orderCode }) {
    const now = new Date().toISOString();
    this.orderRepo.expireStaleOrders(now);
    const order = this.orderRepo.findByCode(orderCode);
    if (!order || order.user_id !== userId) {
      return { ok: false, status: 404, error: 'Không tìm thấy đơn thanh toán.' };
    }
    const user = this.userRepo.findById(userId);
    return {
      ok: true,
      status: 200,
      order: sanitizeOrder(order),
      user: sanitizeUser(user),
    };
  }

  cancelOrder({ userId, orderCode, ipAddress = '' }) {
    const now = new Date().toISOString();
    this.orderRepo.expireStaleOrders(now);
    const order = this.orderRepo.findByCode(orderCode);
    if (!order || order.user_id !== userId) {
      return { ok: false, status: 404, error: 'Không tìm thấy đơn thanh toán.' };
    }
    if (order.status === 'paid') {
      return { ok: false, status: 409, error: 'Đơn này đã thanh toán thành công.' };
    }
    this.orderRepo.cancelById(order.id, userId, now);
    this.auditRepo.log({
      actorType: 'user',
      actorId: userId,
      action: 'cancel_payment_order',
      target: order.order_code,
      ipAddress,
      now,
    });
    return {
      ok: true,
      status: 200,
      order: sanitizeOrder(this.orderRepo.findById(order.id)),
    };
  }

  _fulfillPaidOrder(order, { sepayTxId = '', actorType = 'sepay', actorId = 'sepay', ipAddress = '' }) {
    const nowDate = new Date();
    const now = nowDate.toISOString();
    const marked = this.orderRepo.markPaid(order.id, {
      sepayTxId,
      paidAt: now,
      now,
    });
    if (!marked.changed) {
      return {
        ok: true,
        alreadyPaid: true,
        order: sanitizeOrder(marked.order),
        user: sanitizeUser(this.userRepo.findById(order.user_id)),
      };
    }

    const expiresAt = computeExpiresAt(order.plan, nowDate);
    const updatedUser = this.userRepo.updateApproval(order.user_id, {
      status: 'approved',
      plan: order.plan,
      expiresAt,
      note: `Thanh toán đơn ${order.order_code}`,
      approvedBy: actorId,
      now,
    });

    this.auditRepo.log({
      actorType,
      actorId,
      action: 'payment_order_paid',
      target: `${order.order_code}:${order.locket_username}`,
      detail: `plan=${order.plan} amount=${order.amount}${sepayTxId ? ` tx=${sepayTxId}` : ''}`,
      ipAddress,
      now,
    });

    return {
      ok: true,
      alreadyPaid: false,
      order: sanitizeOrder(marked.order),
      user: sanitizeUser(updatedUser),
    };
  }

  _processIncomingTransaction(payload = {}, { actorId = 'webhook', ipAddress = '', logUnknown = true } = {}) {
    const transferType = String(payload.transferType || payload.transfer_type || '').toLowerCase();
    const amountIn = parseMoney(payload.transferAmount ?? payload.amount_in ?? payload.amount ?? 0);
    const amountOut = parseMoney(payload.amount_out ?? 0);

    if (transferType) {
      if (transferType !== 'in') {
        return { ok: true, status: 200, ignored: true, reason: 'not_incoming' };
      }
    } else if (amountIn <= 0 || amountOut > 0) {
      return { ok: true, status: 200, ignored: true, reason: 'not_incoming' };
    }

    const expectedAccount = String(this.config.sepayAccountNumber || '').trim();
    if (expectedAccount) {
      const txAcc = String(payload.account_number || payload.accountNumber || '').trim();
      const txSub = String(payload.sub_account || '').trim();
      if ((txAcc || txSub) && txAcc !== expectedAccount && txSub !== expectedAccount) {
        return { ok: true, status: 200, ignored: true, reason: 'account_mismatch' };
      }
    }

    const orderCode = extractOrderCodeFromText(payload);
    if (!orderCode) {
      return { ok: true, status: 200, ignored: true, reason: 'no_order_code' };
    }

    const now = new Date().toISOString();
    this.orderRepo.expireStaleOrders(now);

    const order = this.orderRepo.findByCode(orderCode);
    if (!order) {
      if (logUnknown) {
        this.auditRepo.log({
          actorType: 'sepay',
          actorId,
          action: 'sepay_unknown_order',
          target: orderCode,
          ipAddress,
          now,
        });
      }
      return { ok: true, status: 200, ignored: true, reason: 'order_not_found' };
    }

    if (order.status === 'paid') {
      return { ok: true, status: 200, alreadyPaid: true, order: sanitizeOrder(order) };
    }

    if (order.status !== 'pending') {
      return { ok: true, status: 200, ignored: true, reason: `order_${order.status}` };
    }

    const txId = String(payload.id || payload.reference_number || payload.referenceCode || '').slice(0, 80);
    if (!Number.isFinite(amountIn) || amountIn < order.amount) {
      const underpaidKey = `${order.order_code}:${txId || amountIn}`;
      if (!this._seenUnderpaidTxIds.has(underpaidKey)) {
        if (this._seenUnderpaidTxIds.size > 500) this._seenUnderpaidTxIds.clear();
        this._seenUnderpaidTxIds.add(underpaidKey);
        this.auditRepo.log({
          actorType: 'sepay',
          actorId,
          action: 'sepay_underpaid',
          target: order.order_code,
          detail: `got=${amountIn} need=${order.amount}`,
          ipAddress,
          now,
        });
      }
      return { ok: true, status: 200, ignored: true, reason: 'underpaid' };
    }

    const fulfilled = this._fulfillPaidOrder(order, {
      sepayTxId: txId,
      actorType: 'sepay',
      actorId,
      ipAddress,
    });
    return { ok: true, status: 200, ...fulfilled };
  }

  handleSepayWebhook({ headers, body, ipAddress = '' }) {
    const configured = String(this.config.sepayApiToken || '').trim();
    if (!configured) {
      return { ok: false, status: 503, error: 'Chưa cấu hình SEPAY_API_TOKEN trên máy chủ.' };
    }

    const incomingToken = extractSepayToken(headers);
    if (!incomingToken || !constantTimeEqual(incomingToken, configured)) {
      return { ok: false, status: 401, error: 'SePay API token không hợp lệ.' };
    }

    const payload = body && typeof body === 'object' ? body : {};
    return this._processIncomingTransaction(payload, {
      actorId: 'webhook',
      ipAddress,
      logUnknown: true,
    });
  }

  async _fetchSepayTransactions() {
    const token = String(this.config.sepayApiToken || '').trim();
    if (!token || !this.sepayFetch) return null;

    const customUrl = String(this.config.sepayApiUrl || '').trim();
    const urls = customUrl
      ? [customUrl]
      : this._workingSepayUrl
        ? [this._workingSepayUrl]
        : DEFAULT_SEPAY_API_URLS;

    for (const url of urls) {
      try {
        const res = await this.sepayFetch(url, {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${token}`,
            Accept: 'application/json',
            'User-Agent': 'DAG-Portal/1.0',
          },
          signal: typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(8000) : undefined,
        });
        if (!res || !res.ok) continue;
        const json = await res.json();
        const list = Array.isArray(json && json.transactions)
          ? json.transactions
          : Array.isArray(json && json.data)
            ? json.data
            : null;
        if (!list) continue;
        if (!customUrl) this._workingSepayUrl = url;
        return list;
      } catch {
        // Try fallback URL on network/timeout error
      }
    }
    return null;
  }

  async syncSepayTransactions({ force = false } = {}) {
    const token = String(this.config.sepayApiToken || '').trim();
    if (!token || !this.sepayFetch) {
      return { ok: false, skipped: true, reason: 'no_token', matched: 0 };
    }
    if (this._syncInFlight) return this._syncInFlight;

    const nowMs = Date.now();
    if (!force && nowMs - this._lastSyncAt < 3000) {
      return { ok: true, throttled: true, matched: 0 };
    }
    if (this.orderRepo.countActivePending(new Date(nowMs).toISOString()) === 0) {
      return { ok: true, skipped: true, reason: 'no_pending_orders', matched: 0 };
    }

    this._lastSyncAt = nowMs;
    this._syncInFlight = (async () => {
      const transactions = await this._fetchSepayTransactions();
      if (!Array.isArray(transactions)) {
        return { ok: false, matched: 0, error: 'Không thể kết nối SePay API Access.' };
      }
      let matched = 0;
      for (const tx of transactions) {
        const res = this._processIncomingTransaction(tx, {
          actorId: 'sepay-api',
          logUnknown: false,
        });
        if (res && res.ok && !res.ignored && !res.alreadyPaid && res.order && res.order.status === 'paid') {
          matched += 1;
        }
      }
      return { ok: true, matched };
    })();

    try {
      return await this._syncInFlight;
    } finally {
      this._syncInFlight = null;
    }
  }

  adminRejectOrder(orderId) {
    const order = this.orderRepo.findById(orderId);
    if (!order) return { ok: false, status: 404, error: 'Không tìm thấy đơn thanh toán.' };
    if (order.status === 'cancelled') return { ok: true, status: 200 };
    const changed = this.orderRepo.rejectUnpaid(orderId, new Date().toISOString());
    return changed ? { ok: true, status: 200 }
      : { ok: false, status: 409, error: 'Trạng thái đơn đã thay đổi. Vui lòng tải lại.' };
  }

  adminConfirmOrder(orderId, ipAddress = '') {
    const now = new Date().toISOString();
    this.orderRepo.expireStaleOrders(now);
    const order = this.orderRepo.findById(orderId);
    if (!order) {
      return { ok: false, status: 404, error: 'Không tìm thấy đơn thanh toán.' };
    }
    if (order.status === 'paid') {
      return { ok: true, status: 200, alreadyPaid: true, order: sanitizeOrder(order) };
    }
    if (order.status === 'cancelled') {
      return { ok: false, status: 409, error: 'Đơn này đã bị hủy.' };
    }
    if (order.status === 'expired') {
      // Allow admin to force-confirm if user actually transferred slightly after 10 minutes
      this.orderRepo.db
        .prepare("UPDATE payment_orders SET status = 'pending', updated_at = ? WHERE id = ?")
        .run(now, order.id);
    }
    const freshOrder = this.orderRepo.findById(order.id);
    const fulfilled = this._fulfillPaidOrder(freshOrder, {
      sepayTxId: 'manual-admin',
      actorType: 'admin',
      actorId: 'admin',
      ipAddress,
    });
    return { ok: true, status: 200, ...fulfilled };
  }
}

module.exports = {
  PaymentService,
  sanitizeOrder,
  generateOrderCode,
  buildVietQrUrl,
  extractOrderCodeFromText,
};

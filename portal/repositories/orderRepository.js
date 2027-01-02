'use strict';

class OrderRepository {
  constructor(db) {
    this.db = db;
  }

  expireStaleOrders(nowIso = new Date().toISOString()) {
    this.db
      .prepare(`
        UPDATE payment_orders
        SET status = 'expired', updated_at = ?
        WHERE status = 'pending' AND expires_at <= ?
      `)
      .run(nowIso, nowIso);
  }

  findById(id) {
    return this.db.prepare('SELECT * FROM payment_orders WHERE id = ?').get(id) || null;
  }

  findByCode(orderCode) {
    const code = String(orderCode || '').trim().toUpperCase();
    if (!code) return null;
    return this.db.prepare('SELECT * FROM payment_orders WHERE order_code = ?').get(code) || null;
  }

  findActivePendingForUser(userId, nowIso = new Date().toISOString()) {
    return (
      this.db
        .prepare(`
          SELECT * FROM payment_orders
          WHERE user_id = ? AND status = 'pending' AND expires_at > ?
          ORDER BY id DESC
          LIMIT 1
        `)
        .get(userId, nowIso) || null
    );
  }

  cancelPendingForUser(userId, exceptOrderCode = '', nowIso = new Date().toISOString()) {
    if (exceptOrderCode) {
      this.db
        .prepare(`
          UPDATE payment_orders
          SET status = 'cancelled', updated_at = ?
          WHERE user_id = ? AND status = 'pending' AND order_code != ?
        `)
        .run(nowIso, userId, exceptOrderCode);
    } else {
      this.db
        .prepare(`
          UPDATE payment_orders
          SET status = 'cancelled', updated_at = ?
          WHERE user_id = ? AND status = 'pending'
        `)
        .run(nowIso, userId);
    }
  }

  create({ orderCode, userId, locketUsername, plan, amount, bankCode, accountNo, accountName, expiresAt, now }) {
    const res = this.db
      .prepare(`
        INSERT INTO payment_orders (
          order_code, user_id, locket_username, plan, amount,
          bank_code, account_no, account_name, status, expires_at, created_at, updated_at
        ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, 'pending', ?, ?, ?)
      `)
      .run(orderCode, userId, locketUsername, plan, amount, bankCode, accountNo, accountName, expiresAt, now, now);
    return this.findById(Number(res.lastInsertRowid));
  }

  markPaid(orderId, { sepayTxId = '', paidAt, now }) {
    const res = this.db
      .prepare(`
        UPDATE payment_orders
        SET status = 'paid',
            sepay_tx_id = ?,
            paid_at = ?,
            updated_at = ?
        WHERE id = ? AND status = 'pending'
      `)
      .run(sepayTxId, paidAt, now, orderId);
    return { changed: res.changes > 0, order: this.findById(orderId) };
  }

  rejectUnpaid(orderId, now) {
    return this.db.prepare(`
      UPDATE payment_orders SET status = 'cancelled', updated_at = ?
      WHERE id = ? AND status IN ('pending', 'expired')
    `).run(now, orderId).changes > 0;
  }

  cancelById(orderId, userId, now) {
    const res = this.db
      .prepare(`
        UPDATE payment_orders
        SET status = 'cancelled', updated_at = ?
        WHERE id = ? AND user_id = ? AND status = 'pending'
      `)
      .run(now, orderId, userId);
    return res.changes > 0;
  }

  listByUser(userId, { limit = 50, nowIso = new Date().toISOString() } = {}) {
    this.expireStaleOrders(nowIso);
    return this.db
      .prepare(`
        SELECT o.*, u.username AS web_username
        FROM payment_orders o
        LEFT JOIN users u ON u.id = o.user_id
        WHERE o.user_id = ?
        ORDER BY o.id DESC
        LIMIT ?
      `)
      .all(userId, limit);
  }

  countOrders() {
    return this.db.prepare("SELECT COUNT(*) AS total FROM payment_orders").get().total;
  }

  countActivePending(nowIso = new Date().toISOString()) {
    this.expireStaleOrders(nowIso);
    return this.db
      .prepare("SELECT COUNT(*) AS total FROM payment_orders WHERE status = 'pending' AND expires_at > ?")
      .get(nowIso).total;
  }

  listRecent({ limit = 50, offset = 0, nowIso = new Date().toISOString() } = {}) {
    this.expireStaleOrders(nowIso);
    return this.db
      .prepare(`
        SELECT o.*, u.username AS web_username
        FROM payment_orders o
        LEFT JOIN users u ON u.id = o.user_id
        ORDER BY o.id DESC
        LIMIT ? OFFSET ?
      `)
      .all(limit, offset);
  }
}

module.exports = { OrderRepository };

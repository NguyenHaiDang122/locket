'use strict';

class UserRepository {
  constructor(db) {
    this.db = db;
  }

  create({ username, email, passwordHash, now }) {
    const stmt = this.db.prepare(`
      INSERT INTO users (username, email, password_hash, status, locket_status, plan, created_at, updated_at)
      VALUES (?, ?, ?, 'active', 'none', 'trial_7d', ?, ?)
    `);
    const result = stmt.run(username, email || null, passwordHash, now, now);
    return this.findById(Number(result.lastInsertRowid));
  }

  findById(id) {
    return this.db.prepare('SELECT * FROM users WHERE id = ?').get(id) || null;
  }

  findByUsername(username) {
    return this.db.prepare('SELECT * FROM users WHERE username = ?').get(username) || null;
  }

  findByEmail(email) {
    if (!email) return null;
    return this.db.prepare('SELECT * FROM users WHERE email = ?').get(email) || null;
  }

  findByIdentifier(identifier) {
    const norm = String(identifier || '').trim().toLowerCase();
    if (!norm) return null;
    return (
      this.db.prepare('SELECT * FROM users WHERE username = ? OR email = ?').get(norm, norm) || null
    );
  }

  findByLocketUsername(locketUsername) {
    return (
      this.db.prepare('SELECT * FROM users WHERE locket_username = ?').get(locketUsername) || null
    );
  }

  saveLocketUsernameOnly(userId, locketUsername, now) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const owner = this.findByLocketUsername(locketUsername);
      if (owner && owner.id !== userId) {
        this.db.exec('ROLLBACK');
        return { ok: false, reason: 'taken' };
      }
      const current = this.findById(userId);
      const changed = !current || current.locket_username !== locketUsername;
      if (changed) {
        this.db
          .prepare(`
            UPDATE users
            SET locket_username = ?,
                locket_status = 'none',
                expires_at = NULL,
                locket_note = '',
                username_changed_at = ?,
                approved_at = NULL,
                approved_by = NULL,
                updated_at = ?
            WHERE id = ?
          `)
          .run(locketUsername, now, now, userId);
      } else {
        this.db
          .prepare('UPDATE users SET updated_at = ? WHERE id = ?')
          .run(now, userId);
      }
      this.db.exec('COMMIT');
      return { ok: true, changed, user: this.findById(userId) };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch (_) {}
      if (String(err && err.message).includes('UNIQUE')) {
        return { ok: false, reason: 'taken' };
      }
      throw err;
    }
  }

  hasUsedTrial(userId, locketUsername) {
    const u = this.findById(userId);
    if (u && u.trial_used) return true;
    if (locketUsername) {
      const row = this.db
        .prepare('SELECT 1 AS used FROM used_trials WHERE locket_username = ?')
        .get(locketUsername);
      if (row) return true;
    }
    return false;
  }

  activateTrialImmediate(userId, locketUsername, expiresAt, now) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const owner = this.findByLocketUsername(locketUsername);
      if (owner && owner.id !== userId) {
        this.db.exec('ROLLBACK');
        return { ok: false, reason: 'taken' };
      }
      const current = this.findById(userId);
      const usedLocket = this.db
        .prepare('SELECT 1 AS used FROM used_trials WHERE locket_username = ?')
        .get(locketUsername);
      if ((current && current.trial_used) || usedLocket) {
        this.db.exec('ROLLBACK');
        return { ok: false, reason: 'trial_used' };
      }
      this.db
        .prepare(`
          UPDATE users
          SET locket_username = ?,
              locket_status = 'approved',
              plan = 'trial_7d',
              expires_at = ?,
              trial_used = 1,
              locket_note = '',
              username_changed_at = COALESCE(username_changed_at, ?),
              approved_at = ?,
              approved_by = 'trial_auto',
              updated_at = ?
          WHERE id = ?
        `)
        .run(locketUsername, expiresAt, now, now, now, userId);
      this.db
        .prepare(`
          INSERT INTO used_trials (locket_username, user_id, created_at)
          VALUES (?, ?, ?)
        `)
        .run(locketUsername, userId, now);
      this.db.exec('COMMIT');
      return { ok: true, user: this.findById(userId) };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch (_) {}
      if (String(err && err.message).includes('UNIQUE')) {
        return { ok: false, reason: 'taken' };
      }
      throw err;
    }
  }

  claimLocketUsername(userId, locketUsername, plan, now) {
    this.db.exec('BEGIN IMMEDIATE');
    try {
      const owner = this.findByLocketUsername(locketUsername);
      if (owner && owner.id !== userId) {
        this.db.exec('ROLLBACK');
        return { ok: false, reason: 'taken' };
      }
      this.db
        .prepare(`
          UPDATE users
          SET locket_username = ?,
              locket_status = 'pending',
              plan = ?,
              expires_at = NULL,
              locket_note = '',
              username_changed_at = ?,
              approved_at = NULL,
              approved_by = NULL,
              updated_at = ?
          WHERE id = ?
        `)
        .run(locketUsername, plan, now, now, userId);
      this.db.exec('COMMIT');
      return { ok: true, user: this.findById(userId) };
    } catch (err) {
      try {
        this.db.exec('ROLLBACK');
      } catch (_) {}
      if (String(err && err.message).includes('UNIQUE')) {
        return { ok: false, reason: 'taken' };
      }
      throw err;
    }
  }

  updateApproval(userId, { status, plan, expiresAt, note, approvedBy, now }) {
    const approvedAt = status === 'approved' ? now : null;
    const nextExpires = status === 'approved' ? (expiresAt || null) : null;
    this.db
      .prepare(`
        UPDATE users
        SET locket_status = ?,
            plan = COALESCE(?, plan),
            trial_used = CASE WHEN ? = 'approved' AND ? = 'trial_7d' THEN 1 ELSE trial_used END,
            expires_at = ?,
            locket_note = ?,
            approved_at = ?,
            approved_by = ?,
            updated_at = ?
        WHERE id = ?
      `)
      .run(
        status,
        plan || null,
        status,
        plan || '',
        nextExpires,
        note || '',
        approvedAt,
        status === 'approved' ? approvedBy : null,
        now,
        userId,
      );
    return this.findById(userId);
  }

  updateAccountStatus(userId, status, now) {
    this.db
      .prepare('UPDATE users SET status = ?, updated_at = ? WHERE id = ?')
      .run(status, now, userId);
    return this.findById(userId);
  }

  clearLocketBinding(userId, now) {
    this.db
      .prepare(`
        UPDATE users
        SET locket_username = NULL,
            locket_status = 'none',
            expires_at = NULL,
            locket_note = '',
            approved_at = NULL,
            approved_by = NULL,
            updated_at = ?
        WHERE id = ?
      `)
      .run(now, userId);
    return this.findById(userId);
  }

  listUsers({ filter = 'all', search = '', limit = 200, nowIso = new Date().toISOString() } = {}) {
    const clauses = [];
    const params = [];

    if (filter === 'pending' || filter === 'rejected' || filter === 'none') {
      clauses.push('locket_status = ?');
      params.push(filter);
    } else if (filter === 'approved') {
      clauses.push("status = 'active' AND locket_status = 'approved' AND (expires_at IS NULL OR expires_at > ?)");
      params.push(nowIso);
    } else if (filter === 'expired') {
      clauses.push("locket_status = 'approved' AND expires_at IS NOT NULL AND expires_at <= ?");
      params.push(nowIso);
    } else if (filter === 'banned') {
      clauses.push("status = 'banned'");
    }

    const q = String(search || '').trim().toLowerCase();
    if (q) {
      clauses.push('(username LIKE ? OR email LIKE ? OR locket_username LIKE ?)');
      const pat = `%${q}%`;
      params.push(pat, pat, pat);
    }

    const where = clauses.length ? `WHERE ${clauses.join(' AND ')}` : '';
    params.push(limit);

    return this.db
      .prepare(`
        SELECT id, username, email, status, locket_username, locket_status, plan, expires_at,
               locket_note, username_changed_at, approved_at, approved_by, created_at, updated_at
        FROM users
        ${where}
        ORDER BY
          CASE locket_status WHEN 'pending' THEN 0 WHEN 'approved' THEN 1 WHEN 'rejected' THEN 2 ELSE 3 END,
          id DESC
        LIMIT ?
      `)
      .all(...params);
  }

  listApprovedUsernames(nowIso = new Date().toISOString()) {
    return this.db
      .prepare(`
        SELECT locket_username
        FROM users
        WHERE status = 'active'
          AND locket_status = 'approved'
          AND locket_username IS NOT NULL
          AND locket_username != ''
          AND (expires_at IS NULL OR expires_at > ?)
      `)
      .all(nowIso)
      .map((r) => r.locket_username);
  }

  listDeniedDohUserIds(nowIso = new Date().toISOString()) {
    return this.db
      .prepare(`
        SELECT id
        FROM users
        WHERE status != 'active'
           OR locket_status != 'approved'
           OR (expires_at IS NOT NULL AND expires_at <= ?)
      `)
      .all(nowIso)
      .map((r) => `u${r.id}`);
  }

  dailyOverview(nowIso) {
    return this.db.prepare(`
      WITH RECURSIVE days(day) AS (
        SELECT date(?, '+7 hours', '-29 days')
        UNION ALL SELECT date(day, '+1 day') FROM days WHERE day < date(?, '+7 hours')
      ), payments AS (
        SELECT date(paid_at, '+7 hours') day, SUM(amount) revenue
        FROM payment_orders WHERE status = 'paid' AND date(paid_at, '+7 hours') >= (SELECT MIN(day) FROM days)
        GROUP BY day
      ), registrations AS (
        SELECT date(created_at, '+7 hours') day, COUNT(*) users
        FROM users WHERE date(created_at, '+7 hours') >= (SELECT MIN(day) FROM days)
        GROUP BY day
      )
      SELECT days.day, COALESCE(revenue, 0) revenue, COALESCE(users, 0) users
      FROM days LEFT JOIN payments USING(day) LEFT JOIN registrations USING(day) ORDER BY days.day
    `).all(nowIso, nowIso);
  }

  getStats(nowIso = new Date().toISOString()) {
    return this.db
      .prepare(`
        SELECT
          COUNT(*) AS total,
          SUM(CASE WHEN locket_status = 'pending' AND status = 'active' THEN 1 ELSE 0 END) AS pending,
          SUM(CASE WHEN locket_status = 'approved' AND status = 'active' AND (expires_at IS NULL OR expires_at > ?) THEN 1 ELSE 0 END) AS approved,
          SUM(CASE WHEN locket_status = 'approved' AND expires_at IS NOT NULL AND expires_at <= ? THEN 1 ELSE 0 END) AS expired,
          SUM(CASE WHEN status = 'banned' THEN 1 ELSE 0 END) AS banned
        FROM users
      `)
      .get(nowIso, nowIso);
  }
}

module.exports = { UserRepository };

'use strict';

class SessionRepository {
  constructor(db) {
    this.db = db;
  }

  create({ idHash, userId = null, role, expiresAt, ipAddress = '', now }) {
    this.db
      .prepare(`
        INSERT INTO sessions (id_hash, user_id, role, expires_at, ip_address, created_at)
        VALUES (?, ?, ?, ?, ?, ?)
      `)
      .run(idHash, userId, role, expiresAt, ipAddress, now);
  }

  findValid(idHash, nowMs = Date.now()) {
    const row = this.db
      .prepare('SELECT * FROM sessions WHERE id_hash = ?')
      .get(idHash);
    if (!row) return null;
    if (row.expires_at <= nowMs) {
      this.deleteByHash(idHash);
      return null;
    }
    return row;
  }

  deleteByHash(idHash) {
    this.db.prepare('DELETE FROM sessions WHERE id_hash = ?').run(idHash);
  }

  deleteAllForUser(userId) {
    this.db.prepare("DELETE FROM sessions WHERE user_id = ? AND role = 'user'").run(userId);
  }

  purgeExpired(nowMs = Date.now()) {
    this.db.prepare('DELETE FROM sessions WHERE expires_at <= ?').run(nowMs);
  }
}

module.exports = { SessionRepository };

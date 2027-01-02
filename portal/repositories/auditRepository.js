'use strict';

class AuditRepository {
  constructor(db) {
    this.db = db;
  }

  log({ actorType, actorId, action, target = '', detail = '', ipAddress = '', now }) {
    this.db
      .prepare(`
        INSERT INTO audit_logs (actor_type, actor_id, action, target, detail, ip_address, created_at)
        VALUES (?, ?, ?, ?, ?, ?, ?)
      `)
      .run(actorType, String(actorId), action, target, detail, ipAddress, now);
  }

  listRecent(limit = 50) {
    return this.db
      .prepare('SELECT * FROM audit_logs ORDER BY id DESC LIMIT ?')
      .all(limit);
  }
}

module.exports = { AuditRepository };

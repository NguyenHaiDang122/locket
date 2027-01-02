'use strict';

const {
  constantTimeEqual,
  hashPassword,
  verifyPassword,
  generateSessionToken,
  hashSessionToken,
} = require('./securityService');
const { PLANS, normalizePlan, isUserExpired } = require('./plans');

const USERNAME_RE = /^[a-z0-9_.-]{3,32}$/;
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function parseAccountInput(rawAccount, rawEmail) {
  const acc = String(rawAccount || '').trim().toLowerCase();
  const extraEmail = String(rawEmail || '').trim().toLowerCase();

  if (!acc) {
    return { ok: false, error: 'Vui lòng nhập email hoặc tên đăng nhập.' };
  }

  if (acc.includes('@')) {
    if (!EMAIL_RE.test(acc) || acc.length > 120) {
      return { ok: false, error: 'Địa chỉ email không hợp lệ.' };
    }
    return { ok: true, username: acc, email: acc };
  }

  if (!USERNAME_RE.test(acc)) {
    return {
      ok: false,
      error: 'Tên đăng nhập dài 3–32 ký tự, chỉ gồm chữ thường, số và _ . -',
    };
  }

  if (extraEmail) {
    if (!EMAIL_RE.test(extraEmail) || extraEmail.length > 120) {
      return { ok: false, error: 'Địa chỉ email không hợp lệ.' };
    }
    return { ok: true, username: acc, email: extraEmail };
  }

  return { ok: true, username: acc, email: null };
}

function sanitizeUser(user) {
  if (!user) return null;
  const planId = normalizePlan(user.plan);
  const expired = user.locket_status === 'approved' && isUserExpired(user);
  return {
    id: user.id,
    username: user.username,
    email: user.email || null,
    status: user.status,
    locketUsername: user.locket_username || null,
    locketStatus: user.locket_status,
    plan: planId,
    planLabel: PLANS[planId].label,
    expiresAt: user.expires_at || null,
    isExpired: expired,
    trialUsed: Boolean(user.trial_used),
    locketNote: user.locket_note || '',
    usernameChangedAt: user.username_changed_at || null,
    approvedAt: user.approved_at || null,
    createdAt: user.created_at,
  };
}

class AuthService {
  constructor({ config, userRepo, sessionRepo, auditRepo, settingsRepo }) {
    this.config = config;
    this.userRepo = userRepo;
    this.sessionRepo = sessionRepo;
    this.auditRepo = auditRepo;
    this.settingsRepo = settingsRepo || null;
  }

  register({ account, email, password, ipAddress = '' }) {
    const parsed = parseAccountInput(account, email);
    if (!parsed.ok) {
      return { ok: false, status: 400, error: parsed.error };
    }

    const pw = String(password || '');
    if (pw.length < 8 || pw.length > 128) {
      return { ok: false, status: 400, error: 'Mật khẩu phải từ 8 đến 128 ký tự.' };
    }

    if (this.userRepo.findByUsername(parsed.username) || (parsed.email && this.userRepo.findByEmail(parsed.email))) {
      return { ok: false, status: 409, error: 'Email hoặc tên đăng nhập đã tồn tại.' };
    }

    const now = new Date().toISOString();
    const passwordHash = hashPassword(pw);
    const user = this.userRepo.create({
      username: parsed.username,
      email: parsed.email,
      passwordHash,
      now,
    });

    const token = this.#issueSession({ userId: user.id, role: 'user', ipAddress });
    this.auditRepo.log({
      actorType: 'user',
      actorId: user.id,
      action: 'register',
      target: user.username,
      ipAddress,
      now,
    });

    return { ok: true, status: 201, user: sanitizeUser(user), token };
  }

  login({ account, password, ipAddress = '' }) {
    const identifier = String(account || '').trim().toLowerCase();
    const pw = String(password || '');
    if (!identifier || !pw) {
      return { ok: false, status: 400, error: 'Vui lòng nhập đầy đủ tài khoản và mật khẩu.' };
    }

    const user = this.userRepo.findByIdentifier(identifier);
    if (!user || !verifyPassword(pw, user.password_hash)) {
      return { ok: false, status: 401, error: 'Tài khoản hoặc mật khẩu không đúng.' };
    }

    if (user.status !== 'active') {
      return { ok: false, status: 403, error: 'Tài khoản đã bị khóa bởi quản trị viên.' };
    }

    const now = new Date().toISOString();
    const token = this.#issueSession({ userId: user.id, role: 'user', ipAddress });
    this.auditRepo.log({
      actorType: 'user',
      actorId: user.id,
      action: 'login',
      target: user.username,
      ipAddress,
      now,
    });

    return { ok: true, status: 200, user: sanitizeUser(user), token };
  }

  setAdminPassword(newPassword, ipAddress = '') {
    const pw = String(newPassword || '');
    if (pw.length < 8 || pw.length > 128) {
      return { ok: false, status: 400, error: 'Mật khẩu Admin phải từ 8 đến 128 ký tự.' };
    }
    if (!this.settingsRepo) {
      return { ok: false, status: 500, error: 'Không thể truy cập bảng settings.' };
    }
    const now = new Date().toISOString();
    this.settingsRepo.set('admin_password_hash', hashPassword(pw), now);
    this.auditRepo.log({
      actorType: 'admin',
      actorId: 'admin',
      action: 'admin_password_updated',
      ipAddress,
      now,
    });
    return { ok: true, status: 200 };
  }

  loginAdmin({ password, ipAddress = '' }) {
    const dbHash = this.settingsRepo ? this.settingsRepo.get('admin_password_hash', '') : '';
    const fallbackPw = String((this.config && this.config.adminPassword) || '');

    if (!dbHash && !fallbackPw) {
      return {
        ok: false,
        status: 503,
        error: 'Mật khẩu Admin chưa được thiết lập trong DB. Chạy: node portal/set-admin-password.js <mat_khau>',
      };
    }

    const ok = dbHash
      ? verifyPassword(password || '', dbHash)
      : constantTimeEqual(password || '', fallbackPw);

    if (!ok) {
      this.auditRepo.log({
        actorType: 'anon',
        actorId: '0',
        action: 'admin_login_failed',
        ipAddress,
        now: new Date().toISOString(),
      });
      return { ok: false, status: 401, error: 'Mật khẩu quản trị không đúng.' };
    }

    const token = this.#issueSession({ userId: null, role: 'admin', ipAddress });
    this.auditRepo.log({
      actorType: 'admin',
      actorId: 'admin',
      action: 'admin_login',
      ipAddress,
      now: new Date().toISOString(),
    });
    return { ok: true, status: 200, token };
  }

  authenticateSession(rawToken, requiredRole = 'user') {
    if (!rawToken) return null;
    const idHash = hashSessionToken(rawToken, this.config.sessionSecret);
    const session = this.sessionRepo.findValid(idHash);
    if (!session || session.role !== requiredRole) return null;

    if (requiredRole === 'admin') {
      return { role: 'admin', idHash };
    }

    const user = this.userRepo.findById(session.user_id);
    if (!user || user.status !== 'active') {
      this.sessionRepo.deleteByHash(idHash);
      return null;
    }
    return { role: 'user', idHash, user };
  }

  logout(rawToken) {
    if (!rawToken) return;
    const idHash = hashSessionToken(rawToken, this.config.sessionSecret);
    this.sessionRepo.deleteByHash(idHash);
  }

  #issueSession({ userId, role, ipAddress }) {
    const token = generateSessionToken();
    const idHash = hashSessionToken(token, this.config.sessionSecret);
    const ttl = role === 'admin' ? this.config.adminSessionTtlMs : this.config.sessionTtlMs;
    this.sessionRepo.create({
      idHash,
      userId,
      role,
      expiresAt: Date.now() + ttl,
      ipAddress,
      now: new Date().toISOString(),
    });
    return token;
  }
}

module.exports = { AuthService, sanitizeUser, parseAccountInput };

'use strict';

const fs = require('fs');
const { buildMobileconfig, pemToBase64, loadCaDerBase64 } = require('../../api/lib/mobileconfig');
const { signDohToken } = require('./securityService');
const { sanitizeUser } = require('./authService');
const { PLANS, normalizePlan, computeExpiresAt, isUserExpired } = require('./plans');
const { generateOrderCode, sanitizeOrder } = require('./paymentService');
const {
  LOCKET_USERNAME_RE,
  normalizeLocketUsername,
  createLocketProfileLookup,
} = require('./locketProfileService');

const TRIAL_USED_ERROR = 'Người dùng này đã nhận gói dùng thử. Vui lòng chọn gói khác để tiếp tục.';

class LocketService {
  constructor({ config, userRepo, orderRepo, settingsRepo, auditRepo, profileLookup }) {
    this.config = config;
    this.userRepo = userRepo;
    this.orderRepo = orderRepo;
    this.settingsRepo = settingsRepo;
    this.auditRepo = auditRepo;
    this.profileLookup = profileLookup || createLocketProfileLookup();
  }

  async checkUsernameAvailability({ userId, rawUsername }) {
    const lookup = await this.profileLookup(rawUsername);
    if (!lookup.ok) {
      return { ok: false, status: lookup.status || 400, error: lookup.error };
    }
    const existingOwner = this.userRepo.findByLocketUsername(lookup.username);
    const takenByOther = Boolean(existingOwner && existingOwner.id !== userId);
    if (takenByOther) {
      return {
        ok: true,
        exists: lookup.exists,
        verified: lookup.verified,
        takenByOther: true,
        username: lookup.username,
        profile: lookup.profile || null,
        error: 'Username Locket này đã được tài khoản khác đăng ký.',
      };
    }
    return {
      ok: true,
      exists: lookup.exists,
      verified: lookup.verified,
      takenByOther: false,
      username: lookup.username,
      profile: lookup.profile || null,
      warning: lookup.warning || '',
      error: lookup.exists ? '' : lookup.error,
    };
  }

  async _validateAndCheckUsername(user, rawUsername) {
    if (!user || user.status !== 'active') {
      return { ok: false, status: 403, error: 'Tài khoản không hợp lệ hoặc đã bị khóa.' };
    }

    const locketUsername = normalizeLocketUsername(rawUsername);
    if (!LOCKET_USERNAME_RE.test(locketUsername)) {
      return {
        ok: false,
        status: 400,
        error: 'Username Locket không hợp lệ (2–30 ký tự: chữ thường, số, dấu chấm hoặc gạch dưới).',
      };
    }

    const lookup = await this.profileLookup(locketUsername);
    if (lookup.verified && !lookup.exists) {
      return {
        ok: false,
        status: 404,
        error: lookup.error || `Không tìm thấy tài khoản @${locketUsername} trên Locket.`,
      };
    }

    if (
      user.locket_username &&
      user.locket_username !== locketUsername &&
      user.locket_status === 'approved' &&
      !isUserExpired(user) &&
      user.username_changed_at &&
      this.config.usernameChangeCooldownMs > 0
    ) {
      const elapsed = Date.now() - Date.parse(user.username_changed_at);
      if (Number.isFinite(elapsed) && elapsed < this.config.usernameChangeCooldownMs) {
        const waitSec = Math.ceil((this.config.usernameChangeCooldownMs - elapsed) / 1000);
        return {
          ok: false,
          status: 429,
          error: `Bạn vừa đổi username gần đây, vui lòng thử lại sau ${waitSec} giây.`,
        };
      }
    }

    return { ok: true, locketUsername };
  }

  async saveUsername({ userId, rawUsername, ipAddress = '' }) {
    const user = this.userRepo.findById(userId);
    const check = await this._validateAndCheckUsername(user, rawUsername);
    if (!check.ok) return check;

    const now = new Date().toISOString();
    const saved = this.userRepo.saveLocketUsernameOnly(user.id, check.locketUsername, now);
    if (!saved.ok) {
      return {
        ok: false,
        status: 409,
        error: 'Username Locket này đã được tài khoản khác đăng ký.',
      };
    }

    if (saved.changed) {
      this.auditRepo.log({
        actorType: 'user',
        actorId: user.id,
        action: user.locket_username ? 'locket_change_username' : 'locket_save_username',
        target: check.locketUsername,
        detail: user.locket_username ? `old=${user.locket_username}` : '',
        ipAddress,
        now,
      });
    }

    return {
      ok: true,
      status: 200,
      changed: saved.changed,
      user: sanitizeUser(saved.user),
      message: saved.changed
        ? `Đã lưu @${check.locketUsername}. Bấm Kích hoạt để tiếp tục.`
        : `Đã lưu @${check.locketUsername}.`,
    };
  }

  async activateUsername({ userId, rawUsername, plan, ipAddress = '' }) {
    const user = this.userRepo.findById(userId);
    const effectiveRaw = rawUsername || (user && user.locket_username) || '';
    const check = await this._validateAndCheckUsername(user, effectiveRaw);
    if (!check.ok) return check;

    const requestedPlan = normalizePlan(plan, user.plan || 'trial_7d');
    const prices = this.settingsRepo ? this.settingsRepo.getPlanPrices() : { trial_7d: 0 };

    if (requestedPlan !== 'trial_7d' || Number(prices.trial_7d || 0) > 0) {
      return {
        ok: false,
        status: 402,
        code: 'payment_required',
        error: `Gói ${PLANS[requestedPlan].label} cần tạo đơn thanh toán VietQR trước khi kích hoạt.`,
      };
    }

    if (this.userRepo.hasUsedTrial(user.id, check.locketUsername)) {
      return {
        ok: false,
        status: 409,
        code: 'trial_already_used',
        error: TRIAL_USED_ERROR,
      };
    }

    const nowDate = new Date();
    const now = nowDate.toISOString();
    const expiresAt = computeExpiresAt('trial_7d', nowDate);
    const res = this.userRepo.activateTrialImmediate(user.id, check.locketUsername, expiresAt, now);
    if (!res.ok) {
      return {
        ok: false,
        status: 409,
        code: res.reason === 'trial_used' ? 'trial_already_used' : 'taken',
        error: res.reason === 'trial_used'
          ? TRIAL_USED_ERROR
          : 'Username Locket này đã được tài khoản khác đăng ký.',
      };
    }

    let trialOrder = null;
    if (this.orderRepo) {
      for (let attempt = 0; attempt < 5; attempt += 1) {
        const code = generateOrderCode();
        try {
          const created = this.orderRepo.create({
            orderCode: code,
            userId: user.id,
            locketUsername: check.locketUsername,
            plan: 'trial_7d',
            amount: 0,
            bankCode: 'FREE',
            accountNo: '-',
            accountName: 'MIEN PHI 7 NGAY',
            expiresAt,
            now,
          });
          const paid = this.orderRepo.markPaid(created.id, {
            sepayTxId: 'free-trial-7d',
            paidAt: now,
            now,
          });
          trialOrder = sanitizeOrder(paid.order);
          break;
        } catch (err) {
          if (!String(err && err.message).includes('UNIQUE') || attempt === 4) {
            throw err;
          }
        }
      }
    }

    this.auditRepo.log({
      actorType: 'user',
      actorId: user.id,
      action: 'locket_activate_trial',
      target: check.locketUsername,
      detail: `plan=trial_7d exp=${expiresAt}${trialOrder ? ` order=${trialOrder.orderCode}` : ''}`,
      ipAddress,
      now,
    });

    return {
      ok: true,
      status: 200,
      mode: 'trial_activated',
      user: sanitizeUser(res.user),
      order: trialOrder,
      message: 'Đã kích hoạt gói Dùng thử 7 ngày thành công!',
    };
  }

  generateUserMobileconfig({ userId, ipAddress = '' }) {
    const user = this.userRepo.findById(userId);
    if (!user || user.status !== 'active') {
      return { ok: false, status: 403, error: 'Tài khoản không hợp lệ hoặc đã bị khóa.' };
    }
    if (user.locket_status !== 'approved' || !user.locket_username) {
      return {
        ok: false,
        status: 403,
        error: 'Tài khoản chưa được kích hoạt Gold. Vui lòng chọn gói và hoàn tất kích hoạt trước.',
      };
    }
    if (isUserExpired(user)) {
      return {
        ok: false,
        status: 403,
        error: 'Gói kích hoạt của bạn đã hết hạn. Vui lòng gia hạn để tải lại hồ sơ DNS.',
      };
    }

    if (!this.config.dohTokenSecret || !this.config.dohTokenSecret.trim()) {
      return {
        ok: false,
        status: 500,
        error: 'Máy chủ chưa cấu hình DOH_TOKEN_SECRET để cấp hồ sơ riêng.',
      };
    }

    const token = signDohToken(user.id, this.config.dohTokenSecret);
    const baseUrl = this.config.dohBaseUrl.replace(/\/+$/, '');
    const userDohUrl = `${baseUrl}/${token}/fly/dns-query`;

    let caDer = '';
    if (this.config.caCertPath && fs.existsSync(this.config.caCertPath)) {
      caDer = pemToBase64(fs.readFileSync(this.config.caCertPath, 'utf8'));
    }
    if (!caDer) caDer = loadCaDerBase64();

    const xml = buildMobileconfig({
      caDer,
      dnsUrl: userDohUrl,
      uuid: `DAG-LOCKETGOLD-U${user.id}`,
      displayName: `DAG LocketGold (@${user.locket_username})`,
      organization: 'DAG',
      description: `Hồ sơ DNS riêng cho tài khoản @${user.locket_username} (5gdag.site).`,
    });

    this.auditRepo.log({
      actorType: 'user',
      actorId: user.id,
      action: 'download_mobileconfig',
      target: user.locket_username,
      ipAddress,
      now: new Date().toISOString(),
    });

    return {
      ok: true,
      xml,
      filename: `DAG-LocketGold-${user.locket_username}.mobileconfig`,
    };
  }
}

module.exports = {
  LocketService,
  normalizeLocketUsername,
  LOCKET_USERNAME_RE,
};

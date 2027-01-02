'use strict';

const { loadConfig } = require('./config');
const { openDatabase } = require('./db');
const { UserRepository } = require('./repositories/userRepository');
const { SessionRepository } = require('./repositories/sessionRepository');
const { AuditRepository } = require('./repositories/auditRepository');
const { SettingsRepository } = require('./repositories/settingsRepository');
const { OrderRepository } = require('./repositories/orderRepository');
const { AuthService } = require('./services/authService');
const { LocketService } = require('./services/locketService');
const { PaymentService } = require('./services/paymentService');
const { AdminService } = require('./services/adminService');
const { buildPlanCatalog } = require('./services/plans');
const { AuthController } = require('./controllers/authController');
const { LocketController } = require('./controllers/locketController');
const { PaymentController } = require('./controllers/paymentController');
const { AdminController } = require('./controllers/adminController');
const { InternalController } = require('./controllers/internalController');
const { PageController } = require('./controllers/pageController');
const { applySecurityHeaders } = require('./middleware/securityHeaders');
const { RateLimiter, rateLimitMiddleware } = require('./middleware/rateLimit');
const { checkOrigin } = require('./middleware/originCheck');
const { sendJson } = require('./middleware/httpHelpers');

function createPortalApp(configOverrides = {}, deps = {}) {
  const config = loadConfig(configOverrides);
  const db = openDatabase(config.dbPath);

  const userRepo = new UserRepository(db);
  const sessionRepo = new SessionRepository(db);
  const auditRepo = new AuditRepository(db);
  const settingsRepo = new SettingsRepository(db);
  const orderRepo = new OrderRepository(db);

  const authService = new AuthService({ config, userRepo, sessionRepo, auditRepo, settingsRepo });
  const locketService = new LocketService({
    config,
    userRepo,
    orderRepo,
    settingsRepo,
    auditRepo,
    profileLookup: deps.profileLookup,
  });
  const paymentService = new PaymentService({
    config,
    userRepo,
    orderRepo,
    settingsRepo,
    auditRepo,
    locketService,
    sepayFetch: deps.sepayFetch,
  });
  const adminService = new AdminService({
    config,
    userRepo,
    sessionRepo,
    auditRepo,
    settingsRepo,
    orderRepo,
  });

  const authCtrl = new AuthController({ config, authService, settingsRepo, paymentService });
  const locketCtrl = new LocketController({ authService, locketService });
  const paymentCtrl = new PaymentController({ authService, paymentService });
  const adminCtrl = new AdminController({ config, authService, adminService, paymentService });
  const internalCtrl = new InternalController({ config, adminService });
  const pageCtrl = new PageController();

  const authLimiter = rateLimitMiddleware(new RateLimiter({ windowMs: 10 * 60 * 1000, max: 30 }), 'auth');
  const checkLimiter = rateLimitMiddleware(new RateLimiter({ windowMs: 10 * 60 * 1000, max: 60 }), 'check');
  const activateLimiter = rateLimitMiddleware(new RateLimiter({ windowMs: 10 * 60 * 1000, max: 20 }), 'activate');
  const adminLoginLimiter = rateLimitMiddleware(new RateLimiter({ windowMs: 15 * 60 * 1000, max: 15 }), 'admin');

  async function handler(req, res) {
    try {
      const url = new URL(req.url || '/', `http://${req.headers.host || 'localhost'}`);
      const pathname = url.pathname;
      const method = String(req.method || 'GET').toUpperCase();

      if (method === 'GET' && pathname === '/health') {
        applySecurityHeaders(res);
        return sendJson(res, 200, { ok: true, service: 'dag-portal' });
      }

      if (method === 'GET' && pageCtrl.renderPage(req, res, pathname)) {
        return;
      }
      if (method === 'GET' && pathname.startsWith('/assets/')) {
        if (pageCtrl.asset(req, res, pathname)) return;
      }

      // API endpoints
      applySecurityHeaders(res);

      // Internal & Webhook endpoints (authenticated by shared secret / API token, not browser origin)
      if (method === 'GET' && (pathname === '/api/v2/locket/approved' || pathname === '/api/internal/approved')) {
        return internalCtrl.approvedList(req, res);
      }
      if (method === 'POST' && pathname === '/api/webhooks/sepay') {
        return await paymentCtrl.sepayWebhook(req, res);
      }

      if (method === 'GET' && pathname === '/api/plans') {
        return sendJson(res, 200, { ok: true, plans: buildPlanCatalog(settingsRepo.getPlanPrices()) });
      }

      if (!checkOrigin(req, res, config)) return;

      // User Auth API
      if (method === 'POST' && pathname === '/api/auth/register') {
        if (!authLimiter(req, res)) return;
        return await authCtrl.register(req, res);
      }
      if (method === 'POST' && pathname === '/api/auth/login') {
        if (!authLimiter(req, res)) return;
        return await authCtrl.login(req, res);
      }
      if (method === 'POST' && pathname === '/api/auth/logout') {
        return authCtrl.logout(req, res);
      }
      if (method === 'GET' && pathname === '/api/auth/me') {
        return authCtrl.me(req, res);
      }

      // Locket Activation & Profile API
      if (method === 'GET' && pathname === '/api/locket/check') {
        if (!checkLimiter(req, res)) return;
        return await locketCtrl.checkUsername(req, res, url);
      }
      if (method === 'POST' && pathname === '/api/locket/save-username') {
        if (!activateLimiter(req, res)) return;
        return await locketCtrl.saveUsername(req, res);
      }
      if (method === 'POST' && pathname === '/api/locket/activate') {
        if (!activateLimiter(req, res)) return;
        return await locketCtrl.activate(req, res);
      }
      if (method === 'GET' && pathname === '/api/locket/mobileconfig') {
        return locketCtrl.downloadMobileconfig(req, res);
      }

      // VietQR Payment Orders API
      if (method === 'GET' && pathname === '/api/orders') {
        return paymentCtrl.listOrders(req, res);
      }
      if (method === 'POST' && pathname === '/api/orders') {
        if (!activateLimiter(req, res)) return;
        return await paymentCtrl.createOrder(req, res);
      }
      const orderActionMatch = /^\/api\/orders\/(DAG[A-Z0-9]{4,12})(\/cancel)?$/i.exec(pathname);
      if (orderActionMatch) {
        const orderCode = orderActionMatch[1].toUpperCase();
        const isCancel = Boolean(orderActionMatch[2]);
        if (method === 'GET' && !isCancel) {
          return paymentCtrl.getOrder(req, res, orderCode);
        }
        if (method === 'POST' && isCancel) {
          return paymentCtrl.cancelOrder(req, res, orderCode);
        }
      }

      // Admin API
      if (method === 'POST' && pathname === '/api/admin/login') {
        if (!adminLoginLimiter(req, res)) return;
        return await adminCtrl.login(req, res);
      }
      if (method === 'POST' && pathname === '/api/admin/logout') {
        return adminCtrl.logout(req, res);
      }
      if (method === 'GET' && pathname === '/api/admin/users') {
        return adminCtrl.dashboard(req, res, url);
      }
      if (method === 'POST' && pathname === '/api/admin/prices') {
        return await adminCtrl.updatePrices(req, res);
      }
      const adminOrderMatch = /^\/api\/admin\/orders\/(\d+)\/(confirm|reject)$/.exec(pathname);
      if (method === 'POST' && adminOrderMatch) {
        if (adminOrderMatch[2] === "reject") return adminCtrl.rejectOrder(req, res, Number(adminOrderMatch[1]));
        return adminCtrl.confirmOrder(req, res, Number.parseInt(adminOrderMatch[1], 10));
      }

      const adminActionMatch = /^\/api\/admin\/users\/(\d+)\/(approve|reject|ban|unban|clear)$/.exec(pathname);
      if (method === 'POST' && adminActionMatch) {
        const userId = Number.parseInt(adminActionMatch[1], 10);
        const action = adminActionMatch[2];
        if (action === 'approve') return await adminCtrl.approve(req, res, userId);
        if (action === 'reject') return await adminCtrl.reject(req, res, userId);
        if (action === 'ban') return adminCtrl.ban(req, res, userId);
        if (action === 'unban') return adminCtrl.unban(req, res, userId);
        if (action === 'clear') return adminCtrl.clearBinding(req, res, userId);
      }

      return sendJson(res, 404, { ok: false, error: 'Không tìm thấy endpoint.' });
    } catch (err) {
      if (!res.headersSent) {
        applySecurityHeaders(res);
        sendJson(res, 500, { ok: false, error: 'Lỗi hệ thống nội bộ.' });
      }
    }
  }

  return {
    config,
    db,
    paymentService,
    handler,
    close() {
      db.close();
    },
  };
}

module.exports = { createPortalApp };

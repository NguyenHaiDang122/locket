'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const { createPortalApp } = require('../portal/app');
const { createLocketProfileLookup, parseLocketProfileHtml } = require('../portal/services/locketProfileService');

function invoke(app, { method = 'GET', url = '/', headers = {}, body = null } = {}) {
  return new Promise((resolve, reject) => {
    const req = new EventEmitter();
    req.method = method;
    req.url = url;
    req.headers = {
      host: '5gdag.site',
      ...headers,
    };
    if (method !== 'GET' && method !== 'HEAD' && !req.headers.origin && !req.headers.referer) {
      req.headers.origin = 'https://5gdag.site';
    }
    req.socket = { remoteAddress: '203.0.113.10' };
    req.destroy = () => {};

    const chunks = [];
    const resHeaders = {};
    const res = {
      statusCode: 200,
      headersSent: false,
      setHeader(k, v) {
        resHeaders[k.toLowerCase()] = v;
      },
      getHeader(k) {
        return resHeaders[k.toLowerCase()];
      },
      writeHead(status, extra = {}) {
        this.statusCode = status;
        this.headersSent = true;
        for (const [k, v] of Object.entries(extra)) {
          resHeaders[k.toLowerCase()] = v;
        }
      },
      end(chunk) {
        if (chunk) chunks.push(Buffer.isBuffer(chunk) ? chunk : Buffer.from(String(chunk)));
        const buf = Buffer.concat(chunks);
        resolve({
          status: this.statusCode,
          headers: resHeaders,
          body: buf.toString('utf8'),
          json() {
            return JSON.parse(this.body);
          },
        });
      },
    };

    Promise.resolve(app.handler(req, res)).catch(reject);

    process.nextTick(() => {
      if (body !== null && body !== undefined) {
        const payload = typeof body === 'string' ? body : JSON.stringify(body);
        if (!req.headers['content-type']) req.headers['content-type'] = 'application/json';
        req.emit('data', Buffer.from(payload));
      }
      req.emit('end');
    });
  });
}

function cookieHeaderFrom(res, name) {
  const raw = res.headers['set-cookie'];
  const list = Array.isArray(raw) ? raw : raw ? [raw] : [];
  for (const item of list) {
    if (item.startsWith(`${name}=`)) {
      return item.split(';')[0];
    }
  }
  return '';
}

function makeTestApp() {
  const mockProfileLookup = createLocketProfileLookup({
    fetchImpl: async (url) => {
      if (String(url).endsWith('/not_exist_user')) {
        return { status: 404, text: async () => 'Not Found' };
      }
      return {
        status: 200,
        text: async () => '<div class="profile-pic-inner"><h2 class="profile-pic-initials">NĐ</h2></div><h2 class="title">Add me on Locket</h2>',
      };
    },
  });
  return createPortalApp({
    dbPath: ':memory:',
    siteOrigin: 'https://5gdag.site',
    dohBaseUrl: 'https://doh.5gdag.site',
    caCertPath: path.join(__dirname, '..', 'ca', 'root-ca.crt'),
    sessionSecret: 'test-session-secret-0123456789abcdef',
    dohTokenSecret: 'test-doh-secret-0123456789abcdef',
    wardSecret: 'test-ward-secret-0123456789abcdef',
    adminPassword: 'super-strong-admin-pw',
    sepayApiToken: 'test-sepay-token-0123456789',
    cookieSecure: true,
    usernameChangeCooldownMs: 0,
  }, { profileLookup: mockProfileLookup });
}

test('Portal MVC: register (username & email), CSRF check, activation, admin approve, mobileconfig, change username, ban', async () => {
  const app = makeTestApp();
  try {
    // 0. Landing page & assets load cleanly
    const homeRes = await invoke(app, { method: 'GET', url: '/' });
    assert.equal(homeRes.status, 200);
    assert.match(homeRes.body, /class="site-header"/);
    assert.match(homeRes.body, /class="hero-banner\b/);
    assert.match(homeRes.body, /class="plans-grid"/);
    assert.doesNotMatch(homeRes.body, /href="\/admin"/);
    assert.match(homeRes.body, /Miễn phí 7 ngày/);
    assert.match(homeRes.body, /Gói 3 Tháng/);
    assert.match(homeRes.body, /Gói Vĩnh viễn/);

    for (const pagePath of ['/login', '/kich-hoat', '/thanh-toan', '/lich-su-don', '/ho-so']) {
      const pageRes = await invoke(app, { method: 'GET', url: pagePath });
      assert.equal(pageRes.status, 200, `Expected 200 for ${pagePath}`);
      assert.doesNotMatch(pageRes.body, /href="\/admin"/);
    }

    for (const adminPath of ['/admin', '/admin/tai-khoan', '/admin/don-hang', '/admin/bang-gia']) {
      const adminRes = await invoke(app, { method: 'GET', url: adminPath });
      assert.equal(adminRes.status, 200, `Expected 200 for ${adminPath}`);
      assert.match(adminRes.body, /class="admin-sections"/);
    }

    for (const jsAsset of ['/assets/common.js', '/assets/home.js', '/assets/login.js', '/assets/activate.js', '/assets/payment.js', '/assets/orders.js', '/assets/profile.js']) {
      const assetRes = await invoke(app, { method: 'GET', url: jsAsset });
      assert.equal(assetRes.status, 200, `Expected 200 for ${jsAsset}`);
    }

    const bannerImg = await invoke(app, { method: 'GET', url: '/assets/welcome_banner_wide.jpg' });
    assert.equal(bannerImg.status, 200);
    assert.equal(bannerImg.headers['content-type'], 'image/jpeg');

    // 1. CSRF cross-origin blocked
    const csrfRes = await invoke(app, {
      method: 'POST',
      url: '/api/auth/register',
      headers: { origin: 'https://evil.example', 'content-type': 'application/json' },
      body: { account: 'user1', password: 'password123' },
    });
    assert.equal(csrfRes.status, 403);

    // 2. Register with username + password
    const reg1 = await invoke(app, {
      method: 'POST',
      url: '/api/auth/register',
      headers: { 'content-type': 'application/json' },
      body: { account: 'HaiDang1', password: 'password123' },
    });
    assert.equal(reg1.status, 201);
    assert.equal(reg1.json().user.username, 'haidang1');
    const cookie1 = cookieHeaderFrom(reg1, 'dag_session');
    assert.ok(cookie1.startsWith('dag_session='));

    // 3. Register with email + password
    const reg2 = await invoke(app, {
      method: 'POST',
      url: '/api/auth/register',
      headers: { 'content-type': 'application/json' },
      body: { account: 'TestUser@Example.COM', password: 'password123' },
    });
    assert.equal(reg2.status, 201);
    assert.equal(reg2.json().user.email, 'testuser@example.com');
    const cookie2 = cookieHeaderFrom(reg2, 'dag_session');

    // 4. Locket username lookup & rejection for non-existent user, then valid submit -> pending
    const parsedAvatar = parseLocketProfileHtml(
      '<img class="profile-pic-img" src="https://firebasestorage.googleapis.com/v0/b/locket/o/a.jpg?alt=media" /><h2 class="title">Hai Dang</h2>',
      'dag1202',
    );
    assert.equal(parsedAvatar.avatarUrl, 'https://firebasestorage.googleapis.com/v0/b/locket/o/a.jpg?alt=media');
    assert.equal(parsedAvatar.displayName, 'Hai Dang');

    const chkMissing = await invoke(app, {
      method: 'GET',
      url: '/api/locket/check?username=not_exist_user',
      headers: { cookie: cookie1 },
    });
    assert.equal(chkMissing.status, 200);
    assert.equal(chkMissing.json().exists, false);

    const chkOk = await invoke(app, {
      method: 'GET',
      url: '/api/locket/check?username=@DagUser01',
      headers: { cookie: cookie1 },
    });
    assert.equal(chkOk.status, 200);
    assert.equal(chkOk.json().exists, true);
    assert.equal(chkOk.json().profile.initials, 'NĐ');

    const actMissing = await invoke(app, {
      method: 'POST',
      url: '/api/locket/save-username',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: 'not_exist_user' },
    });
    assert.equal(actMissing.status, 404);

    // Save username only -> does NOT trigger pending/approved
    const save1 = await invoke(app, {
      method: 'POST',
      url: '/api/locket/save-username',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: '@DagUser01' },
    });
    assert.equal(save1.status, 200);
    assert.equal(save1.json().user.locketUsername, 'daguser01');
    assert.equal(save1.json().user.locketStatus, 'none');

    // Cannot download mobileconfig before activating
    const dlBeforeAct = await invoke(app, {
      method: 'GET',
      url: '/api/locket/mobileconfig',
      headers: { cookie: cookie1 },
    });
    assert.equal(dlBeforeAct.status, 403);

    // 5. User 1 activates free 7-day trial -> immediate approval (1 time only)
    const trialRes = await invoke(app, {
      method: 'POST',
      url: '/api/locket/activate',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: '@DagUser01', plan: 'trial_7d' },
    });
    assert.equal(trialRes.status, 200);
    assert.equal(trialRes.json().user.locketStatus, 'approved');
    assert.equal(trialRes.json().user.plan, 'trial_7d');
    assert.equal(trialRes.json().user.trialUsed, true);
    assert.equal(trialRes.json().order.plan, 'trial_7d');
    assert.equal(trialRes.json().order.amount, 0);
    assert.equal(trialRes.json().order.status, 'paid');
    const trialDiffDays = (Date.parse(trialRes.json().user.expiresAt) - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(trialDiffDays > 6.8 && trialDiffDays < 7.2, `expected ~7 days, got ${trialDiffDays}`);

    // Free trial order also appears in user's order history
    const histAfterTrial = await invoke(app, {
      method: 'GET',
      url: '/api/orders',
      headers: { cookie: cookie1 },
    });
    assert.equal(histAfterTrial.status, 200);
    assert.equal(histAfterTrial.json().orders.length, 1);
    assert.equal(histAfterTrial.json().orders[0].plan, 'trial_7d');
    assert.equal(histAfterTrial.json().orders[0].status, 'paid');

    // Calling activate with trial_7d a second time on same active user is rejected (409)
    const trialAgain = await invoke(app, {
      method: 'POST',
      url: '/api/locket/activate',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: '@DagUser01', plan: 'trial_7d' },
    });
    assert.equal(trialAgain.status, 409);
    assert.equal(trialAgain.json().error, 'Người dùng này đã nhận gói dùng thử. Vui lòng chọn gói khác để tiếp tục.');

    // 6. User 2 cannot claim the same Locket username
    const actDup = await invoke(app, {
      method: 'POST',
      url: '/api/locket/save-username',
      headers: { cookie: cookie2, 'content-type': 'application/json' },
      body: { locketUsername: 'daguser01' },
    });
    assert.equal(actDup.status, 409);

    // 7. Admin login, customize plan prices & verify /api/plans reflects update
    const admLogin = await invoke(app, {
      method: 'POST',
      url: '/api/admin/login',
      headers: { 'content-type': 'application/json' },
      body: { password: 'super-strong-admin-pw' },
    });
    assert.equal(admLogin.status, 200);
    const admCookie = cookieHeaderFrom(admLogin, 'dag_admin_session');

    const updatePrices = await invoke(app, {
      method: 'POST',
      url: '/api/admin/prices',
      headers: { cookie: admCookie, 'content-type': 'application/json' },
      body: { months_3: 39000, lifetime: 129000 },
    });
    assert.equal(updatePrices.status, 200);
    assert.equal(updatePrices.json().prices.months_3, 39000);
    assert.equal(updatePrices.json().prices.lifetime, 129000);

    const publicPlans = await invoke(app, { method: 'GET', url: '/api/plans' });
    assert.equal(publicPlans.status, 200);
    assert.equal(publicPlans.json().plans.find((p) => p.id === 'months_3').priceVnd, 39000);

    // 8. User 1 downloads per-account mobileconfig with HMAC DoH token (since 7d trial is approved)
    const dlOk = await invoke(app, {
      method: 'GET',
      url: '/api/locket/mobileconfig',
      headers: { cookie: cookie1 },
    });
    assert.equal(dlOk.status, 200);
    assert.equal(dlOk.headers['content-type'], 'application/x-apple-aspen-config');
    assert.match(dlOk.body, /https:\/\/doh\.5gdag\.site\/[A-Za-z0-9_-]+\.[0-9a-f]{32}\/fly\/dns-query/);

    // 9. Internal approved list for Go proxy
    const noSecret = await invoke(app, { method: 'GET', url: '/api/v2/locket/approved' });
    assert.equal(noSecret.status, 401);

    const approvedRes = await invoke(app, {
      method: 'GET',
      url: '/api/v2/locket/approved',
      headers: { 'x-b1s-proxy-secret': 'test-ward-secret-0123456789abcdef' },
    });
    assert.equal(approvedRes.status, 200);
    assert.deepEqual(approvedRes.json().data.usernames, ['daguser01']);
    assert.ok(approvedRes.json().data.denied_user_ids.includes(`u${reg2.json().user.id}`));

    // 10. User 1 changes Locket username (save-username) -> resets to none, cannot reuse free trial
    const chg = await invoke(app, {
      method: 'POST',
      url: '/api/locket/save-username',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: 'daguser02' },
    });
    assert.equal(chg.status, 200);
    assert.equal(chg.json().user.locketUsername, 'daguser02');
    assert.equal(chg.json().user.locketStatus, 'none');

    const retryTrial = await invoke(app, {
      method: 'POST',
      url: '/api/locket/activate',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: 'daguser02', plan: 'trial_7d' },
    });
    assert.equal(retryTrial.status, 409);

    // User 2 cannot get free trial on daguser01 either (1 Locket username -> 1 free trial forever)
    const user2TrialSameLocket = await invoke(app, {
      method: 'POST',
      url: '/api/locket/activate',
      headers: { cookie: cookie2, 'content-type': 'application/json' },
      body: { locketUsername: 'daguser01', plan: 'trial_7d' },
    });
    assert.equal(user2TrialSameLocket.status, 409);

    const approvedAfterChange = await invoke(app, {
      method: 'GET',
      url: '/api/v2/locket/approved',
      headers: { 'x-b1s-proxy-secret': 'test-ward-secret-0123456789abcdef' },
    });
    assert.deepEqual(approvedAfterChange.json().data.usernames, []);

    // 11. Paid plan requires VietQR order -> create 10-min ACB VietQR order & SePay webhook fulfill
    const actPaidDirect = await invoke(app, {
      method: 'POST',
      url: '/api/locket/activate',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: 'alice_dag_v2', plan: 'months_3' },
    });
    assert.equal(actPaidDirect.status, 402);

    const createOrderRes = await invoke(app, {
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: 'alice_dag_v2', plan: 'months_3' },
    });
    assert.equal(createOrderRes.status, 201);
    const order = createOrderRes.json().order;
    assert.match(order.orderCode, /^DAG[A-Z0-9]{6}$/);
    assert.equal(order.bankCode, 'ACB');
    assert.equal(order.accountNo, '19599691');
    assert.equal(order.accountName, 'NGUYEN HAI DANG');
    assert.equal(order.amount, 39000);
    assert.match(order.qrUrl, /^https:\/\/img\.vietqr\.io\/image\/ACB-19599691-compact2\.png\?/);
    const ttlMinutes = (Date.parse(order.expiresAt) - Date.now()) / (60 * 1000);
    assert.ok(ttlMinutes > 9.5 && ttlMinutes <= 10.1, `expected ~10 minutes TTL, got ${ttlMinutes}`);

    // Cannot create another order while an active pending order exists -> must cancel old order first
    const dupOrderRes = await invoke(app, {
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: 'alice_dag_v2', plan: 'lifetime' },
    });
    assert.equal(dupOrderRes.status, 409);
    assert.equal(dupOrderRes.json().code, 'pending_order_exists');
    assert.equal(dupOrderRes.json().order.orderCode, order.orderCode);

    // Order history lists the pending order, then after cancel user can create a new order
    const histPending = await invoke(app, {
      method: 'GET',
      url: '/api/orders',
      headers: { cookie: cookie1 },
    });
    assert.equal(histPending.status, 200);
    assert.equal(histPending.json().orders.length, 2);
    assert.equal(histPending.json().orders[0].orderCode, order.orderCode);
    assert.equal(histPending.json().orders[1].plan, 'trial_7d');

    const cancelOld = await invoke(app, {
      method: 'POST',
      url: `/api/orders/${order.orderCode}/cancel`,
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: {},
    });
    assert.equal(cancelOld.status, 200);
    assert.equal(cancelOld.json().order.status, 'cancelled');

    const newOrderRes = await invoke(app, {
      method: 'POST',
      url: '/api/orders',
      headers: { cookie: cookie1, 'content-type': 'application/json' },
      body: { locketUsername: 'alice_dag_v2', plan: 'months_3' },
    });
    assert.equal(newOrderRes.status, 201);
    const activeOrder = newOrderRes.json().order;

    // SePay webhook rejects wrong token
    const badSepay = await invoke(app, {
      method: 'POST',
      url: '/api/webhooks/sepay',
      headers: { Authorization: 'Apikey wrong-token', 'content-type': 'application/json' },
      body: { id: 1001, transferType: 'in', transferAmount: 39000, content: activeOrder.orderCode },
    });
    assert.equal(badSepay.status, 401);

    // SePay webhook approves payment & activates 90 days
    const okSepay = await invoke(app, {
      method: 'POST',
      url: '/api/webhooks/sepay',
      headers: { Authorization: 'Apikey test-sepay-token-0123456789', 'content-type': 'application/json' },
      body: { id: 1002, transferType: 'in', transferAmount: 39000, content: `CK ${activeOrder.orderCode}` },
    });
    assert.equal(okSepay.status, 200);
    assert.equal(okSepay.json().order.status, 'paid');

    const pollPaid = await invoke(app, {
      method: 'GET',
      url: `/api/orders/${activeOrder.orderCode}`,
      headers: { cookie: cookie1 },
    });
    assert.equal(pollPaid.status, 200);
    assert.equal(pollPaid.json().order.status, 'paid');
    assert.equal(pollPaid.json().user.locketStatus, 'approved');
    assert.equal(pollPaid.json().user.plan, 'months_3');
    const diffDays = (Date.parse(pollPaid.json().user.expiresAt) - Date.now()) / (24 * 60 * 60 * 1000);
    assert.ok(diffDays > 88 && diffDays < 92, `expected ~90 days, got ${diffDays}`);

    // Simulate expiration -> 403 on mobileconfig, removed from approved, added to denied_user_ids, counted in expired stats
    app.db.prepare('UPDATE users SET expires_at = ? WHERE id = ?').run('2020-01-01T00:00:00.000Z', reg1.json().user.id);

    const mcExpired = await invoke(app, {
      method: 'GET',
      url: '/api/locket/mobileconfig',
      headers: { cookie: cookie1 },
    });
    assert.equal(mcExpired.status, 403);

    const approvedWhileExpired = await invoke(app, {
      method: 'GET',
      url: '/api/v2/locket/approved',
      headers: { 'x-b1s-proxy-secret': 'test-ward-secret-0123456789abcdef' },
    });
    assert.deepEqual(approvedWhileExpired.json().data.usernames, []);
    assert.ok(approvedWhileExpired.json().data.denied_user_ids.includes(`u${reg1.json().user.id}`));

    const expiredStats = await invoke(app, {
      method: 'GET',
      url: '/api/admin/users?filter=expired',
      headers: { cookie: admCookie },
    });
    assert.equal(expiredStats.status, 200);
    assert.equal(expiredStats.json().stats.expired, 1);
    assert.equal(expiredStats.json().users.length, 1);

    // 12. Upgrade/approve as lifetime (expiresAt = null), then ban user 1 -> session invalidated & denied in DoH
    const approveLifetime = await invoke(app, {
      method: 'POST',
      url: `/api/admin/users/${reg1.json().user.id}/approve`,
      headers: { cookie: admCookie, 'content-type': 'application/json' },
      body: { plan: 'lifetime' },
    });
    assert.equal(approveLifetime.status, 200);
    assert.equal(approveLifetime.json().user.plan, 'lifetime');
    assert.equal(approveLifetime.json().user.expiresAt, null);
    assert.equal(approveLifetime.json().user.isExpired, false);

    const banRes = await invoke(app, {
      method: 'POST',
      url: `/api/admin/users/${reg1.json().user.id}/ban`,
      headers: { cookie: admCookie, 'content-type': 'application/json' },
      body: {},
    });
    assert.equal(banRes.status, 200);
    assert.equal(banRes.json().user.status, 'banned');

    const meAfterBan = await invoke(app, {
      method: 'GET',
      url: '/api/auth/me',
      headers: { cookie: cookie1 },
    });
    assert.equal(meAfterBan.status, 401);

    const approvedAfterBan = await invoke(app, {
      method: 'GET',
      url: '/api/v2/locket/approved',
      headers: { 'x-b1s-proxy-secret': 'test-ward-secret-0123456789abcdef' },
    });
    assert.deepEqual(approvedAfterBan.json().data.usernames, []);
    assert.ok(approvedAfterBan.json().data.denied_user_ids.includes(`u${reg1.json().user.id}`));
  } finally {
    app.close();
  }
});

test('Portal SePay API Access: auto-approves pending order when polling GET /api/orders/:code', async () => {
  let mockTransactions = [];
  const app = createPortalApp(
    {
      dbPath: ':memory:',
      siteOrigin: 'https://5gdag.site',
      dohBaseUrl: 'https://doh.5gdag.site',
      caCertPath: path.join(__dirname, '..', 'ca', 'root-ca.crt'),
      sessionSecret: 'test-session-secret-0123456789abcdef',
      dohTokenSecret: 'test-doh-secret-0123456789abcdef',
      wardSecret: 'test-ward-secret-0123456789abcdef',
      adminPassword: 'super-strong-admin-pw',
      cookieSecure: false,
      sepayApiToken: 'test-sepay-api-access-token',
    },
    {
      profileLookup: createLocketProfileLookup({
        fetchImpl: async () => ({
          status: 200,
          text: async () => '<div class="profile-pic-inner"><h2 class="profile-pic-initials">SP</h2></div><h2 class="title">Add me on Locket</h2>',
        }),
      }),
      sepayFetch: async (url, init) => {
        assert.equal(init.headers.Authorization, 'Bearer test-sepay-api-access-token');
        return {
          ok: true,
          status: 200,
          async json() {
            return { status: 200, transactions: mockTransactions };
          },
        };
      },
    },
  );

  try {
    const reg = await invoke(app, {
      method: 'POST',
      url: '/api/auth/register',
      headers: { 'content-type': 'application/json' },
      body: { account: 'sepayuser', password: 'Password123' },
    });
    assert.equal(reg.status, 201);
    const cookie = cookieHeaderFrom(reg, 'dag_session');

    const orderRes = await invoke(app, {
      method: 'POST',
      url: '/api/orders',
      headers: { cookie, 'content-type': 'application/json' },
      body: { locketUsername: 'sepaylocket', plan: 'lifetime' },
    });
    assert.equal(orderRes.status, 201, JSON.stringify(orderRes.json()));
    const orderCode = orderRes.json().order.orderCode;

    // Before bank transfer appears in SePay API Access -> still pending
    const beforePay = await invoke(app, {
      method: 'GET',
      url: `/api/orders/${orderCode}`,
      headers: { cookie },
    });
    assert.equal(beforePay.status, 200);
    assert.equal(beforePay.json().order.status, 'pending');

    // Simulate incoming transaction appearing in SePay User API v1 format
    mockTransactions = [
      {
        id: '987654',
        account_number: '19599691',
        amount_in: '99000.00',
        amount_out: '0.00',
        transaction_content: `MBVCB.12345.${orderCode}.CT`,
      },
    ];

    const afterPay = await invoke(app, {
      method: 'GET',
      url: `/api/orders/${orderCode}?sync=1`,
      headers: { cookie },
    });
    assert.equal(afterPay.status, 200);
    assert.equal(afterPay.json().order.status, 'paid');
    assert.equal(afterPay.json().order.sepayTxId, '987654');
    assert.equal(afterPay.json().user.locketStatus, 'approved');
    assert.equal(afterPay.json().user.plan, 'lifetime');
  } finally {
    app.close();
  }
});

test('Portal Admin Password: stored hashed in DB settings without env ADMIN_PASSWORD', async () => {
  const { hashPassword } = require('../portal/services/securityService');
  const app = createPortalApp({
    dbPath: ':memory:',
    siteOrigin: 'https://5gdag.site',
    dohBaseUrl: 'https://doh.5gdag.site',
    caCertPath: path.join(__dirname, '..', 'ca', 'root-ca.crt'),
    sessionSecret: 'test-session-secret-0123456789abcdef',
    dohTokenSecret: 'test-doh-secret-0123456789abcdef',
    wardSecret: 'test-ward-secret-0123456789abcdef',
    cookieSecure: false,
  });

  try {
    const noPw = await invoke(app, {
      method: 'POST',
      url: '/api/admin/login',
      headers: { 'content-type': 'application/json' },
      body: { password: 'DbAdminPassword123' },
    });
    assert.equal(noPw.status, 503);

    app.db
      .prepare('INSERT INTO settings (key, value, updated_at) VALUES (?, ?, ?)')
      .run('admin_password_hash', hashPassword('DbAdminPassword123'), new Date().toISOString());

    const badPw = await invoke(app, {
      method: 'POST',
      url: '/api/admin/login',
      headers: { 'content-type': 'application/json' },
      body: { password: 'WrongPassword' },
    });
    assert.equal(badPw.status, 401);

    const okPw = await invoke(app, {
      method: 'POST',
      url: '/api/admin/login',
      headers: { 'content-type': 'application/json' },
      body: { password: 'DbAdminPassword123' },
    });
    assert.equal(okPw.status, 200);
    assert.ok(cookieHeaderFrom(okPw, 'dag_admin_session').startsWith('dag_admin_session='));
  } finally {
    app.close();
  }
});

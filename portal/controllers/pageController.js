'use strict';

const fs = require('fs');
const path = require('path');
const { sendHtml } = require('../middleware/httpHelpers');
const { applySecurityHeaders } = require('../middleware/securityHeaders');

const VIEWS_DIR = path.join(__dirname, '..', 'views');
const ROOT_ASSETS_DIR = path.join(__dirname, '..', '..', 'assets');

const ADMIN_PAGES = {
  '/admin': { title: 'Tổng quan', file: 'admin-overview.html' },
  '/admin/tai-khoan': { title: 'Tài khoản', file: 'admin-accounts.html' },
  '/admin/don-hang': { title: 'Đơn thanh toán', file: 'admin-orders.html' },
  '/admin/bang-gia': { title: 'Bảng giá', file: 'admin-prices.html' },
};

const PAGE_ROUTES = {
  '/': 'index.html',
  '/login': 'login.html',
  '/kich-hoat': 'activate.html',
  '/thanh-toan': 'payment.html',
  '/lich-su-don': 'orders.html',
  '/ho-so': 'profile.html',
  ...Object.fromEntries(Object.keys(ADMIN_PAGES).map(url => [url, 'admin.html'])),
};

const STATIC_ASSETS = {
  '/assets/portal.css': { dir: VIEWS_DIR, file: 'portal.css', type: 'text/css; charset=utf-8' },
  '/assets/common.js': { dir: VIEWS_DIR, file: 'common.js', type: 'application/javascript; charset=utf-8' },
  '/assets/home.js': { dir: VIEWS_DIR, file: 'home.js', type: 'application/javascript; charset=utf-8' },
  '/assets/login.js': { dir: VIEWS_DIR, file: 'login.js', type: 'application/javascript; charset=utf-8' },
  '/assets/activate.js': { dir: VIEWS_DIR, file: 'activate.js', type: 'application/javascript; charset=utf-8' },
  '/assets/payment.js': { dir: VIEWS_DIR, file: 'payment.js', type: 'application/javascript; charset=utf-8' },
  '/assets/orders.js': { dir: VIEWS_DIR, file: 'orders.js', type: 'application/javascript; charset=utf-8' },
  '/assets/profile.js': { dir: VIEWS_DIR, file: 'profile.js', type: 'application/javascript; charset=utf-8' },
  '/assets/admin.js': { dir: VIEWS_DIR, file: 'admin.js', type: 'application/javascript; charset=utf-8' },
  '/assets/icon-locketgold.svg': { dir: ROOT_ASSETS_DIR, file: 'icon-locketgold.svg', type: 'image/svg+xml' },
  '/assets/locket_gold.jpg': { dir: ROOT_ASSETS_DIR, file: 'locket_gold.jpg', type: 'image/jpeg' },
  '/assets/welcome_banner_wide.jpg': { dir: ROOT_ASSETS_DIR, file: 'welcome_banner_wide.jpg', type: 'image/jpeg' },
};

class PageController {
  constructor() {
    this.cache = new Map();
  }

  #readFile(dir, filename) {
    const key = `${dir}:${filename}`;
    if (process.env.NODE_ENV !== 'development' && this.cache.has(key)) {
      return this.cache.get(key);
    }
    const content = fs.readFileSync(path.join(dir, filename));
    if (process.env.NODE_ENV !== 'development') {
      this.cache.set(key, content);
    }
    return content;
  }

  renderPage(req, res, pathname) {
    const viewFile = PAGE_ROUTES[pathname];
    if (!viewFile) return false;
    applySecurityHeaders(res, { isHtml: true });
    let html = this.#readFile(VIEWS_DIR, viewFile).toString('utf8');
    const page = ADMIN_PAGES[pathname];
    if (page) {
      const navigation = Object.entries(ADMIN_PAGES).map(([url, item]) => {
        const current = url === pathname ? ' aria-current="page"' : '';
        return `<a href="${url}"${current}>${item.title}</a>`;
      }).join('');
      html = html.replaceAll('{{title}}', page.title)
        .replace('{{navigation}}', navigation)
        .replace('{{content}}', () => this.#readFile(VIEWS_DIR, page.file).toString('utf8'));
    }
    sendHtml(res, 200, html);
    return true;
  }

  asset(req, res, pathname) {
    const spec = STATIC_ASSETS[pathname];
    if (!spec) return false;
    const fullPath = path.join(spec.dir, spec.file);
    if (!fs.existsSync(fullPath)) return false;
    applySecurityHeaders(res, { isHtml: false });
    res.setHeader('Cache-Control', 'public, max-age=300');
    res.writeHead(200, { 'Content-Type': spec.type });
    res.end(this.#readFile(spec.dir, spec.file));
    return true;
  }
}

module.exports = { PageController, PAGE_ROUTES };

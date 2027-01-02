'use strict';

window.DagPortal = (function () {
  const $ = (id) => document.getElementById(id);

  const PLAN_CATALOG = {
    trial_7d: { id: 'trial_7d', label: 'Dùng thử 7 ngày', priceVnd: 0, priceFormatted: '0₫' },
    months_3: { id: 'months_3', label: 'Gói 3 Tháng (90 ngày)', priceVnd: 29000, priceFormatted: '29.000₫' },
    lifetime: { id: 'lifetime', label: 'Gói Vĩnh viễn', priceVnd: 99000, priceFormatted: '99.000₫' },
  };

  const STATUS_LABELS = {
    none: 'Chưa kích hoạt',
    pending: 'Chờ duyệt',
    approved: 'Đang hoạt động',
    expired: 'Đã hết hạn',
    rejected: 'Bị từ chối',
  };

  const ORDER_STATUS_META = {
    pending: { cls: 'pending', label: 'Chờ thanh toán' },
    paid: { cls: 'approved', label: 'Đã thanh toán' },
    expired: { cls: 'expired', label: 'Hết hạn' },
    cancelled: { cls: 'none', label: 'Đã hủy' },
  };

  function showAlert(el, type, text) {
    if (!el) return;
    if (!text) {
      el.className = 'alert hidden';
      el.textContent = '';
      return;
    }
    el.className = `alert ${type}`;
    el.textContent = text;
  }

  async function api(path, options = {}) {
    const res = await fetch(path, {
      credentials: 'same-origin',
      headers: { 'Content-Type': 'application/json', ...(options.headers || {}) },
      ...options,
    });
    const data = await res.json().catch(() => ({ ok: false, error: 'Lỗi phản hồi máy chủ.' }));
    return { status: res.status, data };
  }

  function formatExpiry(user) {
    if (!user || user.locketStatus !== 'approved') {
      return user && user.locketStatus === 'pending' ? 'Đang chờ duyệt' : 'Chưa kích hoạt';
    }
    if (!user.expiresAt) return 'Vĩnh viễn';
    const ms = Date.parse(user.expiresAt) - Date.now();
    const dateStr = new Date(user.expiresAt).toLocaleDateString('vi-VN');
    if (ms <= 0) return `Đã hết hạn (${dateStr})`;
    const daysLeft = Math.ceil(ms / (24 * 60 * 60 * 1000));
    return `Còn ${daysLeft} ngày (đến ${dateStr})`;
  }

  function formatDateTimeShort(iso) {
    if (!iso) return '—';
    const d = new Date(iso);
    if (Number.isNaN(d.getTime())) return iso;
    return d.toLocaleString('vi-VN', {
      hour: '2-digit',
      minute: '2-digit',
      day: '2-digit',
      month: '2-digit',
      year: 'numeric',
    });
  }

  function mergePlans(plans) {
    if (!Array.isArray(plans)) return;
    for (const p of plans) {
      if (p && p.id) PLAN_CATALOG[p.id] = p;
    }
  }

  function applyPricesToDom() {
    document.querySelectorAll('[data-price-plan]').forEach((el) => {
      const p = PLAN_CATALOG[el.dataset.pricePlan];
      if (p) el.textContent = p.priceFormatted;
    });
    document.querySelectorAll('[data-opt-price]').forEach((el) => {
      const p = PLAN_CATALOG[el.dataset.optPrice];
      if (!p) return;
      if (p.id === 'trial_7d') el.textContent = `${p.priceFormatted} · 7 ngày`;
      else if (p.id === 'months_3') el.textContent = `${p.priceFormatted} · 90 ngày`;
      else if (p.id === 'lifetime') el.textContent = `${p.priceFormatted} · Vĩnh viễn`;
    });
  }

  function renderNavbar(user) {
    const userMenuWrap = $('userMenuWrap');
    const navUser = $('navUser');
    const navUserAvatar = $('navUserAvatar');
    const userDropName = $('userDropName');
    const userDropSub = $('userDropSub');
    const navOrders = $('navOrders');
    const btnNavLogin = $('btnNavLogin');

    if (!user) {
      if (userMenuWrap) userMenuWrap.classList.add('hidden');
      if (navOrders) navOrders.classList.add('hidden');
      if (btnNavLogin) btnNavLogin.classList.remove('hidden');
      return;
    }

    if (userMenuWrap) userMenuWrap.classList.remove('hidden');
    if (navUser) navUser.textContent = user.username;
    if (navUserAvatar) navUserAvatar.textContent = String(user.username || 'U').slice(0, 2).toUpperCase();
    if (userDropName) userDropName.textContent = user.username;
    if (userDropSub) {
      const locketText = user.locketUsername ? `@${user.locketUsername}` : 'Chưa gắn Locket';
      const st = user.isExpired ? 'Hết hạn' : (STATUS_LABELS[user.locketStatus] || 'Chưa kích hoạt');
      userDropSub.textContent = `${locketText} · ${st}`;
    }
    if (navOrders) navOrders.classList.remove('hidden');
    if (btnNavLogin) btnNavLogin.classList.add('hidden');
  }

  function bindNavbarEvents() {
    const btnLogout = $('btnLogout');
    if (btnLogout && !btnLogout.dataset.bound) {
      btnLogout.dataset.bound = '1';
      btnLogout.addEventListener('click', async () => {
        await api('/api/auth/logout', { method: 'POST', body: '{}' });
        window.location.href = '/';
      });
    }

    const userMenuBtn = $('userMenuBtn');
    const userDropdown = $('userDropdown');
    if (userMenuBtn && userDropdown && !userMenuBtn.dataset.bound) {
      userMenuBtn.dataset.bound = '1';
      userMenuBtn.addEventListener('click', (e) => {
        e.stopPropagation();
        const isOpen = !userDropdown.classList.contains('hidden');
        userDropdown.classList.toggle('hidden', isOpen);
        userMenuBtn.setAttribute('aria-expanded', String(!isOpen));
      });
      document.addEventListener('click', (e) => {
        if (!userDropdown.classList.contains('hidden') && !e.target.closest('#userMenuWrap')) {
          userDropdown.classList.add('hidden');
          userMenuBtn.setAttribute('aria-expanded', 'false');
        }
      });
      document.addEventListener('keydown', (e) => {
        if (e.key === 'Escape' && !userDropdown.classList.contains('hidden')) {
          userDropdown.classList.add('hidden');
          userMenuBtn.setAttribute('aria-expanded', 'false');
        }
      });
    }
  }

  function ensureZaloSupportButton() {
    if (!document.body || document.querySelector('.zalo-fab')) return;
    const link = document.createElement('a');
    link.className = 'zalo-fab';
    link.href = 'https://zalo.me/0866984097';
    link.target = '_blank';
    link.rel = 'noopener noreferrer';
    link.setAttribute('aria-label', 'Liên hệ hỗ trợ qua Zalo');

    const badge = document.createElement('span');
    badge.className = 'zalo-fab-badge';
    badge.textContent = 'ZL';

    const label = document.createElement('span');
    label.className = 'zalo-fab-label';
    label.textContent = 'Hỗ trợ Zalo';

    link.append(badge, label);
    document.body.appendChild(link);
  }

  async function initSession({ requireAuth = false, fetchPlans = true } = {}) {
    bindNavbarEvents();
    ensureZaloSupportButton();
    const tasks = [api('/api/auth/me', { method: 'GET' })];
    if (fetchPlans) tasks.push(api('/api/plans', { method: 'GET' }));
    const [meRes, plansRes] = await Promise.all(tasks);

    if (plansRes && plansRes.data && plansRes.data.ok && plansRes.data.plans) {
      mergePlans(plansRes.data.plans);
    }
    if (meRes.data && meRes.data.ok && meRes.data.plans) {
      mergePlans(meRes.data.plans);
    }
    applyPricesToDom();

    const user = meRes.data && meRes.data.ok ? meRes.data.user : null;
    const pendingOrder = meRes.data && meRes.data.ok ? meRes.data.pendingOrder || null : null;

    if (requireAuth && !user) {
      const target = window.location.pathname + window.location.search;
      window.location.replace(`/login?next=${encodeURIComponent(target)}`);
      return { redirected: true, user: null, pendingOrder: null };
    }

    renderNavbar(user);
    return { redirected: false, user, pendingOrder };
  }

  if (document.readyState === 'loading') {
    document.addEventListener('DOMContentLoaded', ensureZaloSupportButton, { once: true });
  } else {
    ensureZaloSupportButton();
  }

  return {
    $,
    PLAN_CATALOG,
    STATUS_LABELS,
    ORDER_STATUS_META,
    showAlert,
    api,
    formatExpiry,
    formatDateTimeShort,
    applyPricesToDom,
    renderNavbar,
    initSession,
  };
})();

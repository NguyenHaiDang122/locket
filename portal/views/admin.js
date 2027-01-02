'use strict';

(function () {
  const $ = (id) => document.getElementById(id);

  const loginCard = $('adminLoginCard');
  const dash = $('adminDash');
  const loginForm = $('adminLoginForm');
  const loginMsg = $('adminLoginMsg');
  const actionMsg = $('adminActionMsg');
  const btnLogout = $('btnAdminLogout');
  const searchBox = $('searchBox');
  const btnRefresh = $('btnRefresh');
  const usersBody = $('usersBody');
  const ordersBody = $('ordersBody');
  const priceForm = $('priceForm');
  const priceTrial7d = $('priceTrial7d');
  const priceMonths3 = $('priceMonths3');
  const priceLifetime = $('priceLifetime');
  const previewTrial7d = $('previewTrial7d');
  const previewMonths3 = $('previewMonths3');
  const previewLifetime = $('previewLifetime');
  const priceMsg = $('priceMsg');
  const orderMsg = $('orderMsg');

  function formatVndPreview(val, fallback) {
    const n = Number(val);
    const amount = Number.isFinite(n) && n >= 0 ? n : fallback;
    return `${amount.toLocaleString('vi-VN')}đ`;
  }

  function updatePricePreviews() {
    if (previewTrial7d && priceTrial7d) {
      previewTrial7d.textContent = formatVndPreview(priceTrial7d.value, 0);
    }
    if (previewMonths3 && priceMonths3) {
      previewMonths3.textContent = formatVndPreview(priceMonths3.value, 29000);
    }
    if (previewLifetime && priceLifetime) {
      previewLifetime.textContent = formatVndPreview(priceLifetime.value, 99000);
    }
  }

  let currentFilter = 'all';

  const PLAN_OPTIONS = [
    { id: 'trial_7d', label: '7 ngày' },
    { id: 'months_3', label: '3 tháng' },
    { id: 'lifetime', label: 'Vĩnh viễn' },
  ];

  function showAlert(el, type, text) {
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

  function makeBtn(label, cls, onClick) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `btn sm ${cls}`;
    btn.textContent = label;
    btn.addEventListener('click', onClick);
    return btn;
  }

  function formatExpiryShort(u) {
    if (!u.locketUsername || u.locketStatus === 'none') return 'Chưa có gói';
    if (u.locketStatus === 'pending') return `${u.planLabel || '—'} (Chờ duyệt)`;
    if (u.locketStatus === 'rejected') return 'Từ chối';
    if (!u.expiresAt) return `${u.planLabel || 'Vĩnh viễn'}`;
    const d = new Date(u.expiresAt).toLocaleDateString('vi-VN');
    return `${u.planLabel || u.plan} (${u.isExpired ? 'Hết hạn ' : 'đến '}${d})`;
  }

  async function doAction(userId, action, body = {}) {
    showAlert(actionMsg, '', '');
    const { data } = await api(`/api/admin/users/${userId}/${action}`, {
      method: 'POST',
      body: JSON.stringify(body),
    });
    if (!data.ok) {
      showAlert(actionMsg, 'error', data.error);
      return;
    }
    showAlert(actionMsg, 'success', `Đã cập nhật user #${userId}.`);
    await loadDashboard();
  }

  function renderUsers(users) {
    usersBody.textContent = '';
    if (!users.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.textContent = 'Không có tài khoản nào.';
      tr.appendChild(td);
      usersBody.appendChild(tr);
      return;
    }

    for (const u of users) {
      const tr = document.createElement('tr');

      const tdId = document.createElement('td');
      tdId.className = 'mono';
      tdId.textContent = `#${u.id}`;
      tr.appendChild(tdId);

      const tdAcc = document.createElement('td');
      tdAcc.textContent = u.email && u.email !== u.username ? `${u.username} (${u.email})` : u.username;
      tr.appendChild(tdAcc);

      const tdLocket = document.createElement('td');
      tdLocket.className = 'mono';
      tdLocket.textContent = u.locketUsername ? `@${u.locketUsername}` : '—';
      tr.appendChild(tdLocket);

      const tdPlan = document.createElement('td');
      tdPlan.textContent = formatExpiryShort(u);
      tr.appendChild(tdPlan);

      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      if (u.status === 'banned') {
        badge.className = 'badge banned';
        badge.textContent = 'Bị khóa';
      } else if (u.isExpired) {
        badge.className = 'badge expired';
        badge.textContent = 'Hết hạn';
      } else {
        badge.className = `badge ${u.locketStatus}`;
        badge.textContent = ({ none: 'Chưa kích hoạt', pending: 'Chờ duyệt', approved: 'Đã duyệt', rejected: 'Từ chối' })[u.locketStatus] || u.locketStatus;
      }
      tdStatus.appendChild(badge);
      tr.appendChild(tdStatus);

      const tdAct = document.createElement('td');
      const wrap = document.createElement('div');
      wrap.className = 'actions';
      if (u.locketUsername) {
        const sel = document.createElement('select');
        sel.setAttribute('aria-label', 'Gói thời hạn');
        for (const opt of PLAN_OPTIONS) {
          const o = document.createElement('option');
          o.value = opt.id;
          o.textContent = opt.label;
          if (opt.id === u.plan) o.selected = true;
          sel.appendChild(o);
        }
        const label = document.createElement('label');
        label.className = 'account-plan';
        label.append('Thời hạn gói', sel);
        wrap.appendChild(label);
        wrap.appendChild(makeBtn('Cập nhật thời hạn gói', 'primary', () => doAction(u.id, 'approve', { plan: sel.value })));
      }
      if (u.status === 'active') {
        wrap.appendChild(makeBtn('Khóa tài khoản', 'account-lock', () => doAction(u.id, 'ban')));
      } else {
        wrap.appendChild(makeBtn('Mở khóa tài khoản', 'account-unlock', () => doAction(u.id, 'unban')));
      }
      const trigger = document.createElement('button');
      trigger.type = 'button';
      trigger.className = 'btn ghost sm';
      trigger.textContent = 'Thao tác';
      trigger.setAttribute('aria-haspopup', 'dialog');
      trigger.setAttribute('aria-label', 'Thao tác với ' + u.username);
      trigger.addEventListener('click', () => {
        $('accountDialogUser').textContent = u.username;
        $('accountDialogActions').replaceChildren(wrap);
        $('accountDialog').showModal();
      });
      tdAct.appendChild(trigger);
      tr.appendChild(tdAct);

      usersBody.appendChild(tr);
    }
  }

  const ORDER_LABELS = {
    pending: 'Chờ CK',
    paid: 'Đã thanh toán',
    expired: 'Hết hạn',
    cancelled: 'Đã hủy',
  };

  function renderOrders(orders) {
    if (!ordersBody) return;
    ordersBody.textContent = '';
    if (!orders.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 7;
      td.textContent = 'Chưa có đơn thanh toán nào.';
      tr.appendChild(td);
      ordersBody.appendChild(tr);
      return;
    }

    for (const o of orders) {
      const tr = document.createElement('tr');

      const tdCode = document.createElement('td');
      tdCode.className = 'mono';
      tdCode.textContent = o.orderCode;
      tr.appendChild(tdCode);

      const tdWeb = document.createElement('td');
      tdWeb.textContent = o.webUsername || `#${o.userId}`;
      tr.appendChild(tdWeb);

      const tdLocket = document.createElement('td');
      tdLocket.className = 'mono';
      tdLocket.textContent = `@${o.locketUsername}`;
      tr.appendChild(tdLocket);

      const tdPlan = document.createElement('td');
      tdPlan.textContent = `${o.planLabel} · ${o.amountFormatted}`;
      tr.appendChild(tdPlan);

      const tdSt = document.createElement('td');
      const badge = document.createElement('span');
      const badgeCls = o.status === 'paid' ? 'approved' : o.status === 'pending' ? 'pending' : o.status === 'expired' ? 'expired' : 'none';
      badge.className = `badge ${badgeCls}`;
      badge.textContent = ORDER_LABELS[o.status] || o.status;
      tdSt.appendChild(badge);
      tr.appendChild(tdSt);

      const tdMeta = document.createElement('td');
      tdMeta.className = 'mono';
      tdMeta.textContent = o.status === 'paid'
        ? `${o.paidAt || ''} (${o.sepayTxId || 'tx'})`
        : (o.expiresAt || '');
      tdMeta.title = tdMeta.textContent;
      const timestamp = o.status === 'paid' ? o.paidAt : o.expiresAt;
      if (timestamp && Number.isFinite(Date.parse(timestamp))) {
        tdMeta.textContent = new Date(timestamp).toLocaleString('vi-VN', { dateStyle: 'short', timeStyle: 'short' });
        if (o.status === 'paid' && o.sepayTxId) tdMeta.append(' · ' + o.sepayTxId);
      }
      tr.appendChild(tdMeta);

      const tdAct = document.createElement('td');
      if (o.status === 'pending' || o.status === 'expired') {
        const actions = document.createElement('div');
        actions.className = 'actions';
        actions.append(
          makeBtn('Xác nhận', 'primary', () => confirmOrder(o.id, o.orderCode)),
          makeBtn('Từ chối', 'ghost', () => rejectOrder(o.id, o.orderCode))
        );
        tdAct.appendChild(actions);
      } else {
        tdAct.textContent = '—';
      }
      tr.appendChild(tdAct);

      ordersBody.appendChild(tr);
    }
  }

  async function rejectOrder(orderId, orderCode) {
    if (!window.confirm(`Từ chối đơn ${orderCode}? Đơn sẽ chuyển sang trạng thái Đã hủy.`)) return;
    const { data } = await api(`/api/admin/orders/${orderId}/reject`, { method: 'POST', body: '{}' });
    await loadDashboard();
    showAlert(orderMsg, data.ok ? 'success' : 'error', data.ok ? `Đã từ chối đơn ${orderCode}.` : data.error);
  }

  async function confirmOrder(orderId, orderCode) {
    showAlert(orderMsg, '', '');
    const { data } = await api(`/api/admin/orders/${orderId}/confirm`, { method: 'POST', body: '{}' });
    if (!data.ok) {
      showAlert(orderMsg, 'error', data.error);
      return;
    }
    showAlert(orderMsg, 'success', `Đã xác nhận thanh toán đơn ${orderCode} và kích hoạt Gold.`);
    await loadDashboard();
  }

  let dailyReport = [];
  function drawReport() {
    const rows = dailyReport.slice(-Number($('reportRange').value));
    if (!rows.length) return;
    const svgNS = 'http://www.w3.org/2000/svg';
    function element(tag, attrs, label) {
      const el = document.createElementNS(svgNS, tag);
      for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, value);
      if (label !== undefined) el.textContent = label;
      return el;
    }
    for (const key of ['revenue', 'users']) {
      const format = value => value.toLocaleString('vi-VN') + (key === 'revenue' ? ' ₫' : '');
      const sum = rows.reduce((total, row) => total + row[key], 0);
      $(key + 'Sum').textContent = format(sum);
      const max = Math.max(1, ...rows.map(row => row[key]));
      const svg = element('svg', {viewBox:'0 0 400 155', role:'img',
        'aria-label': (key === 'revenue' ? 'Doanh thu' : 'Đăng ký mới') + ' trong ' + rows.length + ' ngày: ' + format(sum)});
      const points = rows.map((row, i) => [55 + i * 332 / (rows.length - 1), 122 - 98 * row[key] / max]);
      for (const value of [0, max]) {
        const y = 122 - 98 * value / max;
        svg.append(element('line',{x1:55,x2:387,y1:y,y2:y,stroke:'#ddd'}), element('text',{x:50,y:y+4,'text-anchor':'end'},new Intl.NumberFormat('vi-VN',{notation:'compact'}).format(value)));
      }
      svg.append(element('polyline',{points:points.map(p=>p.join(',')).join(' '),fill:'none',stroke:'currentColor','stroke-width':2.5}));
      points.forEach(([cx,cy], i) => {
        const dot = element('circle',{cx,cy,r:rows.length === 7 ? 3 : 2,fill:'currentColor'});
        const date = rows[i].day.split('-').reverse().join('/');
        dot.append(element('title',{},date + ': ' + format(rows[i][key])));
        svg.append(dot);
        if (i === 0 || i === rows.length - 1 || i === Math.floor(rows.length / 2))
          svg.append(element('text',{x:cx,y:148,'text-anchor':i === rows.length-1 ? 'end' : 'middle'},date.slice(0,5)));
      });
      $(key + 'Chart').replaceChildren(svg);
    }
  }
  $('reportRange')?.addEventListener('change', drawReport);

  let orderPage = 1;
  let requestId = 0;
  $('orderPrev')?.addEventListener('click', () => { orderPage--; loadDashboard(); });
  $('orderNext')?.addEventListener('click', () => { orderPage++; loadDashboard(); });

  async function loadDashboard() {
    const q = new URLSearchParams({ filter: currentFilter, search: searchBox?.value.trim() || '' });
    const currentRequest = ++requestId;
    if ($('reportRange')) q.set('report', 'daily');
    if (ordersBody) q.set('orderPage', orderPage);
    const { status, data } = await api(`/api/admin/users?${q.toString()}`, { method: 'GET' });
    if (currentRequest !== requestId) return;
    if (status === 401 || !data.ok) {
      loginCard.classList.remove('hidden');
      dash.classList.add('hidden');
      btnLogout.classList.add('hidden');
      return;
    }

    loginCard.classList.add('hidden');
    dash.classList.remove('hidden');
    btnLogout.classList.remove('hidden');

    if (data.daily) { dailyReport = data.daily; drawReport(); }
    if ($('stTotal')) $('stTotal').textContent = String((data.stats && data.stats.total) || 0);
    if ($('stPending')) $('stPending').textContent = String((data.stats && data.stats.pending) || 0);
    if ($('stApproved')) $('stApproved').textContent = String((data.stats && data.stats.approved) || 0);
    if ($('stExpired')) $('stExpired').textContent = String((data.stats && data.stats.expired) || 0);
    if ($('stBanned')) $('stBanned').textContent = String((data.stats && data.stats.banned) || 0);

    if (data.prices) {
      if (priceTrial7d) priceTrial7d.value = String(data.prices.trial_7d ?? 0);
      if (priceMonths3) priceMonths3.value = String(data.prices.months_3 || 29000);
      if (priceLifetime) priceLifetime.value = String(data.prices.lifetime || 99000);
      updatePricePreviews();
    }

    if (usersBody) renderUsers(data.users || []);
    renderOrders(data.orders || []);
    if (ordersBody && data.orderPagination) {
      const { page, pages, total } = data.orderPagination;
      orderPage = page;
      $('orderPageInfo').textContent = `${total} đơn · Trang ${page}/${pages}`;
      $('orderPrev').disabled = page <= 1;
      $('orderNext').disabled = page >= pages;
    }
    document.querySelectorAll('#adminDash table').forEach(table => {
      const labels = Array.from(table.tHead.rows[0].cells, cell => cell.textContent);
      for (const row of table.tBodies[0].rows) {
        Array.from(row.cells).forEach((cell, index) => {
          if (cell.colSpan === 1) cell.dataset.label = labels[index];
        });
      }
    });
  }

  $('accountDialogActions')?.addEventListener('click', event => {
    if (event.target.closest('button')) $('accountDialog').close();
  }, true);

  if (priceTrial7d) priceTrial7d.addEventListener('input', updatePricePreviews);
  if (priceMonths3) priceMonths3.addEventListener('input', updatePricePreviews);
  if (priceLifetime) priceLifetime.addEventListener('input', updatePricePreviews);

  if (priceForm) {
    priceForm.addEventListener('submit', async (e) => {
      e.preventDefault();
      showAlert(priceMsg, '', '');
      const { data } = await api('/api/admin/prices', {
        method: 'POST',
        body: JSON.stringify({
          trial_7d: priceTrial7d ? priceTrial7d.value : 0,
          months_3: priceMonths3.value,
          lifetime: priceLifetime.value,
        }),
      });
      if (!data.ok) return showAlert(priceMsg, 'error', data.error);
      showAlert(priceMsg, 'success', 'Đã lưu bảng giá mới. Trang chủ & VietQR đã cập nhật theo giá này.');
      await loadDashboard();
    });
  }

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(loginMsg, '', '');
    const { data } = await api('/api/admin/login', {
      method: 'POST',
      body: JSON.stringify({ password: $('adminPassword').value }),
    });
    if (!data.ok) return showAlert(loginMsg, 'error', data.error);
    $('adminPassword').value = '';
    await loadDashboard();
  });

  btnLogout.addEventListener('click', async () => {
    await api('/api/admin/logout', { method: 'POST', body: '{}' });
    await loadDashboard();
  });

  document.querySelectorAll('#filterTabs .tab').forEach((btn) => {
    btn.addEventListener('click', () => {
      document.querySelectorAll('#filterTabs .tab').forEach((b) => b.classList.remove('active'));
      btn.classList.add('active');
      currentFilter = btn.dataset.filter || 'all';
      loadDashboard();
    });
  });

  btnRefresh?.addEventListener('click', loadDashboard);
  searchBox?.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') loadDashboard();
  });

  loadDashboard();
})();




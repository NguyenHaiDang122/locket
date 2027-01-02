'use strict';

(async function () {
  const { $, ORDER_STATUS_META, showAlert, api, formatDateTimeShort, initSession } = window.DagPortal;

  const session = await initSession({ requireAuth: true, fetchPlans: false });
  if (session.redirected || !session.user) return;

  const currentUser = session.user;
  const historyMsg = $('historyMsg');
  const userOrdersBody = $('userOrdersBody');
  const btnRefreshHistory = $('btnRefreshHistory');

  function renderOrders(orders) {
    userOrdersBody.textContent = '';
    if (!orders.length) {
      const tr = document.createElement('tr');
      const td = document.createElement('td');
      td.colSpan = 6;
      td.textContent = 'Bạn chưa có đơn nào.';
      tr.appendChild(td);
      userOrdersBody.appendChild(tr);
      return;
    }

    for (const o of orders) {
      const tr = document.createElement('tr');

      const tdCode = document.createElement('td');
      tdCode.className = 'mono';
      tdCode.textContent = o.orderCode;
      tr.appendChild(tdCode);

      const tdUser = document.createElement('td');
      tdUser.className = 'mono';
      tdUser.textContent = `@${o.locketUsername}`;
      tr.appendChild(tdUser);

      const tdPlan = document.createElement('td');
      tdPlan.textContent = `${o.planLabel} · ${o.amountFormatted}`;
      tr.appendChild(tdPlan);

      const tdStatus = document.createElement('td');
      const badge = document.createElement('span');
      const meta = ORDER_STATUS_META[o.status] || { cls: 'none', label: o.status };
      badge.className = `badge ${meta.cls}`;
      badge.textContent = meta.label;
      tdStatus.appendChild(badge);
      tr.appendChild(tdStatus);

      const tdTime = document.createElement('td');
      tdTime.className = 'mono';
      tdTime.textContent = o.status === 'paid'
        ? `Thanh toán ${formatDateTimeShort(o.paidAt)}`
        : o.status === 'pending'
          ? `Hết hạn ${formatDateTimeShort(o.expiresAt)}`
          : formatDateTimeShort(o.createdAt);
      tr.appendChild(tdTime);

      const tdAct = document.createElement('td');
      const actWrap = document.createElement('div');
      actWrap.className = 'actions';
      if (o.status === 'pending') {
        const payLink = document.createElement('a');
        payLink.className = 'btn sm primary';
        payLink.href = `/thanh-toan?code=${encodeURIComponent(o.orderCode)}`;
        payLink.textContent = 'Thanh toán';
        actWrap.appendChild(payLink);

        const cancelBtn = document.createElement('button');
        cancelBtn.type = 'button';
        cancelBtn.className = 'btn sm ghost';
        cancelBtn.textContent = 'Hủy đơn';
        cancelBtn.addEventListener('click', async () => {
          await api(`/api/orders/${encodeURIComponent(o.orderCode)}/cancel`, {
            method: 'POST',
            body: '{}',
          });
          await loadOrders();
        });
        actWrap.appendChild(cancelBtn);
      } else if (o.status === 'paid') {
        const isCurrentActive =
          currentUser.locketStatus === 'approved' &&
          !currentUser.isExpired &&
          currentUser.locketUsername === o.locketUsername;
        if (isCurrentActive) {
          const detailLink = document.createElement('a');
          detailLink.className = 'btn sm ghost';
          detailLink.href = `/ho-so?order=${encodeURIComponent(o.orderCode)}`;
          detailLink.textContent = 'Xem chi tiết';
          actWrap.appendChild(detailLink);
        } else {
          const doneNote = document.createElement('span');
          doneNote.style.fontSize = '12px';
          doneNote.style.color = 'var(--muted)';
          doneNote.textContent = 'Đã kích hoạt';
          actWrap.appendChild(doneNote);
        }
      } else {
        const doneNote = document.createElement('span');
        doneNote.style.fontSize = '12px';
        doneNote.style.color = 'var(--muted)';
        doneNote.textContent = '—';
        actWrap.appendChild(doneNote);
      }
      tdAct.appendChild(actWrap);
      tr.appendChild(tdAct);

      userOrdersBody.appendChild(tr);
    }
  }

  async function loadOrders() {
    showAlert(historyMsg, '', '');
    const { data } = await api('/api/orders', { method: 'GET' });
    if (!data.ok) {
      return showAlert(historyMsg, 'error', data.error || 'Không tải được lịch sử đơn hàng.');
    }
    renderOrders(data.orders || []);
  }

  if (btnRefreshHistory) {
    btnRefreshHistory.addEventListener('click', loadOrders);
  }

  await loadOrders();
})();

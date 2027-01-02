'use strict';

(async function () {
  const { $, showAlert, api, initSession } = window.DagPortal;

  const session = await initSession({ requireAuth: true, fetchPlans: false });
  if (session.redirected || !session.user) return;

  const payTimerBadge = $('payTimerBadge');
  const payTimerText = $('payTimerText');
  const payMsg = $('payMsg');
  const payEmptyBox = $('payEmptyBox');
  const payGrid = $('payGrid');
  const payQrImg = $('payQrImg');
  const payAmountHero = $('payAmountHero');
  const payWaitPill = $('payWaitPill');
  const payPlanName = $('payPlanName');
  const payLocketUser = $('payLocketUser');
  const payBankName = $('payBankName');
  const payAccountNo = $('payAccountNo');
  const payAccountName = $('payAccountName');
  const payAmountVal = $('payAmountVal');
  const payAmountRaw = $('payAmountRaw');
  const payOrderCode = $('payOrderCode');
  const btnCheckOrder = $('btnCheckOrder');
  const btnRecreateOrder = $('btnRecreateOrder');
  const btnCancelOrder = $('btnCancelOrder');

  let currentOrder = null;
  let countdownTimer = null;
  let pollTimer = null;
  let serverClockOffsetMs = 0;

  function stopTimers() {
    clearInterval(countdownTimer);
    clearInterval(pollTimer);
    countdownTimer = null;
    pollTimer = null;
  }

  function updateCountdownUi() {
    if (!currentOrder) return;
    if (currentOrder.status === 'paid') {
      payTimerBadge.className = 'pay-timer';
      payTimerText.textContent = 'Đã thanh toán thành công';
      return;
    }
    const nowSynced = Date.now() + serverClockOffsetMs;
    const remainSec = Math.max(0, Math.floor((Date.parse(currentOrder.expiresAt) - nowSynced) / 1000));
    const mm = String(Math.floor(remainSec / 60)).padStart(2, '0');
    const ss = String(remainSec % 60).padStart(2, '0');
    if (remainSec <= 0 || currentOrder.status === 'expired') {
      currentOrder.status = 'expired';
      payTimerBadge.className = 'pay-timer expired';
      payTimerText.textContent = 'Đơn thanh toán đã hết hạn (00:00)';
      payWaitPill.classList.add('hidden');
      btnCheckOrder.classList.add('hidden');
      btnRecreateOrder.classList.remove('hidden');
      showAlert(payMsg, 'error', 'Đơn thanh toán đã hết thời hạn 10 phút. Vui lòng tạo đơn mới trước khi chuyển khoản.');
      stopTimers();
    } else {
      payTimerBadge.className = 'pay-timer';
      payTimerText.textContent = `Đơn hết hạn sau ${mm}:${ss}`;
    }
  }

  function renderOrder(order) {
    currentOrder = order;
    if (!order) {
      payGrid.classList.add('hidden');
      payEmptyBox.classList.remove('hidden');
      payTimerBadge.className = 'pay-timer expired';
      payTimerText.textContent = 'Không có đơn chờ';
      return;
    }

    if (order.status === 'paid') {
      window.location.replace(`/ho-so?paid=${encodeURIComponent(order.orderCode)}`);
      return;
    }
    if (order.status === 'cancelled') {
      payGrid.classList.add('hidden');
      payEmptyBox.classList.remove('hidden');
      payTimerBadge.className = 'pay-timer expired';
      payTimerText.textContent = 'Đơn đã hủy';
      return;
    }

    payEmptyBox.classList.add('hidden');
    payGrid.classList.remove('hidden');

    if (order.serverNow) {
      const srvMs = Date.parse(order.serverNow);
      if (Number.isFinite(srvMs)) serverClockOffsetMs = srvMs - Date.now();
    }

    payQrImg.src = order.qrUrl;
    payAmountHero.textContent = order.amountFormatted;
    payPlanName.textContent = order.planLabel;
    payLocketUser.textContent = `@${order.locketUsername}`;
    payBankName.textContent = `${order.bankCode} (Ngân hàng Á Châu)`;
    payAccountNo.textContent = order.accountNo;
    payAccountName.textContent = order.accountName;
    payAmountVal.textContent = order.amountFormatted;
    payAmountRaw.textContent = String(order.amount);
    payOrderCode.textContent = order.orderCode;

    if (order.status === 'pending') {
      payWaitPill.classList.remove('hidden');
      btnCheckOrder.classList.remove('hidden');
      btnRecreateOrder.classList.add('hidden');
      btnCancelOrder.classList.remove('hidden');
      stopTimers();
      countdownTimer = setInterval(updateCountdownUi, 1000);
      pollTimer = setInterval(() => pollStatus({ manual: false }), 4000);
    } else {
      payWaitPill.classList.add('hidden');
      btnCheckOrder.classList.add('hidden');
      btnRecreateOrder.classList.remove('hidden');
    }

    updateCountdownUi();
  }

  async function pollStatus({ manual = false } = {}) {
    if (!currentOrder) return;
    const suffix = manual ? '?sync=1' : '';
    const { data } = await api(`/api/orders/${encodeURIComponent(currentOrder.orderCode)}${suffix}`, { method: 'GET' });
    if (!data.ok || !data.order) return;

    currentOrder = data.order;
    if (data.order.status === 'paid') {
      stopTimers();
      window.location.href = `/ho-so?paid=${encodeURIComponent(data.order.orderCode)}`;
      return;
    }
    if (data.order.status === 'expired') {
      updateCountdownUi();
      return;
    }
    if (data.order.status === 'cancelled') {
      stopTimers();
      renderOrder(data.order);
      return;
    }
    if (manual) {
      showAlert(
        payMsg,
        'info',
        `Chưa ghi nhận giao dịch cho mã ${data.order.orderCode}. Nếu vừa chuyển khoản, hệ thống SePay sẽ tự đối soát trong vài giây.`,
      );
    }
  }

  const codeParam = new URLSearchParams(window.location.search).get('code');
  if (codeParam) {
    const res = await api(`/api/orders/${encodeURIComponent(codeParam)}`, { method: 'GET' });
    renderOrder(res.data && res.data.ok ? res.data.order : null);
  } else {
    renderOrder(session.pendingOrder || null);
  }

  btnCheckOrder.addEventListener('click', () => pollStatus({ manual: true }));

  btnRecreateOrder.addEventListener('click', async () => {
    if (!currentOrder) return;
    showAlert(payMsg, '', '');
    const { data } = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({
        locketUsername: currentOrder.locketUsername,
        plan: currentOrder.plan,
      }),
    });
    if (!data.ok) return showAlert(payMsg, 'error', data.error);
    window.location.href = `/thanh-toan?code=${encodeURIComponent(data.order.orderCode)}`;
  });

  btnCancelOrder.addEventListener('click', async () => {
    if (!currentOrder) return;
    await api(`/api/orders/${encodeURIComponent(currentOrder.orderCode)}/cancel`, {
      method: 'POST',
      body: '{}',
    });
    window.location.href = '/kich-hoat';
  });

  document.querySelectorAll('.js-copy').forEach((btn) => {
    btn.addEventListener('click', async () => {
      const target = document.getElementById(btn.dataset.copyTarget);
      if (!target) return;
      const val = target.textContent.trim();
      try {
        await navigator.clipboard.writeText(val);
        const orig = btn.textContent;
        btn.textContent = 'Đã chép';
        setTimeout(() => { btn.textContent = orig; }, 1400);
      } catch (_) {}
    });
  });
})();

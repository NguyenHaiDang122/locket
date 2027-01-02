'use strict';

(async function () {
  const { $, PLAN_CATALOG, STATUS_LABELS, showAlert, api, formatExpiry, initSession } = window.DagPortal;

  const session = await initSession({ requireAuth: true });
  if (session.redirected || !session.user) return;

  let currentUser = session.user;
  let currentOrder = session.pendingOrder;
  let lookupTimer = null;
  let lookupSeq = 0;

  const dashMsg = $('dashMsg');
  const infoAccount = $('infoAccount');
  const infoLocket = $('infoLocket');
  const infoBadge = $('infoBadge');
  const infoPlan = $('infoPlan');
  const infoExpiry = $('infoExpiry');
  const adminNoteBox = $('adminNoteBox');
  const dashProfileShortcut = $('dashProfileShortcut');
  const activateForm = $('activateForm');
  const locketPlanSelect = $('locketPlan');
  const planPicker = $('planPicker');
  const progStep1 = $('progStep1');
  const progStep2 = $('progStep2');
  const progStep3 = $('progStep3');
  const locketInput = $('locketUsername');
  const btnSaveLocket = $('btnSaveLocket');
  const locketPreview = $('locketPreview');
  const pendingOrderBanner = $('pendingOrderBanner');
  const pendingOrderCode = $('pendingOrderCode');
  const pendingOrderText = $('pendingOrderText');
  const btnResumeOrder = $('btnResumeOrder');
  const btnQuickCancelOrder = $('btnQuickCancelOrder');
  const btnActivate = $('btnActivate');

  function updateActivateButtonLabel() {
    if (!btnActivate) return;
    const planId = locketPlanSelect.value || 'trial_7d';
    const p = PLAN_CATALOG[planId];
    if (planPicker) {
      const trialOpt = planPicker.querySelector('.plan-opt[data-plan="trial_7d"] .plan-opt-tag');
      if (trialOpt) {
        trialOpt.textContent = currentUser && currentUser.trialUsed ? 'Đã nhận' : 'Dùng thử';
      }
    }
    if (planId === 'trial_7d') {
      if (currentUser && currentUser.trialUsed) {
        btnActivate.textContent = 'Đã dùng hết lượt thử 7 ngày';
        return;
      }
      if (p && !p.isFree && p.priceVnd > 0) {
        btnActivate.textContent = `Kích hoạt · Thanh toán VietQR (${p.priceFormatted})`;
      } else {
        btnActivate.textContent = 'Kích hoạt dùng thử 7 ngày (0₫)';
      }
      return;
    }
    const priceLabel = p ? p.priceFormatted : '';
    btnActivate.textContent = priceLabel
      ? `Kích hoạt · Thanh toán VietQR (${priceLabel})`
      : 'Kích hoạt · Thanh toán VietQR';
  }

  function setSelectedPlan(planId) {
    const valid = PLAN_CATALOG[planId] ? planId : 'trial_7d';
    locketPlanSelect.value = valid;
    if (planPicker) {
      planPicker.querySelectorAll('.plan-opt').forEach((opt) => {
        opt.classList.toggle('active', opt.dataset.plan === valid);
      });
    }
    updateActivateButtonLabel();
  }

  function updateProgress(effectiveStatus, hasPendingOrder) {
    if (!progStep1 || !progStep2 || !progStep3) return;
    progStep1.className = 'prog-step current';
    progStep2.className = 'prog-step';
    progStep3.className = 'prog-step';
    if (effectiveStatus === 'approved') {
      progStep1.className = 'prog-step done';
      progStep2.className = 'prog-step done';
      progStep3.className = 'prog-step current';
    } else if (hasPendingOrder || effectiveStatus === 'pending' || (currentUser && currentUser.locketUsername)) {
      progStep1.className = 'prog-step done';
      progStep2.className = 'prog-step current';
    }
  }

  function syncPendingOrderCard() {
    if (!pendingOrderBanner || !pendingOrderText) return;
    if (currentOrder && currentOrder.status === 'pending') {
      pendingOrderBanner.classList.remove('hidden');
      if (pendingOrderCode) {
        pendingOrderCode.textContent = `Đơn ${currentOrder.orderCode} · Chờ thanh toán`;
      }
      pendingOrderText.textContent = `${currentOrder.planLabel} · ${currentOrder.amountFormatted} · @${currentOrder.locketUsername}`;
      if (btnResumeOrder) {
        btnResumeOrder.href = `/thanh-toan?code=${encodeURIComponent(currentOrder.orderCode)}`;
      }
    } else {
      pendingOrderBanner.classList.add('hidden');
    }
    const effectiveStatus = currentUser.isExpired ? 'expired' : (currentUser.locketStatus || 'none');
    updateProgress(effectiveStatus, Boolean(currentOrder && currentOrder.status === 'pending'));
  }

  function renderLocketPreview(state, payload = {}) {
    if (!locketPreview) return;
    if (!state) {
      locketPreview.className = 'locket-preview hidden';
      locketPreview.textContent = '';
      return;
    }

    locketPreview.innerHTML = '';
    const avatar = document.createElement('div');
    avatar.className = 'lp-avatar';
    const meta = document.createElement('div');
    meta.className = 'lp-meta';
    const title = document.createElement('div');
    title.className = 'lp-title';
    const sub = document.createElement('div');
    sub.className = 'lp-sub';

    if (state === 'loading') {
      locketPreview.className = 'locket-preview loading';
      avatar.className = 'lp-avatar is-loading';
      const spinner = document.createElement('span');
      spinner.className = 'lp-spinner';
      spinner.setAttribute('aria-hidden', 'true');
      avatar.appendChild(spinner);
      title.textContent = `Đang kiểm tra @${payload.username || ''}...`;
      sub.textContent = 'Đang tìm tài khoản và ảnh đại diện trên Locket.';
    } else if (state === 'found') {
      const profile = payload.profile || {};
      locketPreview.className = payload.takenByOther ? 'locket-preview warn' : 'locket-preview found';
      if (profile.avatarUrl) {
        const img = document.createElement('img');
        img.src = profile.avatarUrl;
        img.alt = profile.username || '';
        avatar.appendChild(img);
      } else {
        avatar.textContent = profile.initials || (payload.username || '?').slice(0, 2).toUpperCase();
      }
      title.textContent = profile.displayName
        ? `${profile.displayName} (@${payload.username})`
        : `@${payload.username}`;
      if (payload.takenByOther) {
        sub.textContent = payload.error || 'Tài khoản Locket tồn tại nhưng đã được đăng ký bởi user khác.';
      } else if (payload.verified) {
        sub.textContent = 'Tài khoản hợp lệ · Đang tồn tại trên Locket.';
      } else {
        sub.textContent = payload.warning || 'Chưa xác minh trực tuyến được, bạn vẫn có thể tiếp tục.';
      }
    } else {
      locketPreview.className = 'locket-preview not-found';
      avatar.className = 'lp-avatar is-error';
      avatar.textContent = '!';
      title.textContent = payload.username ? `Không tìm thấy @${payload.username}` : 'Username chưa hợp lệ';
      sub.textContent = payload.error || 'Hãy mở app Locket kiểm tra lại đúng username của bạn.';
    }

    meta.appendChild(title);
    meta.appendChild(sub);
    locketPreview.appendChild(avatar);
    locketPreview.appendChild(meta);
  }

  async function verifyLocketInput() {
    const clean = String(locketInput.value || '').trim().replace(/^@+/, '').toLowerCase();
    if (!clean) {
      lookupSeq += 1;
      renderLocketPreview('');
      return;
    }
    if (!/^[a-z0-9._]{2,30}$/.test(clean)) {
      lookupSeq += 1;
      renderLocketPreview('not-found', {
        username: clean,
        error: 'Username Locket gồm 2–30 ký tự (chữ thường, số, dấu chấm hoặc gạch dưới).',
      });
      return;
    }

    const seq = ++lookupSeq;
    renderLocketPreview('loading', { username: clean });
    const { status, data } = await api(`/api/locket/check?username=${encodeURIComponent(clean)}`, { method: 'GET' });
    if (seq !== lookupSeq) return;

    if (status === 429) {
      return renderLocketPreview('found', {
        username: clean,
        verified: false,
        warning: data.error || 'Bạn kiểm tra quá nhanh, hãy thử lại sau ít phút.',
      });
    }
    if (!data.ok || !data.exists) {
      return renderLocketPreview('not-found', { username: clean, error: data.error });
    }
    return renderLocketPreview('found', {
      username: data.username || clean,
      profile: data.profile,
      verified: data.verified,
      takenByOther: data.takenByOther,
      warning: data.warning,
      error: data.error,
    });
  }

  function renderDashboard(user, { keepSelectedPlan = false } = {}) {
    currentUser = user;
    infoAccount.textContent = user.email && user.email !== user.username ? `${user.username} (${user.email})` : user.username;
    infoLocket.textContent = user.locketUsername ? `@${user.locketUsername}` : 'Chưa gắn';

    const effectiveStatus = user.isExpired ? 'expired' : (user.locketStatus || 'none');
    infoBadge.className = `badge ${effectiveStatus}`;
    infoBadge.textContent = STATUS_LABELS[effectiveStatus] || effectiveStatus;

    infoPlan.textContent = user.planLabel || 'Dùng thử 7 ngày';
    infoExpiry.textContent = formatExpiry(user);

    if (!keepSelectedPlan) {
      const urlPlan = new URLSearchParams(window.location.search).get('plan');
      setSelectedPlan(urlPlan || user.plan || 'trial_7d');
    } else {
      updateActivateButtonLabel();
    }

    if (user.locketUsername && !locketInput.value) {
      locketInput.value = user.locketUsername;
      verifyLocketInput();
    }

    if (user.isExpired) {
      adminNoteBox.className = 'alert error';
      adminNoteBox.textContent = 'Gói của bạn đã hết hạn. Vui lòng chọn gói mới để gia hạn.';
    } else if (user.locketNote) {
      adminNoteBox.className = 'alert info';
      adminNoteBox.textContent = `Ghi chú: ${user.locketNote}`;
    } else {
      adminNoteBox.className = 'alert info hidden';
      adminNoteBox.textContent = '';
    }

    if (dashProfileShortcut) {
      if (user.locketStatus === 'approved' && !user.isExpired) {
        dashProfileShortcut.classList.remove('hidden');
      } else {
        dashProfileShortcut.classList.add('hidden');
      }
    }

    syncPendingOrderCard();
  }

  renderDashboard(currentUser);

  if (planPicker) {
    planPicker.querySelectorAll('.plan-opt').forEach((opt) => {
      opt.addEventListener('click', () => setSelectedPlan(opt.dataset.plan));
    });
  }

  locketInput.addEventListener('input', () => {
    clearTimeout(lookupTimer);
    const clean = String(locketInput.value || '').trim().replace(/^@+/, '').toLowerCase();
    if (!clean) {
      lookupSeq += 1;
      renderLocketPreview('');
      return;
    }
    if (/^[a-z0-9._]{2,30}$/.test(clean)) {
      renderLocketPreview('loading', { username: clean });
    }
    lookupTimer = setTimeout(() => verifyLocketInput(), 2000);
  });

  if (btnSaveLocket) {
    btnSaveLocket.addEventListener('click', async () => {
      clearTimeout(lookupTimer);
      showAlert(dashMsg, '', '');
      const orig = btnSaveLocket.textContent;
      btnSaveLocket.disabled = true;
      btnSaveLocket.textContent = 'Đang lưu...';
      const { data } = await api('/api/locket/save-username', {
        method: 'POST',
        body: JSON.stringify({ locketUsername: locketInput.value }),
      });
      btnSaveLocket.disabled = false;
      btnSaveLocket.textContent = orig;
      if (!data.ok) {
        verifyLocketInput();
        return showAlert(dashMsg, 'error', data.error);
      }
      showAlert(dashMsg, 'success', data.message || 'Đã lưu username Locket.');
      renderDashboard(data.user, { keepSelectedPlan: true });
      verifyLocketInput();
    });
  }

  if (btnQuickCancelOrder) {
    btnQuickCancelOrder.addEventListener('click', async () => {
      if (!currentOrder) return;
      const orig = btnQuickCancelOrder.textContent;
      btnQuickCancelOrder.disabled = true;
      btnQuickCancelOrder.textContent = 'Đang hủy...';
      const { data } = await api(`/api/orders/${encodeURIComponent(currentOrder.orderCode)}/cancel`, {
        method: 'POST',
        body: '{}',
      });
      btnQuickCancelOrder.disabled = false;
      btnQuickCancelOrder.textContent = orig;
      if (data.ok) {
        currentOrder = null;
        syncPendingOrderCard();
        showAlert(dashMsg, 'success', 'Đã hủy đơn cũ. Bạn có thể bấm Kích hoạt để tạo đơn mới.');
      }
    });
  }

  activateForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    clearTimeout(lookupTimer);
    showAlert(dashMsg, '', '');

    const planId = locketPlanSelect.value || 'trial_7d';
    const planInfo = PLAN_CATALOG[planId];
    const isFreeTrial = planId === 'trial_7d' && (!planInfo || planInfo.isFree || planInfo.priceVnd <= 0);
    const rawUsername = locketInput.value;
    const origText = btnActivate.textContent;
    btnActivate.disabled = true;
    btnActivate.textContent = isFreeTrial ? 'Đang kích hoạt dùng thử...' : 'Đang tạo đơn VietQR...';

    if (isFreeTrial) {
      const { data } = await api('/api/locket/activate', {
        method: 'POST',
        body: JSON.stringify({ locketUsername: rawUsername, plan: 'trial_7d' }),
      });
      btnActivate.disabled = false;
      btnActivate.textContent = origText;
      if (!data.ok) {
        verifyLocketInput();
        return showAlert(dashMsg, 'error', data.error);
      }
      window.location.href = '/ho-so?activated=trial';
      return;
    }

    const { data } = await api('/api/orders', {
      method: 'POST',
      body: JSON.stringify({ locketUsername: rawUsername, plan: planId }),
    });
    btnActivate.disabled = false;
    updateActivateButtonLabel();
    if (!data.ok) {
      if (data.code === 'pending_order_exists' && data.order) {
        currentOrder = data.order;
        syncPendingOrderCard();
      } else {
        verifyLocketInput();
      }
      return showAlert(dashMsg, 'error', data.error);
    }
    window.location.href = `/thanh-toan?code=${encodeURIComponent(data.order.orderCode)}`;
  });
})();

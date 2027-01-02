'use strict';

(async function () {
  const { $, showAlert, formatExpiry, initSession } = window.DagPortal;

  const session = await initSession({ requireAuth: true, fetchPlans: false });
  if (session.redirected || !session.user) return;

  const user = session.user;
  const profileMsg = $('profileMsg');
  const profileLockedBox = $('profileLockedBox');
  const downloadCard = $('downloadCard');
  const profileLocketText = $('profileLocketText');
  const profilePlanText = $('profilePlanText');
  const profileExpiryText = $('profileExpiryText');

  const params = new URLSearchParams(window.location.search);
  if (params.get('activated') === 'trial') {
    showAlert(profileMsg, 'success', 'Đã kích hoạt gói Dùng thử 7 ngày thành công! Bạn có thể tải hồ sơ DNS bên dưới.');
  } else if (params.get('paid')) {
    showAlert(profileMsg, 'success', `Thanh toán đơn ${params.get('paid')} thành công! Hồ sơ DNS riêng đã sẵn sàng.`);
  } else if (params.get('order')) {
    showAlert(profileMsg, 'info', `Đơn ${params.get('order')} (${user.planLabel || ''}) đang hoạt động.`);
  }

  const canDownload = user.locketStatus === 'approved' && !user.isExpired;
  if (canDownload) {
    profileLockedBox.classList.add('hidden');
    downloadCard.classList.remove('hidden');
    profileLocketText.textContent = user.locketUsername ? `@${user.locketUsername}` : '@—';
    profilePlanText.textContent = user.planLabel || '—';
    profileExpiryText.textContent = formatExpiry(user);
  } else {
    downloadCard.classList.add('hidden');
    profileLockedBox.classList.remove('hidden');
  }
})();

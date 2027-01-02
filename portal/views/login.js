'use strict';

(async function () {
  const { $, PLAN_CATALOG, showAlert, api, initSession } = window.DagPortal;

  const params = new URLSearchParams(window.location.search);
  const planId = params.get('plan') || '';
  const nextUrl = params.get('next') || '';
  const initialMode = params.get('mode') === 'register' ? 'register' : 'login';

  function getPostAuthUrl() {
    if (nextUrl && nextUrl.startsWith('/') && !nextUrl.startsWith('//')) {
      return nextUrl;
    }
    if (planId && PLAN_CATALOG[planId]) {
      return `/kich-hoat?plan=${encodeURIComponent(planId)}`;
    }
    return '/';
  }

  const session = await initSession({ requireAuth: false, fetchPlans: false });
  if (session.user) {
    window.location.replace(getPostAuthUrl());
    return;
  }

  const authTitle = $('authTitle');
  const authPlanNote = $('authPlanNote');
  const tabLogin = $('tabLogin');
  const tabRegister = $('tabRegister');
  const loginForm = $('loginForm');
  const registerForm = $('registerForm');
  const authMsg = $('authMsg');

  const PLAN_PHRASES = {
    trial_7d: 'gói dùng thử 7 ngày',
    months_3: 'gói 3 tháng (90 ngày)',
    lifetime: 'gói vĩnh viễn',
  };

  if (planId && PLAN_CATALOG[planId] && authPlanNote) {
    const phrase = PLAN_PHRASES[planId] || PLAN_CATALOG[planId].label.toLowerCase();
    authPlanNote.classList.remove('hidden');
    authPlanNote.textContent = `Bạn đã chọn ${phrase}, vui lòng đăng nhập hoặc đăng ký để tiếp tục.`;
  }

  function setAuthTab(mode) {
    showAlert(authMsg, '', '');
    if (mode === 'register') {
      tabRegister.classList.add('active');
      tabLogin.classList.remove('active');
      registerForm.classList.remove('hidden');
      loginForm.classList.add('hidden');
      authTitle.textContent = 'Đăng ký tài khoản DAG';
    } else {
      tabLogin.classList.add('active');
      tabRegister.classList.remove('active');
      loginForm.classList.remove('hidden');
      registerForm.classList.add('hidden');
      authTitle.textContent = 'Đăng nhập tài khoản DAG';
    }
  }

  setAuthTab(initialMode);
  tabLogin.addEventListener('click', () => setAuthTab('login'));
  tabRegister.addEventListener('click', () => setAuthTab('register'));

  loginForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(authMsg, '', '');
    const { data } = await api('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({
        account: $('loginAccount').value,
        password: $('loginPassword').value,
      }),
    });
    if (!data.ok) return showAlert(authMsg, 'error', data.error);
    window.location.href = getPostAuthUrl();
  });

  registerForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    showAlert(authMsg, '', '');
    const pw = $('regPassword').value;
    const confirm = $('regPasswordConfirm').value;
    if (pw !== confirm) {
      return showAlert(authMsg, 'error', 'Mật khẩu nhập lại không khớp.');
    }
    const { data } = await api('/api/auth/register', {
      method: 'POST',
      body: JSON.stringify({
        account: $('regAccount').value,
        password: pw,
      }),
    });
    if (!data.ok) return showAlert(authMsg, 'error', data.error);
    window.location.href = getPostAuthUrl();
  });
})();

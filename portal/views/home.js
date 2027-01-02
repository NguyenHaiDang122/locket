'use strict';

(async function () {
  const { $, initSession } = window.DagPortal;
  const session = await initSession();
  if (session.redirected) return;

  function goPlan(planId) {
    if (session.user) {
      window.location.href = `/kich-hoat?plan=${encodeURIComponent(planId || 'trial_7d')}`;
      return;
    }
    window.location.href = `/login?plan=${encodeURIComponent(planId || 'trial_7d')}`;
  }

  const btnHero = $('btnHeroRegister');
  if (btnHero) {
    btnHero.addEventListener('click', () => {
      if (session.user) {
        const goi = $('goi');
        if (goi) goi.scrollIntoView({ behavior: 'smooth' });
        return;
      }
      goPlan('trial_7d');
    });
  }

  document.querySelectorAll('.plan-card[data-plan]').forEach((card) => {
    card.addEventListener('click', () => {
      goPlan(card.dataset.plan || 'trial_7d');
    });
  });

  document.querySelectorAll('.js-open-register').forEach((btn) => {
    btn.addEventListener('click', (e) => {
      e.stopPropagation();
      goPlan(btn.dataset.plan || 'trial_7d');
    });
  });
})();

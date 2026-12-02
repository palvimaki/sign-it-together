// luontoretki.fi-inspired first-visit language welcome + 3-step spotlight walkthrough

import { SUPPORTED_LANGS, getLang, setLanguage, t } from './i18n.js';

const SEEN_KEY = 'sit_tutorial_seen_v1';

const STEPS = [
  { target: '#builder-panel', titleKey: 'tour.s1.title', bodyKey: 'tour.s1.body' },
  { target: '#btn-create-card', titleKey: 'tour.s2.title', bodyKey: 'tour.s2.body' },
  { target: '#card-frame', titleKey: 'tour.s3.title', bodyKey: 'tour.s3.body' },
];

export function createTutorial({ basePath = '', onLanguageChanged = null } = {}) {
  let active = false;
  let stepIndex = 0;
  let highlightedEl = null;

  const welcomeModal = document.getElementById('welcome-modal');
  const welcomeLangs = document.getElementById('welcome-langs');
  const btnWelcomeStart = document.getElementById('btn-welcome-start');
  const btnWelcomeSkip = document.getElementById('btn-welcome-skip');

  const tourBackdrop = document.getElementById('tour-backdrop');
  const tourCard = document.getElementById('tour-card');
  const tourStepLabel = document.getElementById('tour-step-label');
  const tourTitle = document.getElementById('tour-title');
  const tourBody = document.getElementById('tour-body');
  const btnTourNext = document.getElementById('btn-tour-next');
  const btnTourClose = document.getElementById('btn-tour-close');

  function markSeen() {
    try {
      localStorage.setItem(SEEN_KEY, '1');
    } catch {
      // Ignore private browsing quota errors
    }
  }

  function hasSeen() {
    try {
      return localStorage.getItem(SEEN_KEY) === '1';
    } catch {
      return false;
    }
  }

  function renderWelcomeLangButtons() {
    if (!welcomeLangs) return;
    welcomeLangs.innerHTML = '';
    const cur = getLang();
    for (const lang of SUPPORTED_LANGS) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `lang-flag-btn${lang.code === cur ? ' active' : ''}`;
      btn.setAttribute('aria-pressed', String(lang.code === cur));
      btn.title = lang.label;
      btn.innerHTML = `<span class="flag">${lang.flag}</span><span>${lang.short}</span>`;
      btn.addEventListener('click', async () => {
        await setLanguage(lang.code, basePath, { persist: true });
        renderWelcomeLangButtons();
        if (onLanguageChanged) onLanguageChanged(lang.code);
      });
      welcomeLangs.appendChild(btn);
    }
  }

  function openWelcome() {
    if (!welcomeModal) return;
    renderWelcomeLangButtons();
    welcomeModal.classList.remove('hidden');
  }

  function closeWelcome() {
    if (!welcomeModal) return;
    welcomeModal.classList.add('hidden');
    markSeen();
  }

  function clearHighlight() {
    if (highlightedEl) {
      highlightedEl.classList.remove('tour-spotlight');
      highlightedEl = null;
    }
  }

  function positionTourCard(target) {
    if (!tourCard) return;
    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const cardW = Math.min(340, vw - 24);
    tourCard.style.width = `${cardW}px`;

    if (!target) {
      tourCard.style.left = `${Math.round((vw - cardW) / 2)}px`;
      tourCard.style.top = `${Math.round(vh * 0.25)}px`;
      return;
    }

    const rect = target.getBoundingClientRect();
    const cardH = tourCard.offsetHeight || 180;
    let top = rect.bottom + 12;
    if (top + cardH > vh - 16) {
      top = rect.top - cardH - 12;
    }
    if (top < 16 || top + cardH > vh - 16) {
      top = Math.max(16, vh - cardH - 18);
    }
    let left = rect.left + rect.width / 2 - cardW / 2;
    left = Math.max(12, Math.min(vw - cardW - 12, left));
    tourCard.style.left = `${Math.round(left)}px`;
    tourCard.style.top = `${Math.round(top)}px`;
  }

  function renderStep() {
    clearHighlight();
    const step = STEPS[stepIndex];
    if (!step) {
      closeTour();
      return;
    }
    const target = document.querySelector(step.target);
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'center' });
      target.classList.add('tour-spotlight');
      highlightedEl = target;
    }

    tourStepLabel.textContent = t('tour.stepOf', { n: stepIndex + 1, total: STEPS.length });
    tourTitle.textContent = t(step.titleKey);
    tourBody.textContent = t(step.bodyKey);
    btnTourNext.textContent = stepIndex === STEPS.length - 1 ? t('tour.done') : t('tour.next');

    tourBackdrop.classList.remove('hidden');
    tourCard.classList.remove('hidden');
    requestAnimationFrame(() => positionTourCard(target));
    setTimeout(() => positionTourCard(target), 260);
  }

  function startTour() {
    closeWelcome();
    active = true;
    stepIndex = 0;
    renderStep();
  }

  function closeTour() {
    active = false;
    clearHighlight();
    if (tourBackdrop) tourBackdrop.classList.add('hidden');
    if (tourCard) tourCard.classList.add('hidden');
    markSeen();
  }

  if (btnWelcomeStart) btnWelcomeStart.addEventListener('click', startTour);
  if (btnWelcomeSkip) btnWelcomeSkip.addEventListener('click', closeWelcome);
  if (btnTourClose) btnTourClose.addEventListener('click', closeTour);
  if (tourBackdrop) tourBackdrop.addEventListener('click', closeTour);
  if (btnTourNext) {
    btnTourNext.addEventListener('click', () => {
      if (stepIndex + 1 >= STEPS.length) {
        closeTour();
      } else {
        stepIndex += 1;
        renderStep();
      }
    });
  }

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Escape') {
      if (active) closeTour();
      else if (welcomeModal && !welcomeModal.classList.contains('hidden')) closeWelcome();
    }
  });

  window.addEventListener('resize', () => {
    if (active && highlightedEl) positionTourCard(highlightedEl);
  });

  return {
    maybeShowOnFirstVisit() {
      if (!hasSeen()) openWelcome();
    },
    openGuide() {
      openWelcome();
    },
    startTour,
    closeTour,
  };
}

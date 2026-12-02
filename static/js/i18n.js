// 7-language client-side i18n (EN, SV, FI, DE, IT, ES, FR)
// Zero cookies; optional localStorage preference only.

export const SUPPORTED_LANGS = [
  { code: 'en', label: 'English', short: 'EN', flag: '🇬🇧' },
  { code: 'sv', label: 'Svenska', short: 'SV', flag: '🇸🇪' },
  { code: 'fi', label: 'Suomi', short: 'FI', flag: '🇫🇮' },
  { code: 'de', label: 'Deutsch', short: 'DE', flag: '🇩🇪' },
  { code: 'it', label: 'Italiano', short: 'IT', flag: '🇮🇹' },
  { code: 'es', label: 'Español', short: 'ES', flag: '🇪🇸' },
  { code: 'fr', label: 'Français', short: 'FR', flag: '🇫🇷' },
];

const CODES = new Set(SUPPORTED_LANGS.map((l) => l.code));
const LANG_STORAGE_KEY = 'sit_lang';

const cache = {};
let currentLang = 'en';
let dict = {};
let fallbackDict = {};

export function detectInitialLang() {
  try {
    const param = new URLSearchParams(window.location.search).get('lang');
    if (param && CODES.has(param.toLowerCase())) return param.toLowerCase();
  } catch {
    // Ignore
  }
  try {
    const saved = localStorage.getItem(LANG_STORAGE_KEY);
    if (saved && CODES.has(saved)) return saved;
  } catch {
    // Ignore
  }
  if (window.location.hostname.endsWith('.fi')) {
    return 'fi';
  }
  const navLangs = navigator.languages && navigator.languages.length
    ? navigator.languages
    : [navigator.language || 'en'];
  for (const raw of navLangs) {
    const base = String(raw || '').toLowerCase().split('-')[0];
    if (CODES.has(base)) return base;
  }
  return 'en';
}

async function fetchCatalog(code, basePath = '') {
  if (cache[code]) return cache[code];
  const res = await fetch(`${basePath}/static/i18n/${code}.json?v=1`);
  if (!res.ok) throw new Error(`Missing catalog ${code}`);
  const data = await res.json();
  cache[code] = data;
  return data;
}

export async function initI18n(basePath = '') {
  fallbackDict = await fetchCatalog('en', basePath);
  const lang = detectInitialLang();
  await setLanguage(lang, basePath, { persist: false });
  return currentLang;
}

export async function setLanguage(code, basePath = '', { persist = true } = {}) {
  const chosen = CODES.has(code) ? code : 'en';
  currentLang = chosen;
  dict = chosen === 'en' ? fallbackDict : await fetchCatalog(chosen, basePath);
  document.documentElement.lang = chosen;
  if (persist) {
    try {
      localStorage.setItem(LANG_STORAGE_KEY, chosen);
    } catch {
      // Ignore
    }
  }
  applyTranslations();
  return chosen;
}

export function getLang() {
  return currentLang;
}

export function t(key, vars = null) {
  let str = dict[key] ?? fallbackDict[key] ?? key;
  if (vars) {
    for (const [k, v] of Object.entries(vars)) {
      str = str.replaceAll(`{${k}}`, String(v));
    }
  }
  return str;
}

export function applyTranslations(root = document) {
  root.querySelectorAll('[data-i18n]').forEach((node) => {
    node.textContent = t(node.dataset.i18n);
  });
  root.querySelectorAll('[data-i18n-placeholder]').forEach((node) => {
    node.placeholder = t(node.dataset.i18nPlaceholder);
  });
  root.querySelectorAll('[data-i18n-title]').forEach((node) => {
    node.title = t(node.dataset.i18nTitle);
  });
  root.querySelectorAll('[data-i18n-aria]').forEach((node) => {
    node.setAttribute('aria-label', t(node.dataset.i18nAria));
  });
}

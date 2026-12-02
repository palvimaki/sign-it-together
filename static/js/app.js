import { createApiClient } from './api.js';
import {
  buildCardLinks,
  decryptBytes,
  decryptJson,
  encryptBytes,
  encryptJson,
  generateCardSecrets,
  importKeyFromBase64Url,
  parseFragmentSecrets,
  randomToken,
  sha256Hex,
} from './crypto.js';
import {
  computeCardLayout,
  drawVariableStroke,
  getCardLogicalSize,
  getPrintPixelSize,
  renderCardToContext,
  renderTwoPagePrintCanvases,
  signatureBoxLogical,
} from './card-renderer.js';
import { SUPPORTED_LANGS, getLang, initI18n, setLanguage, t } from './i18n.js';
import {
  buildCleanSignatureCanvas,
  compressCoverPhotoToJpegBytes,
  decodeImageFileToCanvas,
  detectCanvasTransparency,
  exportFramedSignature,
  findSmartSignatureBounds,
  isImageFile,
} from './image-processor.js';
import { PAGE_SIZES_PT, buildPdfFromCanvases } from './pdf-export.js';
import { INKS, OCCASIONS, PAPER_THEMES } from './presets.js';
import { renderQrCanvas } from './qr.js';
import { createTutorial } from './tutorial.js';

const BASE_PATH = (document.body.dataset.basePath || '').replace(/\/$/, '');
const api = createApiClient(BASE_PATH);

const RECENT_CARDS_KEY = 'sit_recent_cards_v1';
const EDIT_TOKENS_PREFIX = 'sit_edit_tokens_';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function parseRoute() {
  let path = window.location.pathname;
  if (BASE_PATH && path.startsWith(BASE_PATH)) {
    path = path.slice(BASE_PATH.length) || '/';
  }
  const parts = path.split('/').filter(Boolean);
  if (parts[0] === 'c' && parts[1]) {
    return { view: 'card', cardId: decodeURIComponent(parts[1]) };
  }
  return { view: 'builder', cardId: null };
}

// --- Application State ---
const route = parseRoute();
const state = {
  view: route.view,
  cardId: route.cardId,
  keyB64Url: '',
  cryptoKey: null,
  adminToken: '',
  isAdmin: false,
  isOpen: true,
  expiresAt: null,
  meta: {
    occasion: 'farewell',
    theme: 'sage',
    orientation: 'portrait',
    photo_style: 'framed',
    heading: '',
    subtitle: '',
    body: '',
    body_italic: false,
    text_scale: 'normal',
  },
  builderDirtyText: false,
  coverImg: null,
  pendingCoverBytes: null, // compressed JPEG bytes before create
  signatures: [], // decrypted objects: { id, created_at, kind, strokes, png_b64, _img, aspect_ratio, x, y, scale, rotation, color, stroke_width, signer_name }
  layout: null,
  draft: null,
  selectedSigId: null,
  dragging: null,
  editTokens: {},
  modalMode: 'draw',
  createdLinks: null,
  pad: {
    strokes: [],
    currentStroke: null,
    drawing: false,
    pointerId: null,
    color: '#1D232A',
    widthFactor: 1.0,
    lastPt: null,
    lastTime: 0,
    lastWidth: 1.0,
  },
  imgUpload: {
    sourceImg: null,
    cleanCanvas: null,
    quarterTurns: 0,
    removeBg: true,
    threshold: 48,
    color: '#1D232A',
    cx: 0.5,
    cy: 0.5,
    zoom: 1.0,
    hasAnyInk: false,
    rafId: null,
  },
};

// --- DOM refs ---
const el = {
  topbarTitle: document.getElementById('topbar-title'),
  sigCountBadge: document.getElementById('sig-count-badge'),
  langSelect: document.getElementById('lang-select'),
  btnHelp: document.getElementById('btn-help'),
  btnNewCard: document.getElementById('btn-new-card'),
  btnSignTop: document.getElementById('btn-sign-top'),
  errorState: document.getElementById('error-state'),
  errorTitle: document.getElementById('error-title'),
  errorMessage: document.getElementById('error-message'),
  workspace: document.getElementById('workspace'),
  privacyPill: document.getElementById('privacy-pill'),
  closedBanner: document.getElementById('closed-banner'),
  placementHint: document.getElementById('placement-hint'),
  cardFrame: document.getElementById('card-frame'),
  cardCanvas: document.getElementById('card-canvas'),
  placementBar: document.getElementById('placement-bar'),
  placeScale: document.getElementById('place-scale'),
  placeRotation: document.getElementById('place-rotation'),
  placementNewActions: document.getElementById('placement-new-actions'),
  placementEditActions: document.getElementById('placement-edit-actions'),
  btnRedraw: document.getElementById('btn-redraw'),
  btnCancelPlace: document.getElementById('btn-cancel-place'),
  btnSaveSig: document.getElementById('btn-save-sig'),
  btnDeleteSelected: document.getElementById('btn-delete-selected'),
  btnDoneEdit: document.getElementById('btn-done-edit'),
  btnSaveEdit: document.getElementById('btn-save-edit'),
  signerCtaBar: document.getElementById('signer-cta-bar'),
  signerHint: document.getElementById('signer-hint'),
  btnSignBottom: document.getElementById('btn-sign-bottom'),
  btnCameraBottom: document.getElementById('btn-camera-bottom'),
  btnUploadBottom: document.getElementById('btn-upload-bottom'),

  // Builder
  builderPanel: document.getElementById('builder-panel'),
  builderOccasions: document.getElementById('builder-occasions'),
  builderThemes: document.getElementById('builder-themes'),
  bOrientation: document.getElementById('b-orientation'),
  bPhotoInput: document.getElementById('b-photo-input'),
  btnBPhoto: document.getElementById('btn-b-photo'),
  btnBPhotoRemove: document.getElementById('btn-b-photo-remove'),
  bPhotoStyle: document.getElementById('b-photo-style'),
  bHeading: document.getElementById('b-heading'),
  bSubtitle: document.getElementById('b-subtitle'),
  bBody: document.getElementById('b-body'),
  bTextScale: document.getElementById('b-text-scale'),
  bBodyItalic: document.getElementById('b-body-italic'),
  btnCreateCard: document.getElementById('btn-create-card'),
  recentCardsBox: document.getElementById('recent-cards-box'),
  recentCardsList: document.getElementById('recent-cards-list'),
  btnClearDevice: document.getElementById('btn-clear-device'),

  // Organizer panel
  adminPanel: document.getElementById('admin-panel'),
  shareUrlInput: document.getElementById('share-url-input'),
  btnCopyLink: document.getElementById('btn-copy-link'),
  btnCopyInvite: document.getElementById('btn-copy-invite'),
  btnShowQr: document.getElementById('btn-show-qr'),
  settingsForm: document.getElementById('card-settings-form'),
  adminThemes: document.getElementById('admin-themes'),
  aOrientation: document.getElementById('a-orientation'),
  aPhotoInput: document.getElementById('a-photo-input'),
  btnAPhoto: document.getElementById('btn-a-photo'),
  btnAPhotoRemove: document.getElementById('btn-a-photo-remove'),
  aPhotoStyle: document.getElementById('a-photo-style'),
  aHeading: document.getElementById('a-heading'),
  aSubtitle: document.getElementById('a-subtitle'),
  aBody: document.getElementById('a-body'),
  aTextScale: document.getElementById('a-text-scale'),
  aBodyItalic: document.getElementById('a-body-italic'),
  aIsOpen: document.getElementById('a-is-open'),
  btnSaveSettings: document.getElementById('btn-save-settings'),
  dlPdfA4: document.getElementById('dl-pdf-a4'),
  dlPdfA5: document.getElementById('dl-pdf-a5'),
  dlPdf2p: document.getElementById('dl-pdf-2p'),
  dlPngA4: document.getElementById('dl-png-a4'),
  dlPngTrans: document.getElementById('dl-png-trans'),
  adminSigsHeading: document.getElementById('admin-sigs-heading'),
  btnAutoLayout: document.getElementById('btn-auto-layout'),
  adminSigList: document.getElementById('admin-sig-list'),
  adminExpiryText: document.getElementById('admin-expiry-text'),
  btnAdminSlip: document.getElementById('btn-admin-slip'),
  btnDeleteCard: document.getElementById('btn-delete-card'),

  // Signing modal
  padModal: document.getElementById('pad-modal'),
  padModalTitle: document.getElementById('pad-modal-title'),
  padModalSub: document.getElementById('pad-modal-sub'),
  tabModeDraw: document.getElementById('tab-mode-draw'),
  tabModeImage: document.getElementById('tab-mode-image'),
  padDrawSection: document.getElementById('pad-draw-section'),
  padImageSection: document.getElementById('pad-image-section'),
  padWrap: document.getElementById('pad-wrap'),
  padCanvas: document.getElementById('pad-canvas'),
  padPlaceholder: document.getElementById('pad-placeholder'),
  imgFileInput: document.getElementById('img-file-input'),
  imgCameraInput: document.getElementById('img-camera-input'),
  imgDropzone: document.getElementById('img-dropzone'),
  imgDropzoneEmpty: document.getElementById('img-dropzone-empty'),
  btnImgCamera: document.getElementById('btn-img-camera'),
  btnImgBrowse: document.getElementById('btn-img-browse'),
  imgPreviewWrap: document.getElementById('img-preview-wrap'),
  imgPreviewCanvas: document.getElementById('img-preview-canvas'),
  imgStatusMsg: document.getElementById('img-status-msg'),
  imgControls: document.getElementById('img-controls'),
  imgZoom: document.getElementById('img-zoom'),
  btnImgCenter: document.getElementById('btn-img-center'),
  btnImgRotate: document.getElementById('btn-img-rotate'),
  btnImgRetake: document.getElementById('btn-img-retake'),
  btnImgChange: document.getElementById('btn-img-change'),
  btnImgClear: document.getElementById('btn-img-clear'),
  imgRemoveBg: document.getElementById('img-remove-bg'),
  imgThreshold: document.getElementById('img-threshold'),
  imgThresholdGroup: document.getElementById('img-threshold-group'),
  padSignerName: document.getElementById('pad-signer-name'),
  btnClosePad: document.getElementById('btn-close-pad'),
  btnPadCancel: document.getElementById('btn-pad-cancel'),
  btnPadUndo: document.getElementById('btn-pad-undo'),
  btnPadClear: document.getElementById('btn-pad-clear'),
  btnPadNext: document.getElementById('btn-pad-next'),

  // Created modal
  createdModal: document.getElementById('created-modal'),
  btnCloseCreated: document.getElementById('btn-close-created'),
  createdQrCanvas: document.getElementById('created-qr-canvas'),
  btnCreatedDlQr: document.getElementById('btn-created-dl-qr'),
  createdShareUrl: document.getElementById('created-share-url'),
  btnCreatedCopyShare: document.getElementById('btn-created-copy-share'),
  btnCreatedCopyInvite: document.getElementById('btn-created-copy-invite'),
  createdAdminUrl: document.getElementById('created-admin-url'),
  btnCreatedCopyAdmin: document.getElementById('btn-created-copy-admin'),
  btnCreatedSlip: document.getElementById('btn-created-slip'),
  btnCreatedOpen: document.getElementById('btn-created-open'),

  // QR modal
  qrModal: document.getElementById('qr-modal'),
  btnCloseQr: document.getElementById('btn-close-qr'),
  shareQrCanvas: document.getElementById('share-qr-canvas'),
  btnShareDlQr: document.getElementById('btn-share-dl-qr'),

  pageDropOverlay: document.getElementById('page-drop-overlay'),
  toast: document.getElementById('toast'),
};

// --- Toast & Clipboard ---
let toastTimer = null;
function showToast(msg) {
  el.toast.textContent = msg;
  el.toast.classList.remove('hidden');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => el.toast.classList.add('hidden'), 3200);
}

async function copyText(text, okMsg) {
  try {
    await navigator.clipboard.writeText(text);
    showToast(okMsg);
  } catch {
    const ta = document.createElement('textarea');
    ta.value = text;
    document.body.appendChild(ta);
    ta.select();
    document.execCommand('copy');
    ta.remove();
    showToast(okMsg);
  }
}

function triggerDownload(blobOrUrl, filename) {
  const isBlob = blobOrUrl instanceof Blob;
  const url = isBlob ? URL.createObjectURL(blobOrUrl) : blobOrUrl;
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  a.remove();
  if (isBlob) setTimeout(() => URL.revokeObjectURL(url), 4000);
}

function downloadBackupSlip(title, shareUrl, adminUrl) {
  const safeTitle = (title || 'Sign It Together').trim();
  const text = [
    `Sign It Together — ${safeTitle}`,
    `==========================================`,
    ``,
    `1) Public signing link (share with friends):`,
    shareUrl,
    ``,
    `2) Private organizer link (KEEP SECRET):`,
    adminUrl,
    ``,
    `Note: Your card is end-to-end encrypted using the #k= key in these links.`,
    `The server cannot read your card or recover lost links.`,
    ``,
  ].join('\n');
  const slug = safeTitle.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'card';
  triggerDownload(new Blob([text], { type: 'text/plain;charset=utf-8' }), `sign-it-together-${slug}-links.txt`);
}

// --- Optional Local Storage Helpers (zero cookies, user-clearable) ---
function loadRecentCards() {
  try {
    const raw = localStorage.getItem(RECENT_CARDS_KEY);
    return raw ? JSON.parse(raw) : [];
  } catch {
    return [];
  }
}

function saveRecentCard(entry) {
  try {
    const list = loadRecentCards().filter((x) => x.id !== entry.id);
    list.unshift(entry);
    localStorage.setItem(RECENT_CARDS_KEY, JSON.stringify(list.slice(0, 8)));
  } catch {
    // Ignore
  }
}

function removeRecentCard(cardId) {
  try {
    const list = loadRecentCards().filter((x) => x.id !== cardId);
    localStorage.setItem(RECENT_CARDS_KEY, JSON.stringify(list));
  } catch {
    // Ignore
  }
}

function loadEditTokens(cardId) {
  try {
    const raw = localStorage.getItem(`${EDIT_TOKENS_PREFIX}${cardId}`);
    return raw ? JSON.parse(raw) : {};
  } catch {
    return {};
  }
}

function saveEditToken(cardId, sigId, token) {
  state.editTokens[String(sigId)] = token;
  try {
    localStorage.setItem(`${EDIT_TOKENS_PREFIX}${cardId}`, JSON.stringify(state.editTokens));
  } catch {
    // Ignore
  }
}

function removeEditToken(cardId, sigId) {
  delete state.editTokens[String(sigId)];
  try {
    localStorage.setItem(`${EDIT_TOKENS_PREFIX}${cardId}`, JSON.stringify(state.editTokens));
  } catch {
    // Ignore
  }
}

function clearAllLocalData() {
  try {
    const keys = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith('sit_')) keys.push(k);
    }
    keys.forEach((k) => localStorage.removeItem(k));
  } catch {
    // Ignore
  }
  renderRecentCards();
  showToast(t('builder.clearedDevice'));
}

// --- Card Rendering ---
function renderCard() {
  const canvas = el.cardCanvas;
  if (!canvas) return;
  const { w: CARD_W, h: CARD_H } = getCardLogicalSize(state.meta.orientation);
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const displayW = canvas.parentElement.clientWidth || 680;
  const displayH = Math.round((displayW * CARD_H) / CARD_W);

  if (canvas.width !== Math.round(displayW * dpr) || canvas.height !== Math.round(displayH * dpr)) {
    canvas.width = Math.round(displayW * dpr);
    canvas.height = Math.round(displayH * dpr);
  }

  const ctx = canvas.getContext('2d');
  state.layout = renderCardToContext(ctx, canvas.width, canvas.height, state.meta, {
    photoImg: state.coverImg,
    signatures: state.signatures,
    draft: state.draft,
    selectedSigId: state.selectedSigId,
    showGuides: Boolean(state.draft || state.selectedSigId !== null),
    placeholderText: state.view === 'builder' || state.isOpen ? t('card.sigPlaceholder') : '',
    getDrawable: (sig) => sig._img || null,
  });
}

// --- Language Switcher ---
function setupLanguageSelector(onLangChange) {
  el.langSelect.innerHTML = '';
  for (const lang of SUPPORTED_LANGS) {
    const opt = document.createElement('option');
    opt.value = lang.code;
    opt.textContent = `${lang.flag} ${lang.short}`;
    el.langSelect.appendChild(opt);
  }
  el.langSelect.value = getLang();
  el.langSelect.addEventListener('change', async () => {
    await setLanguage(el.langSelect.value, BASE_PATH, { persist: true });
    onLangChange();
  });
}

// --- Builder Mode (Homepage /) ---
function renderOccasionChips() {
  el.builderOccasions.innerHTML = '';
  for (const occ of OCCASIONS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `occasion-chip${state.meta.occasion === occ.id ? ' active' : ''}`;
    btn.innerHTML = `<span>${occ.icon}</span><span>${t(`occasion.${occ.id}`)}</span>`;
    btn.addEventListener('click', () => {
      state.meta.occasion = occ.id;
      state.meta.theme = occ.theme;
      state.meta.body_italic = occ.bodyItalic;
      if (!state.builderDirtyText) {
        applyPresetText(occ.id);
      }
      syncBuilderInputs();
      renderOccasionChips();
      renderThemeDots(el.builderThemes, () => {
        syncBuilderInputs();
        renderCard();
      });
      renderCard();
    });
    el.builderOccasions.appendChild(btn);
  }
}

function applyPresetText(occasionId) {
  state.meta.heading = t(`preset.${occasionId}.heading`);
  state.meta.subtitle = t(`preset.${occasionId}.subtitle`);
  state.meta.body = t(`preset.${occasionId}.body`);
}

function renderThemeDots(container, onPick) {
  if (!container) return;
  container.innerHTML = '';
  for (const th of Object.values(PAPER_THEMES)) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `theme-dot${state.meta.theme === th.id ? ' active' : ''}`;
    btn.style.background = th.bg;
    btn.title = t(`theme.${th.id}`);
    btn.setAttribute('aria-label', t(`theme.${th.id}`));
    btn.addEventListener('click', () => {
      state.meta.theme = th.id;
      renderThemeDots(container, onPick);
      onPick();
    });
    container.appendChild(btn);
  }
}

function syncBuilderInputs() {
  el.bOrientation.value = state.meta.orientation;
  el.bPhotoStyle.value = state.meta.photo_style;
  el.bHeading.value = state.meta.heading;
  el.bSubtitle.value = state.meta.subtitle;
  el.bBody.value = state.meta.body;
  el.bTextScale.value = state.meta.text_scale;
  el.bBodyItalic.checked = Boolean(state.meta.body_italic);

  const hasPhoto = Boolean(state.coverImg);
  el.btnBPhoto.textContent = hasPhoto ? t('builder.changePhoto') : t('builder.addPhoto');
  el.btnBPhotoRemove.classList.toggle('hidden', !hasPhoto);
  el.bPhotoStyle.classList.toggle('hidden', !hasPhoto);
}

function renderRecentCards() {
  if (state.view !== 'builder') return;
  const list = loadRecentCards();
  el.recentCardsBox.classList.toggle('hidden', list.length === 0);
  el.recentCardsList.innerHTML = '';
  for (const item of list) {
    const li = document.createElement('li');
    li.className = 'recent-item';
    const a = document.createElement('a');
    a.href = item.adminUrl;
    a.textContent = item.title || item.id;
    const dt = document.createElement('span');
    dt.className = 'sig-item-time';
    try {
      dt.textContent = new Date(item.createdAt).toLocaleDateString();
    } catch {
      dt.textContent = '';
    }
    li.appendChild(a);
    li.appendChild(dt);
    el.recentCardsList.appendChild(li);
  }
}

function bindBuilderEvents() {
  const syncFromBuilder = (markDirty = false) => {
    if (markDirty) state.builderDirtyText = true;
    state.meta.orientation = el.bOrientation.value;
    state.meta.photo_style = el.bPhotoStyle.value;
    state.meta.heading = el.bHeading.value;
    state.meta.subtitle = el.bSubtitle.value;
    state.meta.body = el.bBody.value;
    state.meta.text_scale = el.bTextScale.value;
    state.meta.body_italic = el.bBodyItalic.checked;
    renderCard();
  };

  [el.bHeading, el.bSubtitle, el.bBody].forEach((inp) => {
    inp.addEventListener('input', () => syncFromBuilder(true));
  });
  [el.bOrientation, el.bPhotoStyle, el.bTextScale, el.bBodyItalic].forEach((inp) => {
    inp.addEventListener('change', () => syncFromBuilder(false));
  });

  el.btnBPhoto.addEventListener('click', () => el.bPhotoInput.click());
  el.btnBPhotoRemove.addEventListener('click', () => {
    state.coverImg = null;
    state.pendingCoverBytes = null;
    syncBuilderInputs();
    renderCard();
  });
  el.bPhotoInput.addEventListener('change', async () => {
    const file = el.bPhotoInput.files && el.bPhotoInput.files[0];
    el.bPhotoInput.value = '';
    if (!file) return;
    if (!isImageFile(file)) {
      showToast(t('toast.badFile'));
      return;
    }
    try {
      const { canvas, bytes } = await compressCoverPhotoToJpegBytes(file);
      state.coverImg = canvas;
      state.pendingCoverBytes = bytes;
      syncBuilderInputs();
      renderCard();
    } catch (err) {
      showToast(err.message);
    }
  });

  el.btnClearDevice.addEventListener('click', clearAllLocalData);

  el.btnCreateCard.addEventListener('click', async () => {
    el.btnCreateCard.disabled = true;
    el.btnCreateCard.textContent = t('builder.creating');
    try {
      const secrets = await generateCardSecrets();
      const metaCipher = await encryptJson(secrets.cryptoKey, state.meta);
      const res = await api.createCard(secrets.adminHash, metaCipher);
      const cardId = res.card.id;

      if (state.pendingCoverBytes) {
        const encCover = await encryptBytes(secrets.cryptoKey, state.pendingCoverBytes);
        await api.putCover(cardId, secrets.adminToken, encCover);
      }

      const originBase = `${window.location.origin}${BASE_PATH}`;
      const { shareUrl, adminUrl } = buildCardLinks(originBase, cardId, secrets.keyB64Url, secrets.adminToken);
      state.createdLinks = { cardId, shareUrl, adminUrl, title: state.meta.heading };

      saveRecentCard({
        id: cardId,
        title: (state.meta.heading || t('brand')).trim(),
        adminUrl,
        createdAt: new Date().toISOString(),
      });
      renderRecentCards();

      el.createdShareUrl.value = shareUrl;
      el.createdAdminUrl.value = adminUrl;
      renderQrCanvas(el.createdQrCanvas, shareUrl, { size: 220 });
      el.createdModal.classList.remove('hidden');
    } catch (err) {
      showToast(err.message || 'Could not create card.');
    } finally {
      el.btnCreateCard.disabled = false;
      el.btnCreateCard.textContent = t('builder.createBtn');
    }
  });

  // Post-creation modal actions
  el.btnCloseCreated.addEventListener('click', () => el.createdModal.classList.add('hidden'));
  el.btnCreatedCopyShare.addEventListener('click', () => {
    if (state.createdLinks) copyText(state.createdLinks.shareUrl, t('toast.copiedLink'));
  });
  el.btnCreatedCopyAdmin.addEventListener('click', () => {
    if (state.createdLinks) copyText(state.createdLinks.adminUrl, t('toast.copiedLink'));
  });
  el.btnCreatedCopyInvite.addEventListener('click', () => {
    if (!state.createdLinks) return;
    const msg = t('invite.template', {
      title: state.createdLinks.title || t('brand'),
      url: state.createdLinks.shareUrl,
    });
    copyText(msg, t('toast.copiedInvite'));
  });
  el.btnCreatedSlip.addEventListener('click', () => {
    if (!state.createdLinks) return;
    downloadBackupSlip(state.createdLinks.title, state.createdLinks.shareUrl, state.createdLinks.adminUrl);
  });
  el.btnCreatedDlQr.addEventListener('click', () => {
    triggerDownload(el.createdQrCanvas.toDataURL('image/png'), 'sign-it-together-qr.png');
  });
  el.btnCreatedOpen.addEventListener('click', () => {
    if (state.createdLinks) window.location.assign(state.createdLinks.adminUrl);
  });
}

// --- Card View: Decrypt & Load ---
async function decodeDataUrlToImage(dataUrl) {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => reject(new Error('Failed to decode signature image'));
    img.src = dataUrl;
  });
}

async function decodeJpegBytesToImage(bytes) {
  const blob = new Blob([bytes], { type: 'image/jpeg' });
  if (typeof createImageBitmap === 'function') {
    try {
      return await createImageBitmap(blob);
    } catch {
      // Fallback below
    }
  }
  const url = URL.createObjectURL(blob);
  try {
    return await decodeDataUrlToImage(url);
  } finally {
    URL.revokeObjectURL(url);
  }
}

function showErrorState(title, msg) {
  el.workspace.classList.add('hidden');
  el.errorState.classList.remove('hidden');
  el.errorTitle.textContent = title;
  el.errorMessage.textContent = msg;
}

async function loadEncryptedCard() {
  const { key, admin } = parseFragmentSecrets();
  if (!key) {
    showErrorState(t('brand'), t('card.missingKey'));
    return false;
  }

  try {
    state.keyB64Url = key;
    state.adminToken = admin;
    state.cryptoKey = await importKeyFromBase64Url(key);
  } catch {
    showErrorState(t('brand'), t('card.missingKey'));
    return false;
  }

  state.editTokens = loadEditTokens(state.cardId);

  let data;
  try {
    data = await api.getCard(state.cardId, state.adminToken);
  } catch (err) {
    showErrorState(t('brand'), err.status === 404 ? t('card.notFound') : err.message);
    return false;
  }

  const card = data.card;
  state.isAdmin = Boolean(card.is_admin);
  state.isOpen = Boolean(card.is_open);
  state.expiresAt = card.expires_at;

  try {
    const decMeta = await decryptJson(state.cryptoKey, card.meta_cipher);
    state.meta = { ...state.meta, ...decMeta };
  } catch {
    showErrorState(t('brand'), t('card.missingKey'));
    return false;
  }

  // Decrypt cover photo if present
  if (card.has_cover && card.cover_url) {
    try {
      const encBytes = await api.getCoverBytes(card.cover_url);
      if (encBytes) {
        const plainJpeg = await decryptBytes(state.cryptoKey, encBytes);
        state.coverImg = await decodeJpegBytesToImage(plainJpeg);
      }
    } catch {
      state.coverImg = null;
    }
  } else {
    state.coverImg = null;
  }

  // Decrypt all signatures
  const decryptedSigs = [];
  for (const row of data.signatures || []) {
    try {
      const payload = await decryptJson(state.cryptoKey, row.payload_cipher);
      const sigObj = {
        ...payload,
        id: row.id,
        created_at: row.created_at,
        kind: payload.kind || 'strokes',
      };
      if (sigObj.kind === 'image' && sigObj.png_b64) {
        sigObj._img = await decodeDataUrlToImage(sigObj.png_b64);
      }
      decryptedSigs.push(sigObj);
    } catch {
      // Skip malformed entry gracefully
    }
  }
  state.signatures = decryptedSigs;

  document.title = (state.meta.heading || t('brand')).trim();
  el.topbarTitle.textContent = (state.meta.heading || t('brand')).trim();
  updateCardControlsVisibility();
  updateCountersAndAdminList();
  updateCardInteractivityClass();
  renderCard();

  if (state.isAdmin) {
    setupAdminPanel();
  }
  return true;
}

// --- Card Canvas Dragging & Placement ---
function canEditSig(sigId) {
  if (state.isAdmin) return true;
  return Boolean(state.isOpen && state.editTokens[String(sigId)]);
}

function findOpenSpot(aspectRatio, scale) {
  if (!state.layout) return { x: 0.5, y: 0.4 };
  const [, , zw, zh] = state.layout.sigZone;
  const sigW = scale;
  const sigH = Math.min(0.42, (zw * scale) / aspectRatio / zh);

  const existingBoxes = state.signatures.map((s) => ({
    x: s.x,
    y: s.y,
    w: s.scale,
    h: Math.min(0.42, (zw * s.scale) / (s.aspect_ratio || 2.5) / zh),
  }));

  if (existingBoxes.length === 0) return { x: 0.5, y: 0.38 };

  const minX = Math.min(0.42, sigW * 0.55 + 0.04);
  const maxX = Math.max(0.58, 1 - sigW * 0.55 - 0.04);
  const minY = Math.min(0.35, sigH * 0.55 + 0.06);
  const maxY = Math.max(0.65, 1 - sigH * 0.55 - 0.06);

  let best = { x: 0.5, y: 0.5, score: -1e9 };
  for (let iy = 0; iy < 7; iy++) {
    for (let ix = 0; ix < 9; ix++) {
      const cx = minX + (ix / 8) * (maxX - minX);
      const cy = minY + (iy / 6) * (maxY - minY);
      let minClear = 999;
      let overlap = 0;
      for (const b of existingBoxes) {
        const dx = Math.abs(cx - b.x) - (sigW + b.w) * 0.52;
        const dy = Math.abs(cy - b.y) - (sigH + b.h) * 0.55;
        if (dx < 0 && dy < 0) overlap += Math.abs(dx * dy) * 20 + 2;
        const dist = Math.hypot(Math.max(0, dx), Math.max(0, dy));
        if (dist < minClear) minClear = dist;
      }
      const score = minClear - overlap + (1 - cy) * 0.06 - Math.abs(cx - 0.5) * 0.02;
      if (score > best.score) best = { x: cx, y: cy, score };
    }
  }
  return { x: Number(best.x.toFixed(4)), y: Number(best.y.toFixed(4)) };
}

function clientToLogical(clientX, clientY) {
  const rect = el.cardCanvas.getBoundingClientRect();
  const { w, h } = getCardLogicalSize(state.meta.orientation);
  return {
    x: ((clientX - rect.left) / rect.width) * w,
    y: ((clientY - rect.top) / rect.height) * h,
  };
}

function hitTestSignature(lx, ly, sig) {
  if (!state.layout) return false;
  const { cx, cy, boxW, boxH, rotDeg } = signatureBoxLogical(sig, state.layout.sigZone);
  const rad = (-rotDeg * Math.PI) / 180;
  const dx = lx - cx;
  const dy = ly - cy;
  const rx = dx * Math.cos(rad) - dy * Math.sin(rad);
  const ry = dx * Math.sin(rad) + dy * Math.cos(rad);
  return Math.abs(rx) <= boxW / 2 + 28 && Math.abs(ry) <= boxH / 2 + 28;
}

function updateCardInteractivityClass() {
  const active = Boolean(state.draft || state.selectedSigId !== null || state.isAdmin);
  el.cardCanvas.classList.toggle('interactive', active);
}

el.cardCanvas.addEventListener('pointerdown', (e) => {
  if (state.view !== 'card' || !state.layout) return;
  const pt = clientToLogical(e.clientX, e.clientY);
  const [zx, zy, zw, zh] = state.layout.sigZone;

  if (state.draft) {
    const hitDraft = hitTestSignature(pt.x, pt.y, state.draft);
    const inZone = pt.x >= zx - 40 && pt.x <= zx + zw + 40 && pt.y >= zy - 40 && pt.y <= zy + zh + 40;
    if (hitDraft || inZone) {
      e.preventDefault();
      el.cardCanvas.setPointerCapture(e.pointerId);
      el.cardCanvas.classList.add('dragging');
      const offsetX = hitDraft ? state.draft.x - (pt.x - zx) / zw : 0;
      const offsetY = hitDraft ? state.draft.y - (pt.y - zy) / zh : 0;
      state.dragging = { mode: 'draft', pointerId: e.pointerId, offsetX, offsetY };
      if (!hitDraft) {
        state.draft.x = clamp((pt.x - zx) / zw, 0.06, 0.94);
        state.draft.y = clamp((pt.y - zy) / zh, 0.08, 0.92);
        renderCard();
      }
    }
    return;
  }

  for (let i = state.signatures.length - 1; i >= 0; i--) {
    const sig = state.signatures[i];
    if (!canEditSig(sig.id)) continue;
    if (hitTestSignature(pt.x, pt.y, sig)) {
      e.preventDefault();
      selectSignatureForEdit(sig.id);
      el.cardCanvas.setPointerCapture(e.pointerId);
      el.cardCanvas.classList.add('dragging');
      state.dragging = {
        mode: 'existing',
        sigId: sig.id,
        pointerId: e.pointerId,
        offsetX: sig.x - (pt.x - zx) / zw,
        offsetY: sig.y - (pt.y - zy) / zh,
      };
      return;
    }
  }
});

el.cardCanvas.addEventListener('pointermove', (e) => {
  if (!state.dragging || state.dragging.pointerId !== e.pointerId || !state.layout) return;
  e.preventDefault();
  const pt = clientToLogical(e.clientX, e.clientY);
  const [zx, zy, zw, zh] = state.layout.sigZone;
  const nx = clamp((pt.x - zx) / zw + state.dragging.offsetX, 0.06, 0.94);
  const ny = clamp((pt.y - zy) / zh + state.dragging.offsetY, 0.08, 0.92);

  if (state.dragging.mode === 'draft' && state.draft) {
    state.draft.x = Number(nx.toFixed(4));
    state.draft.y = Number(ny.toFixed(4));
    renderCard();
  } else if (state.dragging.mode === 'existing') {
    const sig = state.signatures.find((s) => s.id === state.dragging.sigId);
    if (sig) {
      sig.x = Number(nx.toFixed(4));
      sig.y = Number(ny.toFixed(4));
      renderCard();
    }
  }
});

function stopCardDrag(e) {
  if (!state.dragging || state.dragging.pointerId !== e.pointerId) return;
  try {
    el.cardCanvas.releasePointerCapture(e.pointerId);
  } catch {
    // Ignore
  }
  el.cardCanvas.classList.remove('dragging');
  state.dragging = null;
}

el.cardCanvas.addEventListener('pointerup', stopCardDrag);
el.cardCanvas.addEventListener('pointercancel', stopCardDrag);

// --- Signing Modal (Draw & Photo/Drop/Camera) ---
function updatePadNextButton() {
  if (state.modalMode === 'image') {
    el.btnPadNext.disabled = !state.imgUpload.cleanCanvas || !state.imgUpload.hasAnyInk;
  } else {
    el.btnPadNext.disabled = state.pad.strokes.length === 0;
  }
}

function resizePadCanvas() {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = el.padWrap.clientWidth || 540;
  const h = el.padWrap.clientHeight || 220;
  el.padCanvas.width = Math.round(w * dpr);
  el.padCanvas.height = Math.round(h * dpr);
  renderPad();
}

function renderPad() {
  const canvas = el.padCanvas;
  const ctx = canvas.getContext('2d');
  const dpr = canvas.width / (el.padWrap.clientWidth || 1);
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  ctx.save();
  ctx.scale(dpr, dpr);
  const baseW = 3.2 * state.pad.widthFactor;
  for (const stroke of state.pad.strokes) {
    drawVariableStroke(ctx, stroke, state.pad.color, baseW);
  }
  if (state.pad.currentStroke) {
    drawVariableStroke(ctx, state.pad.currentStroke, state.pad.color, baseW);
  }
  ctx.restore();
  const hasInk = state.pad.strokes.length > 0 || (state.pad.currentStroke && state.pad.currentStroke.length > 0);
  el.padPlaceholder.classList.toggle('hidden', hasInk);
  updatePadNextButton();
}

function setModalMode(mode) {
  state.modalMode = mode === 'image' ? 'image' : 'draw';
  const isImg = state.modalMode === 'image';
  el.tabModeDraw.classList.toggle('active', !isImg);
  el.tabModeDraw.setAttribute('aria-selected', String(!isImg));
  el.tabModeImage.classList.toggle('active', isImg);
  el.tabModeImage.setAttribute('aria-selected', String(isImg));
  el.padDrawSection.classList.toggle('hidden', isImg);
  el.padImageSection.classList.toggle('hidden', !isImg);
  el.padModalTitle.textContent = isImg ? t('modal.imgTitle') : t('modal.drawTitle');
  el.padModalSub.textContent = isImg ? t('modal.imgSub') : t('modal.drawSub');
  if (isImg) requestAnimationFrame(() => renderImagePreview());
  else requestAnimationFrame(() => resizePadCanvas());
  updatePadNextButton();
}

function openPadModal(keepState = false, initialMode = 'draw') {
  if (!keepState) {
    state.pad.strokes = [];
    state.pad.currentStroke = null;
    clearUploadedImage();
  }
  el.padModal.classList.remove('hidden');
  setModalMode(initialMode);
}

function closePadModal() {
  state.pad.drawing = false;
  state.pad.currentStroke = null;
  el.padModal.classList.add('hidden');
}

el.tabModeDraw.addEventListener('click', () => setModalMode('draw'));
el.tabModeImage.addEventListener('click', () => setModalMode('image'));
el.btnClosePad.addEventListener('click', closePadModal);
el.btnPadCancel.addEventListener('click', closePadModal);

function padPointFromEvent(e) {
  const rect = el.padCanvas.getBoundingClientRect();
  return {
    x: e.clientX - rect.left,
    y: e.clientY - rect.top,
    pressure: e.pressure && e.pressure > 0 && e.pointerType === 'pen' ? e.pressure : null,
    t: performance.now(),
  };
}

el.padCanvas.addEventListener('pointerdown', (e) => {
  e.preventDefault();
  el.padCanvas.setPointerCapture(e.pointerId);
  const pt = padPointFromEvent(e);
  state.pad.drawing = true;
  state.pad.pointerId = e.pointerId;
  const w0 = pt.pressure ? clamp(0.45 + pt.pressure * 1.15, 0.45, 1.55) : 1.05;
  state.pad.currentStroke = [[pt.x, pt.y, w0]];
  state.pad.lastPt = pt;
  state.pad.lastTime = pt.t;
  state.pad.lastWidth = w0;
  renderPad();
});

el.padCanvas.addEventListener('pointermove', (e) => {
  if (!state.pad.drawing || e.pointerId !== state.pad.pointerId) return;
  e.preventDefault();
  const events = typeof e.getCoalescedEvents === 'function' ? e.getCoalescedEvents() : [e];
  for (const ev of events) {
    const pt = padPointFromEvent(ev);
    const prev = state.pad.lastPt;
    const dist = Math.hypot(pt.x - prev.x, pt.y - prev.y);
    if (dist < 1.6) continue;
    const dt = Math.max(1, pt.t - state.pad.lastTime);
    const velocity = dist / dt;
    const targetW = pt.pressure !== null
      ? clamp(0.4 + pt.pressure * 1.2, 0.4, 1.6)
      : clamp(1.32 - velocity * 0.42, 0.55, 1.32);
    const smoothW = state.pad.lastWidth * 0.68 + targetW * 0.32;
    state.pad.currentStroke.push([pt.x, pt.y, Number(smoothW.toFixed(3))]);
    state.pad.lastPt = pt;
    state.pad.lastTime = pt.t;
    state.pad.lastWidth = smoothW;
  }
  renderPad();
});

function finishPadStroke(e) {
  if (!state.pad.drawing || e.pointerId !== state.pad.pointerId) return;
  try { el.padCanvas.releasePointerCapture(e.pointerId); } catch {}
  if (state.pad.currentStroke && state.pad.currentStroke.length > 0) {
    state.pad.strokes.push(state.pad.currentStroke);
  }
  state.pad.currentStroke = null;
  state.pad.drawing = false;
  state.pad.pointerId = null;
  renderPad();
}

el.padCanvas.addEventListener('pointerup', finishPadStroke);
el.padCanvas.addEventListener('pointercancel', finishPadStroke);

document.querySelectorAll('.ink-dot').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.ink-dot').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.pad.color = btn.dataset.color;
    renderPad();
  });
});

document.querySelectorAll('.width-pills .pill').forEach((btn) => {
  btn.addEventListener('click', () => {
    document.querySelectorAll('.width-pills .pill').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    state.pad.widthFactor = Number(btn.dataset.width) || 1.0;
    renderPad();
  });
});

el.btnPadUndo.addEventListener('click', () => { state.pad.strokes.pop(); renderPad(); });
el.btnPadClear.addEventListener('click', () => { state.pad.strokes = []; state.pad.currentStroke = null; renderPad(); });

// --- Image Signature Upload, Pan, Zoom & Auto-Center ---
function setImgStatus(msg) {
  el.imgStatusMsg.textContent = msg || '';
  el.imgStatusMsg.classList.toggle('hidden', !msg);
}

function syncImgControlsUI() {
  const hasSrc = Boolean(state.imgUpload.sourceImg);
  el.imgDropzone.classList.toggle('has-image', hasSrc);
  el.imgDropzoneEmpty.classList.toggle('hidden', hasSrc);
  el.imgPreviewWrap.classList.toggle('hidden', !hasSrc);
  el.imgControls.classList.toggle('hidden', !hasSrc);
  el.imgRemoveBg.checked = state.imgUpload.removeBg;
  el.imgThreshold.value = String(state.imgUpload.threshold);
  el.imgThresholdGroup.classList.toggle('hidden', !state.imgUpload.removeBg);
  el.imgZoom.value = String(Number(state.imgUpload.zoom || 1).toFixed(2));
  document.querySelectorAll('.img-ink-dot').forEach((btn) => {
    btn.classList.toggle('active', btn.dataset.imgColor === state.imgUpload.color);
  });
}

function clearUploadedImage() {
  state.imgUpload.sourceImg = null;
  state.imgUpload.cleanCanvas = null;
  state.imgUpload.quarterTurns = 0;
  state.imgUpload.cx = 0.5;
  state.imgUpload.cy = 0.5;
  state.imgUpload.zoom = 1.0;
  state.imgUpload.hasAnyInk = false;
  setImgStatus('');
  syncImgControlsUI();
  updatePadNextButton();
}

function getPreviewMetrics() {
  const src = state.imgUpload.cleanCanvas;
  if (!src) return null;
  const frameW = el.imgPreviewWrap.clientWidth || 540;
  const frameH = el.imgPreviewWrap.clientHeight || 220;
  const srcW = src.width || 1;
  const srcH = src.height || 1;
  const baseScale = Math.min(frameW / srcW, frameH / srcH);
  const drawScale = baseScale * clamp(state.imgUpload.zoom || 1, 0.5, 8.0);
  return { frameW, frameH, srcW, srcH, baseScale, drawScale };
}

function renderImagePreview() {
  const canvas = el.imgPreviewCanvas;
  if (!canvas || !state.imgUpload.sourceImg) return;
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = el.imgPreviewWrap.clientWidth || 540;
  const h = el.imgPreviewWrap.clientHeight || 220;
  if (canvas.width !== Math.round(w * dpr) || canvas.height !== Math.round(h * dpr)) {
    canvas.width = Math.round(w * dpr);
    canvas.height = Math.round(h * dpr);
  }
  const ctx = canvas.getContext('2d');
  ctx.clearRect(0, 0, canvas.width, canvas.height);
  const m = getPreviewMetrics();
  if (!m) return;
  const dw = m.srcW * m.drawScale;
  const dh = m.srcH * m.drawScale;
  const dx = m.frameW / 2 - state.imgUpload.cx * dw;
  const dy = m.frameH / 2 - state.imgUpload.cy * dh;
  ctx.save();
  ctx.scale(dpr, dpr);
  ctx.imageSmoothingEnabled = true;
  ctx.imageSmoothingQuality = 'high';
  ctx.drawImage(state.imgUpload.cleanCanvas, dx, dy, dw, dh);
  ctx.restore();
}

function autoCenterFrame() {
  const clean = state.imgUpload.cleanCanvas;
  if (!clean) return;
  const bbox = findSmartSignatureBounds(clean);
  if (!bbox) {
    state.imgUpload.cx = 0.5;
    state.imgUpload.cy = 0.5;
    state.imgUpload.zoom = 1.0;
    syncImgControlsUI();
    renderImagePreview();
    return;
  }
  const frameW = el.imgPreviewWrap.clientWidth || 540;
  const frameH = el.imgPreviewWrap.clientHeight || 220;
  const srcW = clean.width || 1;
  const srcH = clean.height || 1;
  const baseScale = Math.min(frameW / srcW, frameH / srcH);
  const bw = Math.max(8, bbox.maxX - bbox.minX + 1);
  const bh = Math.max(8, bbox.maxY - bbox.minY + 1);
  state.imgUpload.cx = (bbox.minX + bbox.maxX + 1) / (2 * srcW);
  state.imgUpload.cy = (bbox.minY + bbox.maxY + 1) / (2 * srcH);
  const targetScale = Math.min((frameW * 0.78) / bw, (frameH * 0.74) / bh);
  state.imgUpload.zoom = Number(clamp(targetScale / Math.max(1e-6, baseScale), 0.75, 8.0).toFixed(2));
  syncImgControlsUI();
  renderImagePreview();
}

function processUploadedImage(autoFrame = false) {
  if (!state.imgUpload.sourceImg) {
    state.imgUpload.cleanCanvas = null;
    state.imgUpload.hasAnyInk = false;
    updatePadNextButton();
    return;
  }
  const { canvas, hasAnyInk } = buildCleanSignatureCanvas(state.imgUpload.sourceImg, {
    quarterTurns: state.imgUpload.quarterTurns,
    removeBg: state.imgUpload.removeBg,
    threshold: state.imgUpload.threshold,
    color: state.imgUpload.color,
  });
  state.imgUpload.cleanCanvas = canvas;
  state.imgUpload.hasAnyInk = hasAnyInk;
  if (!hasAnyInk) {
    setImgStatus(t('modal.noInk'));
    renderImagePreview();
    updatePadNextButton();
    return;
  }
  setImgStatus('');
  if (autoFrame) autoCenterFrame();
  else renderImagePreview();
  updatePadNextButton();
}

function scheduleProcessUploadedImage() {
  if (state.imgUpload.rafId) cancelAnimationFrame(state.imgUpload.rafId);
  state.imgUpload.rafId = requestAnimationFrame(() => {
    state.imgUpload.rafId = null;
    processUploadedImage(false);
  });
}

async function loadSignatureImageFile(file) {
  if (!file) return;
  if (!isImageFile(file)) {
    showToast(t('toast.badFile'));
    return;
  }
  if (file.size > 20 * 1024 * 1024) {
    showToast(t('toast.tooBig'));
    return;
  }
  setImgStatus('');
  try {
    const srcCanvas = await decodeImageFileToCanvas(file);
    state.imgUpload.sourceImg = srcCanvas;
    state.imgUpload.quarterTurns = 0;
    const hasAlpha = detectCanvasTransparency(srcCanvas);
    state.imgUpload.removeBg = !hasAlpha;
    state.imgUpload.threshold = 48;
    state.imgUpload.color = hasAlpha ? 'original' : '#1D232A';
    syncImgControlsUI();
    processUploadedImage(true);
  } catch (err) {
    setImgStatus(err.message || t('toast.badFile'));
  }
}

function handlePickedOrCapturedFile(file) {
  if (!file) return;
  if (el.padModal.classList.contains('hidden')) {
    state.selectedSigId = null;
    openPadModal(false, 'image');
  } else {
    setModalMode('image');
  }
  loadSignatureImageFile(file);
}

el.imgDropzone.addEventListener('click', (e) => {
  if (e.target.closest('button') || state.imgUpload.sourceImg) return;
  el.imgFileInput.click();
});
el.btnImgCamera.addEventListener('click', (e) => { e.stopPropagation(); el.imgCameraInput.click(); });
el.btnImgBrowse.addEventListener('click', (e) => { e.stopPropagation(); el.imgFileInput.click(); });
el.btnImgRetake.addEventListener('click', (e) => { e.stopPropagation(); el.imgCameraInput.click(); });
el.btnImgChange.addEventListener('click', (e) => { e.stopPropagation(); el.imgFileInput.click(); });
el.btnImgClear.addEventListener('click', clearUploadedImage);
el.btnImgCenter.addEventListener('click', autoCenterFrame);
el.btnImgRotate.addEventListener('click', () => {
  if (!state.imgUpload.sourceImg) return;
  state.imgUpload.quarterTurns = (state.imgUpload.quarterTurns + 1) % 4;
  processUploadedImage(true);
});

el.imgFileInput.addEventListener('change', () => {
  const f = el.imgFileInput.files && el.imgFileInput.files[0];
  el.imgFileInput.value = '';
  if (f) handlePickedOrCapturedFile(f);
});
el.imgCameraInput.addEventListener('change', () => {
  const f = el.imgCameraInput.files && el.imgCameraInput.files[0];
  el.imgCameraInput.value = '';
  if (f) handlePickedOrCapturedFile(f);
});

document.querySelectorAll('.img-ink-dot').forEach((btn) => {
  btn.addEventListener('click', () => {
    state.imgUpload.color = btn.dataset.imgColor || '#1D232A';
    syncImgControlsUI();
    scheduleProcessUploadedImage();
  });
});
el.imgRemoveBg.addEventListener('change', () => {
  state.imgUpload.removeBg = el.imgRemoveBg.checked;
  syncImgControlsUI();
  scheduleProcessUploadedImage();
});
el.imgThreshold.addEventListener('input', () => {
  state.imgUpload.threshold = Number(el.imgThreshold.value) || 48;
  scheduleProcessUploadedImage();
});
el.imgZoom.addEventListener('input', () => {
  state.imgUpload.zoom = clamp(Number(el.imgZoom.value) || 1, 0.5, 8.0);
  renderImagePreview();
});

// Pan + 2-finger pinch + wheel on preview frame
const previewPointers = new Map();
let pinchDist = 0;
let pinchMid = null;
function twoPtrInfo() {
  const pts = Array.from(previewPointers.values());
  if (pts.length < 2) return null;
  return {
    dist: Math.max(1, Math.hypot(pts[1].x - pts[0].x, pts[1].y - pts[0].y)),
    mid: { x: (pts[0].x + pts[1].x) * 0.5, y: (pts[0].y + pts[1].y) * 0.5 },
  };
}

el.imgPreviewWrap.addEventListener('pointerdown', (e) => {
  if (!state.imgUpload.cleanCanvas) return;
  e.preventDefault();
  try { el.imgPreviewWrap.setPointerCapture(e.pointerId); } catch {}
  previewPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
  el.imgPreviewWrap.classList.add('dragging');
  if (previewPointers.size === 2) {
    const info = twoPtrInfo();
    pinchDist = info.dist;
    pinchMid = info.mid;
  }
});

el.imgPreviewWrap.addEventListener('pointermove', (e) => {
  if (!previewPointers.has(e.pointerId) || !state.imgUpload.cleanCanvas) return;
  e.preventDefault();
  const prev = previewPointers.get(e.pointerId);
  const m = getPreviewMetrics();
  if (!m) return;
  if (previewPointers.size === 1) {
    const dx = e.clientX - prev.x;
    const dy = e.clientY - prev.y;
    previewPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    state.imgUpload.cx = clamp(state.imgUpload.cx - dx / Math.max(1, m.srcW * m.drawScale), -0.15, 1.15);
    state.imgUpload.cy = clamp(state.imgUpload.cy - dy / Math.max(1, m.srcH * m.drawScale), -0.15, 1.15);
    renderImagePreview();
  } else {
    previewPointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    const info = twoPtrInfo();
    if (info && pinchDist > 0 && pinchMid) {
      state.imgUpload.zoom = Number(clamp(state.imgUpload.zoom * (info.dist / pinchDist), 0.5, 8.0).toFixed(3));
      const nm = getPreviewMetrics();
      state.imgUpload.cx = clamp(state.imgUpload.cx - (info.mid.x - pinchMid.x) / Math.max(1, nm.srcW * nm.drawScale), -0.15, 1.15);
      state.imgUpload.cy = clamp(state.imgUpload.cy - (info.mid.y - pinchMid.y) / Math.max(1, nm.srcH * nm.drawScale), -0.15, 1.15);
      pinchDist = info.dist;
      pinchMid = info.mid;
      el.imgZoom.value = String(Number(state.imgUpload.zoom).toFixed(2));
      renderImagePreview();
    }
  }
});

function releasePreviewPtr(e) {
  if (!previewPointers.has(e.pointerId)) return;
  previewPointers.delete(e.pointerId);
  try { el.imgPreviewWrap.releasePointerCapture(e.pointerId); } catch {}
  if (previewPointers.size < 2) { pinchDist = 0; pinchMid = null; }
  if (previewPointers.size === 0) el.imgPreviewWrap.classList.remove('dragging');
}
el.imgPreviewWrap.addEventListener('pointerup', releasePreviewPtr);
el.imgPreviewWrap.addEventListener('pointercancel', releasePreviewPtr);
el.imgPreviewWrap.addEventListener('wheel', (e) => {
  if (!state.imgUpload.cleanCanvas) return;
  e.preventDefault();
  state.imgUpload.zoom = Number(clamp(state.imgUpload.zoom * Math.exp(-e.deltaY * 0.0022), 0.5, 8.0).toFixed(3));
  el.imgZoom.value = String(Number(state.imgUpload.zoom).toFixed(2));
  renderImagePreview();
}, { passive: false });

// Full-page drop & paste for signature images (in card view)
let pageDragDepth = 0;
function canAcceptDrop() {
  return state.view === 'card' && Boolean(state.isOpen || state.isAdmin);
}
function hasFiles(e) {
  return Boolean(e.dataTransfer && e.dataTransfer.types && Array.from(e.dataTransfer.types).includes('Files'));
}

window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e) || !canAcceptDrop()) return;
  e.preventDefault();
  pageDragDepth += 1;
  el.pageDropOverlay.classList.remove('hidden');
});
window.addEventListener('dragover', (e) => {
  if (!hasFiles(e) || !canAcceptDrop()) return;
  e.preventDefault();
});
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  pageDragDepth = Math.max(0, pageDragDepth - 1);
  if (pageDragDepth === 0) el.pageDropOverlay.classList.add('hidden');
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  pageDragDepth = 0;
  el.pageDropOverlay.classList.add('hidden');
  if (!canAcceptDrop()) return;
  const files = Array.from((e.dataTransfer && e.dataTransfer.files) || []);
  const file = files.find(isImageFile) || files[0];
  if (file) handlePickedOrCapturedFile(file);
});
window.addEventListener('paste', (e) => {
  if (!canAcceptDrop()) return;
  const items = Array.from((e.clipboardData && e.clipboardData.items) || []);
  const imgItem = items.find((it) => it.kind === 'file' && it.type.startsWith('image/'));
  if (!imgItem) return;
  const file = imgItem.getAsFile();
  if (file) {
    e.preventDefault();
    handlePickedOrCapturedFile(file);
  }
});

// Normalize strokes & place draft onto card
function normalizePadStrokes() {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const stroke of state.pad.strokes) {
    for (const [x, y] of stroke) {
      if (x < minX) minX = x;
      if (y < minY) minY = y;
      if (x > maxX) maxX = x;
      if (y > maxY) maxY = y;
    }
  }
  const rawW = Math.max(12, maxX - minX);
  const rawH = Math.max(12, maxY - minY);
  const pad = Math.max(4, Math.min(rawW, rawH) * 0.06);
  minX -= pad;
  minY -= pad;
  const boxW = rawW + pad * 2;
  const boxH = rawH + pad * 2;
  const aspectRatio = clamp(boxW / boxH, 0.5, 9.0);
  const strokes = state.pad.strokes.map((s) =>
    s.map(([x, y, w]) => [
      Number(((x - minX) / boxW).toFixed(4)),
      Number(((y - minY) / boxH).toFixed(4)),
      Number((w ?? 1.0).toFixed(3)),
    ])
  );
  return { strokes, aspectRatio: Number(aspectRatio.toFixed(3)) };
}

el.btnPadNext.addEventListener('click', () => {
  state.selectedSigId = null;
  if (state.modalMode === 'image') {
    if (!state.imgUpload.cleanCanvas) return;
    const exported = exportFramedSignature(state.imgUpload.cleanCanvas, {
      frameW: el.imgPreviewWrap.clientWidth || 540,
      frameH: el.imgPreviewWrap.clientHeight || 220,
      cx: state.imgUpload.cx,
      cy: state.imgUpload.cy,
      zoom: state.imgUpload.zoom,
    });
    if (!exported) {
      setImgStatus(t('modal.emptyFrame'));
      return;
    }
    const defaultScale = clamp(0.16 + exported.aspectRatio * 0.025, 0.16, 0.28);
    const spot = findOpenSpot(exported.aspectRatio, defaultScale);
    state.draft = {
      kind: 'image',
      strokes: [],
      png_b64: exported.dataUrl,
      _img: exported.canvas,
      aspect_ratio: exported.aspectRatio,
      x: spot.x,
      y: spot.y,
      scale: Number(defaultScale.toFixed(3)),
      rotation: 0,
      color: state.imgUpload.color === 'original' ? '#1D232A' : state.imgUpload.color,
      stroke_width: 1.0,
      signer_name: el.padSignerName.value.trim(),
    };
  } else {
    if (!state.pad.strokes.length) return;
    const { strokes, aspectRatio } = normalizePadStrokes();
    const defaultScale = clamp(0.16 + aspectRatio * 0.025, 0.16, 0.27);
    const spot = findOpenSpot(aspectRatio, defaultScale);
    state.draft = {
      kind: 'strokes',
      strokes,
      aspect_ratio: aspectRatio,
      x: spot.x,
      y: spot.y,
      scale: Number(defaultScale.toFixed(3)),
      rotation: 0,
      color: state.pad.color,
      stroke_width: state.pad.widthFactor,
      signer_name: el.padSignerName.value.trim(),
    };
  }
  closePadModal();
  enterPlacementUI('new');
  renderCard();
  el.placementBar.scrollIntoView({ behavior: 'smooth', block: 'end' });
});

// --- Placement / Edit Mode ---
function enterPlacementUI(mode) {
  el.placementBar.classList.remove('hidden');
  el.placementHint.classList.remove('hidden');
  el.signerCtaBar.classList.add('hidden');
  el.placementNewActions.classList.toggle('hidden', mode !== 'new');
  el.placementEditActions.classList.toggle('hidden', mode !== 'edit');

  if (mode === 'new') {
    el.btnRedraw.textContent =
      state.draft && state.draft.kind === 'image' ? t('place.editImage') : t('place.redraw');
  }
  const target = mode === 'new' ? state.draft : state.signatures.find((s) => s.id === state.selectedSigId);
  if (target) {
    el.placeScale.value = String(target.scale);
    el.placeRotation.value = String(target.rotation || 0);
  }
  el.placementHint.textContent = mode === 'new' ? t('place.hintNew') : t('place.hintEdit');
  updateCardInteractivityClass();
}

function exitPlacementUI() {
  state.draft = null;
  state.selectedSigId = null;
  el.placementBar.classList.add('hidden');
  el.placementHint.classList.add('hidden');
  updateCardControlsVisibility();
  updateAdminSigSelection();
  updateCardInteractivityClass();
  renderCard();
}

function selectSignatureForEdit(sigId) {
  state.draft = null;
  state.selectedSigId = sigId;
  enterPlacementUI('edit');
  updateAdminSigSelection();
  renderCard();
}

el.placeScale.addEventListener('input', () => {
  const val = Number(el.placeScale.value);
  const target = state.draft || state.signatures.find((s) => s.id === state.selectedSigId);
  if (target) { target.scale = val; renderCard(); }
});
el.placeRotation.addEventListener('input', () => {
  const val = Number(el.placeRotation.value);
  const target = state.draft || state.signatures.find((s) => s.id === state.selectedSigId);
  if (target) { target.rotation = val; renderCard(); }
});

el.btnRedraw.addEventListener('click', () => {
  const wasImage = Boolean(state.draft && state.draft.kind === 'image');
  state.draft = null;
  el.placementBar.classList.add('hidden');
  el.placementHint.classList.add('hidden');
  renderCard();
  openPadModal(true, wasImage ? 'image' : 'draw');
});

el.btnCancelPlace.addEventListener('click', exitPlacementUI);
el.btnDoneEdit.addEventListener('click', async () => {
  await loadEncryptedCard();
  exitPlacementUI();
});

function serializeSigPayload(sig) {
  return {
    kind: sig.kind || 'strokes',
    strokes: sig.strokes || [],
    png_b64: sig.png_b64 || undefined,
    aspect_ratio: sig.aspect_ratio,
    x: sig.x,
    y: sig.y,
    scale: sig.scale,
    rotation: sig.rotation || 0,
    color: sig.color || '#1D232A',
    stroke_width: sig.stroke_width || 1.0,
    signer_name: sig.signer_name || '',
  };
}

el.btnSaveSig.addEventListener('click', async () => {
  if (!state.draft || !state.cryptoKey) return;
  el.btnSaveSig.disabled = true;
  try {
    const editToken = randomToken(24);
    const editHash = await sha256Hex(editToken);
    const cipher = await encryptJson(state.cryptoKey, serializeSigPayload(state.draft));
    const res = await api.createSignature(state.cardId, cipher, editHash, state.adminToken);
    const saved = {
      ...state.draft,
      id: res.signature.id,
      created_at: res.signature.created_at,
    };
    state.signatures.push(saved);
    saveEditToken(state.cardId, saved.id, editToken);
    el.padSignerName.value = '';
    state.pad.strokes = [];
    clearUploadedImage();
    exitPlacementUI();
    updateCountersAndAdminList();
    showToast(t('toast.savedSig'));
  } catch (err) {
    showToast(err.message);
  } finally {
    el.btnSaveSig.disabled = false;
  }
});

el.btnSaveEdit.addEventListener('click', async () => {
  const sig = state.signatures.find((s) => s.id === state.selectedSigId);
  if (!sig || !state.cryptoKey) return;
  el.btnSaveEdit.disabled = true;
  try {
    const cipher = await encryptJson(state.cryptoKey, serializeSigPayload(sig));
    await api.patchSignature(state.cardId, sig.id, cipher, {
      adminToken: state.adminToken,
      editToken: state.editTokens[String(sig.id)] || '',
    });
    exitPlacementUI();
    updateCountersAndAdminList();
    showToast(t('toast.savedEdit'));
  } catch (err) {
    showToast(err.message);
  } finally {
    el.btnSaveEdit.disabled = false;
  }
});

async function deleteSignatureById(sigId) {
  if (!window.confirm(t('admin.confirmDeleteSig'))) return;
  try {
    await api.deleteSignature(state.cardId, sigId, {
      adminToken: state.adminToken,
      editToken: state.editTokens[String(sigId)] || '',
    });
    state.signatures = state.signatures.filter((s) => s.id !== sigId);
    removeEditToken(state.cardId, sigId);
    if (state.selectedSigId === sigId) exitPlacementUI();
    else renderCard();
    updateCountersAndAdminList();
    showToast(t('toast.deletedSig'));
  } catch (err) {
    showToast(err.message);
  }
}

el.btnDeleteSelected.addEventListener('click', () => {
  if (state.selectedSigId !== null) deleteSignatureById(state.selectedSigId);
});

// Sign CTAs
function startSigning(mode = 'draw') {
  if (!state.isOpen && !state.isAdmin) {
    showToast(t('toast.closed'));
    return;
  }
  state.selectedSigId = null;
  openPadModal(false, mode);
}

el.btnSignTop.addEventListener('click', () => startSigning('draw'));
el.btnSignBottom.addEventListener('click', () => startSigning('draw'));
el.btnUploadBottom.addEventListener('click', () => startSigning('image'));
el.btnCameraBottom.addEventListener('click', () => {
  if (!state.isOpen && !state.isAdmin) {
    showToast(t('toast.closed'));
    return;
  }
  el.imgCameraInput.click();
});

// --- Organizer Panel ---
function getShareAndAdminLinks() {
  const originBase = `${window.location.origin}${BASE_PATH}`;
  return buildCardLinks(originBase, state.cardId, state.keyB64Url, state.adminToken);
}

function setupAdminPanel() {
  if (!state.isAdmin) return;
  el.adminPanel.classList.remove('hidden');
  const { shareUrl } = getShareAndAdminLinks();
  el.shareUrlInput.value = shareUrl;
  syncAdminInputs();
  renderThemeDots(el.adminThemes, () => renderCard());
  updateExpiryText();
  updateCountersAndAdminList();
}

function syncAdminInputs() {
  el.aOrientation.value = state.meta.orientation || 'portrait';
  el.aPhotoStyle.value = state.meta.photo_style || 'framed';
  el.aHeading.value = state.meta.heading || '';
  el.aSubtitle.value = state.meta.subtitle || '';
  el.aBody.value = state.meta.body || '';
  el.aTextScale.value = state.meta.text_scale || 'normal';
  el.aBodyItalic.checked = Boolean(state.meta.body_italic);
  el.aIsOpen.checked = Boolean(state.isOpen);

  const hasPhoto = Boolean(state.coverImg);
  el.btnAPhoto.textContent = hasPhoto ? t('builder.changePhoto') : t('builder.addPhoto');
  el.btnAPhotoRemove.classList.toggle('hidden', !hasPhoto);
  el.aPhotoStyle.classList.toggle('hidden', !hasPhoto);
}

function updateExpiryText() {
  if (!state.expiresAt) return;
  const ms = new Date(state.expiresAt).getTime() - Date.now();
  const days = Math.max(1, Math.ceil(ms / 86400000));
  el.adminExpiryText.textContent = t('admin.expiresIn', { days });
}

[el.aHeading, el.aSubtitle, el.aBody, el.aOrientation, el.aPhotoStyle, el.aTextScale, el.aBodyItalic].forEach((inp) => {
  const handler = () => {
    state.meta.heading = el.aHeading.value;
    state.meta.subtitle = el.aSubtitle.value;
    state.meta.body = el.aBody.value;
    state.meta.orientation = el.aOrientation.value;
    state.meta.photo_style = el.aPhotoStyle.value;
    state.meta.text_scale = el.aTextScale.value;
    state.meta.body_italic = el.aBodyItalic.checked;
    el.topbarTitle.textContent = (state.meta.heading || t('brand')).trim();
    renderCard();
  };
  inp.addEventListener('input', handler);
  inp.addEventListener('change', handler);
});

el.btnAPhoto.addEventListener('click', () => el.aPhotoInput.click());
el.aPhotoInput.addEventListener('change', async () => {
  const file = el.aPhotoInput.files && el.aPhotoInput.files[0];
  el.aPhotoInput.value = '';
  if (!file) return;
  try {
    const { canvas, bytes } = await compressCoverPhotoToJpegBytes(file);
    const enc = await encryptBytes(state.cryptoKey, bytes);
    await api.putCover(state.cardId, state.adminToken, enc);
    state.coverImg = canvas;
    syncAdminInputs();
    renderCard();
    showToast(t('toast.savedCard'));
  } catch (err) {
    showToast(err.message);
  }
});

el.btnAPhotoRemove.addEventListener('click', async () => {
  try {
    await api.deleteCover(state.cardId, state.adminToken);
    state.coverImg = null;
    syncAdminInputs();
    renderCard();
    showToast(t('toast.savedCard'));
  } catch (err) {
    showToast(err.message);
  }
});

el.settingsForm.addEventListener('submit', async (e) => {
  e.preventDefault();
  el.btnSaveSettings.disabled = true;
  try {
    const metaCipher = await encryptJson(state.cryptoKey, state.meta);
    const res = await api.patchCard(state.cardId, state.adminToken, {
      meta_cipher: metaCipher,
      is_open: el.aIsOpen.checked,
    });
    state.isOpen = Boolean(res.card.is_open);
    updateCardControlsVisibility();
    renderCard();
    showToast(t('toast.savedCard'));
  } catch (err) {
    showToast(err.message);
  } finally {
    el.btnSaveSettings.disabled = false;
  }
});

el.btnCopyLink.addEventListener('click', () => {
  copyText(el.shareUrlInput.value, t('toast.copiedLink'));
});
el.btnCopyInvite.addEventListener('click', () => {
  const msg = t('invite.template', {
    title: (state.meta.heading || t('brand')).trim(),
    url: el.shareUrlInput.value,
  });
  copyText(msg, t('toast.copiedInvite'));
});
el.btnShowQr.addEventListener('click', () => {
  renderQrCanvas(el.shareQrCanvas, el.shareUrlInput.value, { size: 240 });
  el.qrModal.classList.remove('hidden');
});
el.btnCloseQr.addEventListener('click', () => el.qrModal.classList.add('hidden'));
el.btnShareDlQr.addEventListener('click', () => {
  triggerDownload(el.shareQrCanvas.toDataURL('image/png'), 'sign-it-together-qr.png');
});

el.btnAdminSlip.addEventListener('click', () => {
  const { shareUrl, adminUrl } = getShareAndAdminLinks();
  downloadBackupSlip(state.meta.heading, shareUrl, adminUrl);
});

el.btnDeleteCard.addEventListener('click', async () => {
  if (!window.confirm(t('admin.confirmDeleteCard'))) return;
  try {
    await api.deleteCard(state.cardId, state.adminToken);
    removeRecentCard(state.cardId);
    showToast(t('toast.deletedCard'));
    setTimeout(() => window.location.assign(`${BASE_PATH}/`), 700);
  } catch (err) {
    showToast(err.message);
  }
});

// Client-side Auto-Arrange (re-encrypts all signatures locally & batch updates!)
el.btnAutoLayout.addEventListener('click', async () => {
  const n = state.signatures.length;
  if (!n || !window.confirm(t('admin.confirmAutoLayout'))) return;
  el.btnAutoLayout.disabled = true;
  try {
    const cols = Math.max(1, Math.min(5, Math.ceil(Math.sqrt(n * 1.45))));
    const rows = Math.ceil(n / cols);
    const baseScale = Math.min(0.24, Math.max(0.13, 0.78 / cols));

    const batchItems = [];
    for (let idx = 0; idx < n; idx++) {
      const sig = state.signatures[idx];
      const row = Math.floor(idx / cols);
      const inRow = Math.min(cols, n - row * cols);
      const col = idx % cols;
      let nx = 0.5;
      if (inRow === 2) nx = col === 0 ? 0.30 : 0.70;
      else if (inRow === 3) nx = [0.22, 0.50, 0.78][col];
      else if (inRow > 3) nx = 0.12 + (col / (inRow - 1)) * 0.76;
      const ny = rows === 1 ? 0.44 : 0.16 + (row / (rows - 1)) * 0.68;
      const tilt = Number((((idx % 5) - 2) * 0.7).toFixed(1));

      sig.x = Number(nx.toFixed(4));
      sig.y = Number(ny.toFixed(4));
      sig.scale = Number(baseScale.toFixed(3));
      sig.rotation = tilt;

      const cipher = await encryptJson(state.cryptoKey, serializeSigPayload(sig));
      batchItems.push({ id: sig.id, payload_cipher: cipher });
    }
    await api.batchSignatures(state.cardId, state.adminToken, batchItems);
    renderCard();
    showToast(t('toast.arranged'));
  } catch (err) {
    showToast(err.message);
  } finally {
    el.btnAutoLayout.disabled = false;
  }
});

// --- 100% Client-Side 300 DPI PNG & PDF Exports ---
function exportBaseFilename() {
  return (
    (state.meta.heading || 'sign-it-together')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 40) || 'card'
  );
}

function renderExportCanvas(size = 'a4', transparentOnly = false) {
  const { w, h } = getPrintPixelSize(size, state.meta.orientation);
  const c = document.createElement('canvas');
  c.width = w;
  c.height = h;
  const ctx = c.getContext('2d');
  renderCardToContext(ctx, w, h, state.meta, {
    photoImg: state.coverImg,
    signatures: state.signatures,
    transparentOnly,
    getDrawable: (sig) => sig._img || null,
  });
  return c;
}

async function handleExportPdf(size = 'a4', twoPage = false) {
  const ptBase = PAGE_SIZES_PT[size] || PAGE_SIZES_PT.a4;
  const isLand = state.meta.orientation === 'landscape';
  const pageW = isLand ? ptBase.h : ptBase.w;
  const pageH = isLand ? ptBase.w : ptBase.h;

  const canvases = twoPage
    ? renderTwoPagePrintCanvases(state.meta, {
        size,
        photoImg: state.coverImg,
        signatures: state.signatures,
        getDrawable: (sig) => sig._img || null,
      })
    : [renderExportCanvas(size, false)];

  const blob = await buildPdfFromCanvases(
    canvases.map((canvas) => ({ canvas, pageW, pageH }))
  );
  const suffix = twoPage ? `${size}-2pages` : size;
  triggerDownload(blob, `${exportBaseFilename()}-${suffix}.pdf`);
  showToast(t('toast.exported'));
}

async function handleExportPng(size = 'a4', transparentOnly = false) {
  const canvas = renderExportCanvas(size, transparentOnly);
  const blob = await new Promise((resolve) => canvas.toBlob(resolve, 'image/png'));
  const suffix = transparentOnly ? 'signatures-only' : `${size}-300dpi`;
  triggerDownload(blob, `${exportBaseFilename()}-${suffix}.png`);
  showToast(t('toast.exported'));
}

el.dlPdfA4.addEventListener('click', () => handleExportPdf('a4', false));
el.dlPdfA5.addEventListener('click', () => handleExportPdf('a5', false));
el.dlPdf2p.addEventListener('click', () => handleExportPdf('a4', true));
el.dlPngA4.addEventListener('click', () => handleExportPng('a4', false));
el.dlPngTrans.addEventListener('click', () => handleExportPng('a4', true));

// --- Counters, Thumbnails & Visibility ---
function renderSignatureThumb(canvas, sig) {
  const dpr = Math.min(window.devicePixelRatio || 1, 2);
  const w = 82;
  const h = 36;
  canvas.width = w * dpr;
  canvas.height = h * dpr;
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  ctx.clearRect(0, 0, w, h);

  const aspect = sig.aspect_ratio || 2.5;
  let dw = w - 10;
  let dh = dw / aspect;
  if (dh > h - 8) {
    dh = h - 8;
    dw = dh * aspect;
  }
  const ox = (w - dw) / 2;
  const oy = (h - dh) / 2;

  if (sig.kind === 'image' && sig._img) {
    ctx.drawImage(sig._img, ox, oy, dw, dh);
    return;
  }
  for (const stroke of sig.strokes || []) {
    const pts = stroke.map((p) => [ox + p[0] * dw, oy + p[1] * dh, p[2] ?? 1.0]);
    drawVariableStroke(ctx, pts, sig.color || '#1D232A', 1.4);
  }
}

function updateAdminSigSelection() {
  if (!el.adminSigList) return;
  el.adminSigList.querySelectorAll('.sig-item').forEach((li) => {
    li.classList.toggle('selected', Number(li.dataset.id) === state.selectedSigId);
  });
}

function updateCountersAndAdminList() {
  if (state.view !== 'card') return;
  const n = state.signatures.length;
  el.sigCountBadge.textContent = n === 1 ? t('card.sigCountOne') : t('card.sigCountMany', { count: n });
  el.adminSigsHeading.textContent = t('admin.sigsHeading', { count: n });

  const hasOwn = state.signatures.some((s) => Boolean(state.editTokens[String(s.id)]));
  el.signerHint.textContent =
    hasOwn && !state.isAdmin && state.isOpen ? t('card.hintOwn') : t('card.hintDefault');

  if (!state.isAdmin) return;
  el.adminSigList.innerHTML = '';
  if (n === 0) {
    const li = document.createElement('li');
    li.className = 'sig-list-empty';
    li.textContent = t('admin.noSigs');
    el.adminSigList.appendChild(li);
    return;
  }

  for (const sig of state.signatures) {
    const li = document.createElement('li');
    li.className = 'sig-item';
    li.dataset.id = String(sig.id);
    if (sig.id === state.selectedSigId) li.classList.add('selected');

    const thumb = document.createElement('canvas');
    thumb.className = 'sig-thumb';
    renderSignatureThumb(thumb, sig);

    const meta = document.createElement('div');
    meta.className = 'sig-item-meta';
    const nameEl = document.createElement('div');
    nameEl.className = 'sig-item-name';
    nameEl.textContent = sig.signer_name || `#${sig.id}`;
    const timeEl = document.createElement('div');
    timeEl.className = 'sig-item-time';
    try {
      timeEl.textContent = new Date(sig.created_at).toLocaleString(getLang(), {
        day: 'numeric',
        month: 'numeric',
        hour: '2-digit',
        minute: '2-digit',
      });
    } catch {
      timeEl.textContent = '';
    }
    meta.appendChild(nameEl);
    meta.appendChild(timeEl);

    const delBtn = document.createElement('button');
    delBtn.type = 'button';
    delBtn.className = 'sig-item-del';
    delBtn.textContent = '×';
    delBtn.addEventListener('click', (ev) => {
      ev.stopPropagation();
      deleteSignatureById(sig.id);
    });

    li.addEventListener('click', () => {
      selectSignatureForEdit(sig.id);
      el.placementBar.scrollIntoView({ behavior: 'smooth', block: 'end' });
    });

    li.appendChild(thumb);
    li.appendChild(meta);
    li.appendChild(delBtn);
    el.adminSigList.appendChild(li);
  }
}

function updateCardControlsVisibility() {
  if (state.view !== 'card') return;
  const canSign = state.isOpen || state.isAdmin;
  el.closedBanner.classList.toggle('hidden', state.isOpen);
  el.btnSignTop.classList.toggle('hidden', !canSign);
  if (!state.draft && state.selectedSigId === null) {
    el.signerCtaBar.classList.toggle('hidden', !canSign);
  }
}

// --- Boot ---
async function boot() {
  await initI18n(BASE_PATH);

  const tutorial = createTutorial({
    basePath: BASE_PATH,
    onLanguageChanged: () => {
      el.langSelect.value = getLang();
      onLanguageRefreshed();
    },
  });

  function onLanguageRefreshed() {
    if (state.view === 'builder') {
      if (!state.builderDirtyText) {
        applyPresetText(state.meta.occasion);
      }
      renderOccasionChips();
      renderThemeDots(el.builderThemes, () => renderCard());
      syncBuilderInputs();
    } else {
      updateCountersAndAdminList();
      if (state.isAdmin) {
        syncAdminInputs();
        updateExpiryText();
      }
    }
    renderCard();
  }

  setupLanguageSelector(onLanguageRefreshed);

  if (state.view === 'builder') {
    el.builderPanel.classList.remove('hidden');
    el.btnHelp.classList.remove('hidden');
    el.btnHelp.addEventListener('click', () => tutorial.openGuide());
    applyPresetText(state.meta.occasion);
    renderOccasionChips();
    renderThemeDots(el.builderThemes, () => renderCard());
    syncBuilderInputs();
    bindBuilderEvents();
    renderRecentCards();
    renderCard();
    tutorial.maybeShowOnFirstVisit();
  } else {
    el.privacyPill.classList.add('hidden');
    el.btnNewCard.classList.remove('hidden');
    await loadEncryptedCard();
  }

  if (document.fonts && document.fonts.ready) {
    document.fonts.ready.then(() => renderCard());
  }

  if ('serviceWorker' in navigator) {
    navigator.serviceWorker.register(`${BASE_PATH}/sw.js`).catch(() => {});
  }
}

window.addEventListener('resize', () => {
  renderCard();
  if (!el.padModal.classList.contains('hidden')) {
    if (state.modalMode === 'image') renderImagePreview();
    else resizePadCanvas();
  }
});

boot();

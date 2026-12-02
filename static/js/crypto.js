// Zero-knowledge Web Crypto (AES-256-GCM + SHA-256 capability hashes)
// Keys live ONLY in the URL #fragment and never leave the browser.

const te = new TextEncoder();
const td = new TextDecoder();

export function bytesToBase64(bytes) {
  let bin = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    bin += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(bin);
}

export function base64ToBytes(b64) {
  const clean = b64.replace(/-/g, '+').replace(/_/g, '/');
  const pad = clean.length % 4 === 0 ? '' : '='.repeat(4 - (clean.length % 4));
  const bin = atob(clean + pad);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}

export function bytesToBase64Url(bytes) {
  return bytesToBase64(bytes).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

export function randomToken(byteLen = 24) {
  const buf = new Uint8Array(byteLen);
  crypto.getRandomValues(buf);
  return bytesToBase64Url(buf);
}

export async function sha256Hex(str) {
  const hashBuf = await crypto.subtle.digest('SHA-256', te.encode(str));
  return Array.from(new Uint8Array(hashBuf))
    .map((b) => b.toString(16).padStart(2, '0'))
    .join('');
}

export async function generateCardSecrets() {
  const rawKey = new Uint8Array(32);
  crypto.getRandomValues(rawKey);
  const keyB64Url = bytesToBase64Url(rawKey);
  const cryptoKey = await importKeyFromBase64Url(keyB64Url);
  const adminToken = randomToken(24);
  const adminHash = await sha256Hex(adminToken);
  return { keyB64Url, cryptoKey, adminToken, adminHash };
}

export async function importKeyFromBase64Url(keyB64Url) {
  const raw = base64ToBytes(keyB64Url);
  if (raw.length !== 32) {
    throw new Error('Invalid encryption key length.');
  }
  return crypto.subtle.importKey('raw', raw, { name: 'AES-GCM' }, false, ['encrypt', 'decrypt']);
}

export async function encryptBytes(cryptoKey, plainBytes) {
  const iv = new Uint8Array(12);
  crypto.getRandomValues(iv);
  const cipherBuf = await crypto.subtle.encrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    plainBytes
  );
  const cipherBytes = new Uint8Array(cipherBuf);
  const combined = new Uint8Array(12 + cipherBytes.length);
  combined.set(iv, 0);
  combined.set(cipherBytes, 12);
  return combined;
}

export async function decryptBytes(cryptoKey, combinedBytes) {
  if (!combinedBytes || combinedBytes.length < 28) {
    throw new Error('Ciphertext too short.');
  }
  const iv = combinedBytes.subarray(0, 12);
  const ct = combinedBytes.subarray(12);
  const plainBuf = await crypto.subtle.decrypt(
    { name: 'AES-GCM', iv },
    cryptoKey,
    ct
  );
  return new Uint8Array(plainBuf);
}

export async function encryptJson(cryptoKey, obj) {
  const plain = te.encode(JSON.stringify(obj));
  const combined = await encryptBytes(cryptoKey, plain);
  return bytesToBase64(combined);
}

export async function decryptJson(cryptoKey, b64) {
  const combined = base64ToBytes(b64);
  const plain = await decryptBytes(cryptoKey, combined);
  return JSON.parse(td.decode(plain));
}

export function parseFragmentSecrets(hashStr = window.location.hash) {
  const clean = (hashStr || '').replace(/^#/, '');
  const params = new URLSearchParams(clean);
  return {
    key: params.get('k') || '',
    admin: params.get('a') || '',
  };
}

export function buildCardLinks(baseUrl, cardId, keyB64Url, adminToken = '') {
  const root = baseUrl.replace(/\/$/, '');
  const shareUrl = `${root}/c/${encodeURIComponent(cardId)}#k=${encodeURIComponent(keyB64Url)}`;
  const adminUrl = adminToken
    ? `${root}/c/${encodeURIComponent(cardId)}#k=${encodeURIComponent(keyB64Url)}&a=${encodeURIComponent(adminToken)}`
    : '';
  return { shareUrl, adminUrl };
}

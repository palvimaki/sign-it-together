# Sign It Together — Zero-Knowledge Cryptography & API Specification (v1)

This specification documents the client-side encryption model and blind REST API so third-party auditors and Phase 2 native mobile clients (iOS / Android) can interoperate with any Sign It Together server.

## 1. Threat Model & Privacy Guarantees

- **No accounts, no cookies, no analytics, no third-party CDNs.**
- **Blind server:** The server stores only opaque ciphertext blobs and SHA-256 hashes of capability tokens. A full dump of the server database or web server access logs does **not** reveal:
  - Card titles, subtitles, messages, or occasions
  - Cover photos
  - Handwritten signatures (drawn strokes or uploaded/photographed images)
  - Optional signer names or signature placement
  - Decryption keys (`k`) or organizer admin tokens (`a`)

## 2. Capability Links (URL Fragment)

Browsers do not transmit URL fragments (`#...`) in HTTP requests or `Referer` headers.

- **Public signing link:** `https://<host>/c/<card_id>#k=<key_b64url>`
- **Private organizer link:** `https://<host>/c/<card_id>#k=<key_b64url>&a=<admin_b64url>`

Where:
- `card_id`: Server-generated 96-bit URL-safe opaque identifier (`token_urlsafe(12)`).
- `k`: Client-generated 256-bit (32-byte) AES-256-GCM key, encoded as unpadded `base64url`.
- `a`: Client-generated 192-bit (24-byte) organizer capability secret, encoded as unpadded `base64url`.

## 3. Authenticated Encryption Format

All encrypted payloads use **AES-256-GCM** (Web Crypto `AES-GCM`, 128-bit authentication tag) with a fresh cryptographically random **96-bit (12-byte) IV** generated per encryption operation:

```
binary_blob = iv (12 bytes) || ciphertext || gcm_tag (16 bytes)
```

- **Binary endpoints** (`PUT/GET /api/v1/cards/{id}/cover`): raw `application/octet-stream` containing `binary_blob` of the compressed cover JPEG.
- **JSON endpoints** (`meta_cipher`, `payload_cipher`): standard Base64 string of `binary_blob` over UTF-8 JSON.

## 4. Capability Authorization

- On card creation (`POST /api/v1/cards`), the client computes `admin_hash = lowercase_hex(SHA-256(utf8(a)))` and sends `admin_hash` (never `a`).
- On organizer-only requests (`PATCH/DELETE /api/v1/cards/{id}`, `PUT/DELETE /cover`, `PUT /signatures/batch`, or admin signature edits/deletes), the client sends `X-Admin-Token: <a>` over HTTPS. The server compares `SHA-256(header)` against `admin_hash` using constant-time comparison (`hmac.compare_digest`).
- On signature creation (`POST /api/v1/cards/{id}/signatures`), the client generates a random 192-bit `edit_token`, computes `edit_hash = lowercase_hex(SHA-256(utf8(edit_token)))`, sends `edit_hash`, and optionally stores `edit_token` locally in `localStorage` on the signer's device so they can reposition or delete their own signature while signing is open.

## 5. Retention & Erasure

- Every card is assigned `expires_at = created_at + 90 days` (configurable via `SIT_TTL_DAYS`).
- Expired cards are deleted automatically on access and via an hourly background sweep (`ON DELETE CASCADE` removes all associated signatures).
- Organizers can trigger immediate permanent deletion at any time via `DELETE /api/v1/cards/{id}`.

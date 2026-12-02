# Sign It Together

**Create a group-signed card in 15 seconds — no login, no cookies, no tracking, zero-knowledge end-to-end encrypted.**

Live sites: **[signittogether.com](https://signittogether.com)** · **[ezi.fi](https://ezi.fi)**

---

## Why Sign It Together?

When a friend is leaving work, celebrating a birthday, getting married, or when a group wants to send a heartfelt sympathy card, collecting real handwritten signatures across cities shouldn't require creating accounts, handing over email addresses, or uploading family photos to ad-tech platforms.

Sign It Together runs almost entirely in your browser:

- **Zero-knowledge end-to-end encryption:** Every card title, message, cover photo, and signature is encrypted in your browser with AES-256-GCM using a random 256-bit key stored only in the URL `#fragment`. Even the server operator literally cannot read your cards.
- **No accounts, no cookies, no tracking:** Anyone can create a card immediately and receive two private links: a **signing link + QR code** to share with friends, and a **private organizer link** to manage the card.
- **Three effortless ways to sign:**
  1. Draw directly with a finger, stylus, or mouse (smooth variable-width fountain ink)
  2. Snap a phone photo of a handwritten signature on white paper (automatic paper-background removal, dark-table-safe smart auto-centering, drag/pinch pan & zoom crop-to-frame)
  3. Drop, upload, or paste any signature image file (`PNG`, `JPG`, `WebP`, `SVG`)
- **100% client-side print exports:** Download print-ready **300 DPI PNG**, **transparent signatures-only PNG**, **A4 / A5 Print PDF**, or a **2-Page Print PDF** (Cover + Full-Page Signature Sheet) — rendered locally in your browser.
- **7 languages at launch:** English, Swedish, Finnish, German, Italian, Spanish, and French (add more with a single JSON file).
- **90-day auto-expiry + instant delete:** Cards automatically expire after 90 days, or permanently on demand from the organizer panel.
- **Installable PWA & open v1 API:** Documented in [`docs/CRYPTO-SPEC.md`](docs/CRYPTO-SPEC.md) for future native mobile clients.

---

## Self-Hosting

### With Docker Compose

```bash
git clone https://github.com/palvimaki/sign-it-together.git
cd sign-it-together
docker compose up -d
```

The app listens on `http://127.0.0.1:8460`. Put nginx or Caddy in front with HTTPS (required for Web Crypto `crypto.subtle` outside `localhost`).

### Local Development (Python 3.12+)

```bash
python3 -m venv .venv
source .venv/bin/activate
pip install -r requirements.txt
python serve.py
```

Open `http://127.0.0.1:8460`.

### Configuration

| Variable | Default | Description |
| --- | --- | --- |
| `SIT_HOST` | `127.0.0.1` | Bind host |
| `SIT_PORT` | `8460` | Bind port |
| `SIT_DATA_DIR` | `./data` | Directory for SQLite database |
| `SIT_TTL_DAYS` | `90` | Automatic card expiration in days (`1–365`) |
| `SIT_BASE_PATH` | *(empty)* | Optional URL prefix (e.g. `/sign`) |

---

## Running Tests

```bash
pytest -q
```

## License

[MIT](LICENSE)

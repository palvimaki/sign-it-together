# Contributing to Sign It Together

Contributions are welcome — especially new languages, accessibility improvements, and print-layout polish.

## Adding a New Language

1. Copy `static/i18n/en.json` to `static/i18n/<code>.json` (ISO 639-1 code, e.g. `no.json`, `nl.json`, `pl.json`).
2. Translate all string values while keeping `{placeholders}` (such as `{count}` or `{days}`) intact.
3. Add your language entry to `SUPPORTED_LANGS` in `static/js/i18n.js`.
4. Test locally with `python serve.py` and open a pull request!

## Privacy Non-Negotiables

Please preserve these core principles in every PR:
- **Zero third-party runtime requests:** No external fonts, analytics, CDNs, or remote QR/PDF APIs.
- **Zero plaintext on the server:** Card text, cover photos, signer names, and signatures must remain end-to-end encrypted in the browser.
- **No cookies and no tracking.**

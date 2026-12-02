from __future__ import annotations

import os
from pathlib import Path

ROOT_DIR = Path(__file__).resolve().parent.parent
STATIC_DIR = ROOT_DIR / "static"
DATA_DIR = Path(os.environ.get("SIT_DATA_DIR", str(ROOT_DIR / "data")))
DB_PATH = Path(os.environ.get("SIT_DB_PATH", str(DATA_DIR / "signittogether.db")))

BASE_PATH = os.environ.get("SIT_BASE_PATH", "").rstrip("/")
HOST = os.environ.get("SIT_HOST", "127.0.0.1")
PORT = int(os.environ.get("SIT_PORT", "8460"))
TTL_DAYS = max(1, min(365, int(os.environ.get("SIT_TTL_DAYS", "90"))))

# Abuse & size guardrails (zero PII persisted)
MAX_META_CIPHER_CHARS = 48_000        # ~36 KB encrypted card metadata JSON
MAX_COVER_CIPHER_BYTES = 2_800_000    # ~2.8 MB encrypted cover JPEG
MAX_SIG_CIPHER_CHARS = 1_600_000      # ~1.2 MB encrypted signature payload (strokes or PNG)
MAX_SIGNATURES_PER_CARD = 200

RATE_WINDOW_SECONDS = 60.0
RATE_MAX_CARD_CREATES = 12
RATE_MAX_SIG_CREATES = 30

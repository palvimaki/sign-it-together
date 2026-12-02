from __future__ import annotations

import asyncio
import hashlib
import hmac
import re
import time
from collections import defaultdict
from contextlib import asynccontextmanager
from typing import Any

from fastapi import APIRouter, FastAPI, Header, HTTPException, Request
from fastapi.responses import FileResponse, HTMLResponse, Response
from fastapi.staticfiles import StaticFiles
from pydantic import BaseModel, Field, field_validator

from app.config import (
    BASE_PATH,
    MAX_COVER_CIPHER_BYTES,
    MAX_META_CIPHER_CHARS,
    MAX_SIG_CIPHER_CHARS,
    MAX_SIGNATURES_PER_CARD,
    RATE_MAX_CARD_CREATES,
    RATE_MAX_SIG_CREATES,
    RATE_WINDOW_SECONDS,
    STATIC_DIR,
    TTL_DAYS,
)
from app.db import (
    batch_update_signatures,
    count_signatures,
    create_card,
    delete_card,
    delete_signature,
    get_card,
    get_card_cover,
    get_signature,
    init_db,
    insert_signature,
    list_signatures,
    purge_expired_cards,
    set_card_cover,
    update_card,
    update_signature_cipher,
)

_HEX64_RE = re.compile(r"^[0-9a-f]{64}$")
_B64_RE = re.compile(r"^[A-Za-z0-9+/=_-]+$")
_CARD_ID_RE = re.compile(r"^[A-Za-z0-9_-]{8,32}$")

# Ephemeral in-memory rate limits (never persisted to disk)
_CARD_RATE: dict[str, list[float]] = defaultdict(list)
_SIG_RATE: dict[str, list[float]] = defaultdict(list)


async def _expiry_purge_loop() -> None:
    while True:
        try:
            purge_expired_cards()
        except Exception:
            pass
        await asyncio.sleep(3600)


@asynccontextmanager
async def _lifespan(_app: FastAPI):
    init_db()
    purge_expired_cards()
    task = asyncio.create_task(_expiry_purge_loop())
    try:
        yield
    finally:
        task.cancel()
        try:
            await task
        except asyncio.CancelledError:
            pass


app = FastAPI(
    title="Sign It Together",
    docs_url=None,
    redoc_url=None,
    openapi_url=None,
    lifespan=_lifespan,
)


@app.middleware("http")
async def _security_headers(request: Request, call_next):
    response = await call_next(request)
    response.headers.setdefault("X-Content-Type-Options", "nosniff")
    response.headers.setdefault("Referrer-Policy", "no-referrer")
    response.headers.setdefault(
        "Permissions-Policy", "camera=(self), microphone=(), geolocation=()"
    )
    response.headers.setdefault(
        "Content-Security-Policy",
        "default-src 'self'; script-src 'self'; style-src 'self'; "
        "img-src 'self' data: blob:; font-src 'self'; connect-src 'self'; "
        "object-src 'none'; frame-ancestors 'none'; base-uri 'self'",
    )
    path = request.url.path
    if "/c/" in path or "/api/" in path:
        response.headers.setdefault("X-Robots-Tag", "noindex, nofollow")
    return response


def _sha256_hex(token: str) -> str:
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _check_admin(card: dict[str, Any], token: str | None) -> bool:
    if not token:
        return False
    return hmac.compare_digest(card["admin_hash"], _sha256_hex(token.strip()))


def _require_admin(card: dict[str, Any], token: str | None) -> None:
    if not _check_admin(card, token):
        raise HTTPException(status_code=403, detail="Organizer authorization required.")


def _check_rate(bucket: dict[str, list[float]], request: Request, limit: int) -> None:
    # Hash client address in memory so not even raw IPs sit in RAM tables
    raw_ip = request.headers.get("cf-connecting-ip") or (
        request.client.host if request.client else "local"
    )
    key = hashlib.blake2b(raw_ip.encode("utf-8"), digest_size=8).hexdigest()
    now = time.monotonic()
    recent = [t for t in bucket[key] if now - t < RATE_WINDOW_SECONDS]
    if len(recent) >= limit:
        raise HTTPException(status_code=429, detail="Too many requests, please wait a moment.")
    recent.append(now)
    bucket[key] = recent


def _validate_card_id(card_id: str) -> None:
    if not _CARD_ID_RE.match(card_id):
        raise HTTPException(status_code=404, detail="Card not found.")


def _serialize_card(card: dict[str, Any], is_admin: bool) -> dict[str, Any]:
    return {
        "id": card["id"],
        "meta_cipher": card["meta_cipher"],
        "has_cover": bool(card["has_cover"]),
        "cover_version": card["cover_version"],
        "cover_url": (
            f"{BASE_PATH}/api/v1/cards/{card['id']}/cover?v={card['cover_version']}"
            if card["has_cover"]
            else None
        ),
        "is_open": bool(card["is_open"]),
        "is_admin": is_admin,
        "created_at": card["created_at"],
        "updated_at": card["updated_at"],
        "expires_at": card["expires_at"],
        "ttl_days": TTL_DAYS,
    }


def _validate_cipher_str(val: str, max_len: int) -> str:
    s = val.strip()
    if len(s) < 24 or len(s) > max_len:
        raise ValueError("Invalid encrypted payload size.")
    if not _B64_RE.match(s):
        raise ValueError("Invalid encrypted payload encoding.")
    return s


def _validate_sha256_hex(val: str) -> str:
    s = val.strip().lower()
    if not _HEX64_RE.match(s):
        raise ValueError("Invalid capability hash.")
    return s


class CardCreateRequest(BaseModel):
    admin_hash: str
    meta_cipher: str = Field(..., min_length=24, max_length=MAX_META_CIPHER_CHARS)

    @field_validator("admin_hash")
    @classmethod
    def _v_admin_hash(cls, v: str) -> str:
        return _validate_sha256_hex(v)

    @field_validator("meta_cipher")
    @classmethod
    def _v_meta_cipher(cls, v: str) -> str:
        return _validate_cipher_str(v, MAX_META_CIPHER_CHARS)


class CardPatchRequest(BaseModel):
    meta_cipher: str | None = Field(default=None, max_length=MAX_META_CIPHER_CHARS)
    is_open: bool | None = None

    @field_validator("meta_cipher")
    @classmethod
    def _v_meta_cipher(cls, v: str | None) -> str | None:
        if v is None:
            return None
        return _validate_cipher_str(v, MAX_META_CIPHER_CHARS)


class SignatureCreateRequest(BaseModel):
    payload_cipher: str = Field(..., min_length=24, max_length=MAX_SIG_CIPHER_CHARS)
    edit_hash: str

    @field_validator("payload_cipher")
    @classmethod
    def _v_payload(cls, v: str) -> str:
        return _validate_cipher_str(v, MAX_SIG_CIPHER_CHARS)

    @field_validator("edit_hash")
    @classmethod
    def _v_edit_hash(cls, v: str) -> str:
        return _validate_sha256_hex(v)


class SignaturePatchRequest(BaseModel):
    payload_cipher: str = Field(..., min_length=24, max_length=MAX_SIG_CIPHER_CHARS)

    @field_validator("payload_cipher")
    @classmethod
    def _v_payload(cls, v: str) -> str:
        return _validate_cipher_str(v, MAX_SIG_CIPHER_CHARS)


class SignatureBatchItem(BaseModel):
    id: int = Field(..., ge=1)
    payload_cipher: str = Field(..., min_length=24, max_length=MAX_SIG_CIPHER_CHARS)

    @field_validator("payload_cipher")
    @classmethod
    def _v_payload(cls, v: str) -> str:
        return _validate_cipher_str(v, MAX_SIG_CIPHER_CHARS)


class SignatureBatchRequest(BaseModel):
    items: list[SignatureBatchItem] = Field(..., max_length=MAX_SIGNATURES_PER_CARD)


def _render_shell_html(no_index: bool = False) -> HTMLResponse:
    html_path = STATIC_DIR / "index.html"
    content = html_path.read_text(encoding="utf-8")
    content = content.replace("__BASE_PATH__", BASE_PATH)
    headers = {"Cache-Control": "no-store"}
    if no_index:
        headers["X-Robots-Tag"] = "noindex, nofollow"
    return HTMLResponse(content=content, headers=headers)


router = APIRouter(prefix=BASE_PATH)


@router.get("/health")
def health() -> dict[str, Any]:
    return {"status": "ok", "ttl_days": TTL_DAYS}


@router.get("/", response_class=HTMLResponse)
def home_page() -> HTMLResponse:
    return _render_shell_html(no_index=False)


@router.get("/c/{card_id}", response_class=HTMLResponse)
def card_page(card_id: str) -> HTMLResponse:
    _validate_card_id(card_id)
    # Always serve the shell (even if expired, UI shows a clean localized "not found / expired" state)
    return _render_shell_html(no_index=True)


@router.get("/manifest.webmanifest")
def manifest() -> Response:
    raw = (STATIC_DIR / "manifest.webmanifest").read_text(encoding="utf-8")
    raw = raw.replace("__BASE_PATH__", BASE_PATH or "")
    return Response(
        content=raw,
        media_type="application/manifest+json",
        headers={"Cache-Control": "public, max-age=3600"},
    )


@router.get("/sw.js")
def service_worker() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "sw.js",
        media_type="application/javascript",
        headers={"Cache-Control": "no-cache"},
    )


@router.get("/favicon.svg")
def favicon() -> FileResponse:
    return FileResponse(
        STATIC_DIR / "icon.svg",
        media_type="image/svg+xml",
        headers={"Cache-Control": "public, max-age=86400"},
    )


@router.post("/api/v1/cards", status_code=201)
def api_create_card(payload: CardCreateRequest, request: Request) -> dict[str, Any]:
    _check_rate(_CARD_RATE, request, RATE_MAX_CARD_CREATES)
    card = create_card(admin_hash=payload.admin_hash, meta_cipher=payload.meta_cipher)
    return {"card": _serialize_card(card, is_admin=True)}


@router.get("/api/v1/cards/{card_id}")
def api_get_card(
    card_id: str,
    x_admin_token: str | None = Header(default=None),
) -> dict[str, Any]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    is_admin = _check_admin(card, x_admin_token)
    sigs = list_signatures(card["id"])
    return {
        "card": _serialize_card(card, is_admin=is_admin),
        "signatures": sigs,
    }


@router.patch("/api/v1/cards/{card_id}")
def api_patch_card(
    card_id: str,
    payload: CardPatchRequest,
    x_admin_token: str | None = Header(default=None),
) -> dict[str, Any]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    _require_admin(card, x_admin_token)
    updated = update_card(
        card_id=card_id,
        meta_cipher=payload.meta_cipher,
        is_open=payload.is_open,
    )
    assert updated is not None
    return {"card": _serialize_card(updated, is_admin=True)}


@router.delete("/api/v1/cards/{card_id}")
def api_delete_card(
    card_id: str,
    x_admin_token: str | None = Header(default=None),
) -> dict[str, bool]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    _require_admin(card, x_admin_token)
    delete_card(card_id)
    return {"deleted": True}


@router.put("/api/v1/cards/{card_id}/cover")
async def api_put_cover(
    card_id: str,
    request: Request,
    x_admin_token: str | None = Header(default=None),
) -> dict[str, Any]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    _require_admin(card, x_admin_token)
    body = await request.body()
    if len(body) > MAX_COVER_CIPHER_BYTES:
        raise HTTPException(status_code=413, detail="Encrypted cover photo exceeds size limit.")
    if len(body) < 28:
        raise HTTPException(status_code=422, detail="Invalid encrypted cover payload.")
    updated = set_card_cover(card_id, body)
    assert updated is not None
    return {"card": _serialize_card(updated, is_admin=True)}


@router.delete("/api/v1/cards/{card_id}/cover")
def api_delete_cover(
    card_id: str,
    x_admin_token: str | None = Header(default=None),
) -> dict[str, Any]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    _require_admin(card, x_admin_token)
    updated = set_card_cover(card_id, None)
    assert updated is not None
    return {"card": _serialize_card(updated, is_admin=True)}


@router.get("/api/v1/cards/{card_id}/cover")
def api_get_cover(card_id: str) -> Response:
    _validate_card_id(card_id)
    blob = get_card_cover(card_id)
    if not blob:
        raise HTTPException(status_code=404, detail="Cover photo not found.")
    return Response(
        content=blob,
        media_type="application/octet-stream",
        headers={"Cache-Control": "private, max-age=86400"},
    )


@router.post("/api/v1/cards/{card_id}/signatures", status_code=201)
def api_create_signature(
    card_id: str,
    payload: SignatureCreateRequest,
    request: Request,
    x_admin_token: str | None = Header(default=None),
) -> dict[str, Any]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    is_admin = _check_admin(card, x_admin_token)
    if not card["is_open"] and not is_admin:
        raise HTTPException(status_code=403, detail="Signing is closed for this card.")
    if not is_admin:
        _check_rate(_SIG_RATE, request, RATE_MAX_SIG_CREATES)
    if count_signatures(card_id) >= MAX_SIGNATURES_PER_CARD:
        raise HTTPException(status_code=400, detail="This card has reached the maximum number of signatures.")
    sig = insert_signature(
        card_id=card_id,
        payload_cipher=payload.payload_cipher,
        edit_hash=payload.edit_hash,
    )
    return {"signature": sig}


@router.patch("/api/v1/cards/{card_id}/signatures/{sig_id}")
def api_patch_signature(
    card_id: str,
    sig_id: int,
    payload: SignaturePatchRequest,
    x_admin_token: str | None = Header(default=None),
    x_edit_token: str | None = Header(default=None),
) -> dict[str, Any]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    sig = get_signature(card_id, sig_id)
    if not sig:
        raise HTTPException(status_code=404, detail="Signature not found.")
    is_admin = _check_admin(card, x_admin_token)
    is_owner = bool(
        x_edit_token and hmac.compare_digest(sig["edit_hash"], _sha256_hex(x_edit_token.strip()))
    )
    if not is_admin and not is_owner:
        raise HTTPException(status_code=403, detail="Not authorized to edit this signature.")
    if not is_admin and not card["is_open"]:
        raise HTTPException(status_code=403, detail="Card is locked.")
    updated = update_signature_cipher(card_id, sig_id, payload.payload_cipher)
    assert updated is not None
    return {"signature": updated}


@router.put("/api/v1/cards/{card_id}/signatures/batch")
def api_batch_signatures(
    card_id: str,
    payload: SignatureBatchRequest,
    x_admin_token: str | None = Header(default=None),
) -> dict[str, Any]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    _require_admin(card, x_admin_token)
    sigs = batch_update_signatures(
        card_id, [(item.id, item.payload_cipher) for item in payload.items]
    )
    return {"signatures": sigs}


@router.delete("/api/v1/cards/{card_id}/signatures/{sig_id}")
def api_delete_signature(
    card_id: str,
    sig_id: int,
    x_admin_token: str | None = Header(default=None),
    x_edit_token: str | None = Header(default=None),
) -> dict[str, bool]:
    _validate_card_id(card_id)
    card = get_card(card_id)
    if not card:
        raise HTTPException(status_code=404, detail="Card not found or expired.")
    sig = get_signature(card_id, sig_id)
    if not sig:
        raise HTTPException(status_code=404, detail="Signature not found.")
    is_admin = _check_admin(card, x_admin_token)
    is_owner = bool(
        x_edit_token and hmac.compare_digest(sig["edit_hash"], _sha256_hex(x_edit_token.strip()))
    )
    if not is_admin and not is_owner:
        raise HTTPException(status_code=403, detail="Not authorized to delete this signature.")
    if not is_admin and not card["is_open"]:
        raise HTTPException(status_code=403, detail="Card is locked.")
    delete_signature(card_id, sig_id)
    return {"deleted": True}


app.include_router(router)
app.mount(f"{BASE_PATH}/static", StaticFiles(directory=str(STATIC_DIR)), name="static")

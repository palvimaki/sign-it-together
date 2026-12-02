from __future__ import annotations

import secrets
import sqlite3
from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from typing import Any, Iterator

from app.config import DATA_DIR, DB_PATH, TTL_DAYS


def utc_now() -> datetime:
    return datetime.now(timezone.utc).replace(microsecond=0)


def utc_now_iso() -> str:
    return utc_now().isoformat()


def init_db() -> None:
    DATA_DIR.mkdir(parents=True, exist_ok=True)
    with sqlite3.connect(DB_PATH) as conn:
        conn.execute("PRAGMA journal_mode=WAL;")
        conn.execute("PRAGMA foreign_keys=ON;")
        conn.executescript(
            """
            CREATE TABLE IF NOT EXISTS cards (
                id TEXT PRIMARY KEY,
                admin_hash TEXT NOT NULL,
                meta_cipher TEXT NOT NULL,
                cover_cipher BLOB,
                cover_version INTEGER NOT NULL DEFAULT 0,
                is_open INTEGER NOT NULL DEFAULT 1,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL,
                expires_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS signatures (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                card_id TEXT NOT NULL REFERENCES cards(id) ON DELETE CASCADE,
                payload_cipher TEXT NOT NULL,
                edit_hash TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_cards_expires_at ON cards(expires_at);
            CREATE INDEX IF NOT EXISTS idx_signatures_card_id ON signatures(card_id);
            """
        )
        conn.commit()


@contextmanager
def get_conn() -> Iterator[sqlite3.Connection]:
    conn = sqlite3.connect(DB_PATH, timeout=15.0)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys=ON;")
    try:
        yield conn
        conn.commit()
    except Exception:
        conn.rollback()
        raise
    finally:
        conn.close()


def purge_expired_cards() -> int:
    now_iso = utc_now_iso()
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM cards WHERE expires_at <= ?", (now_iso,))
        return cur.rowcount


def create_card(admin_hash: str, meta_cipher: str) -> dict[str, Any]:
    now = utc_now()
    now_iso = now.isoformat()
    expires_iso = (now + timedelta(days=TTL_DAYS)).isoformat()
    with get_conn() as conn:
        for _ in range(8):
            card_id = secrets.token_urlsafe(12)
            try:
                conn.execute(
                    """
                    INSERT INTO cards (
                        id, admin_hash, meta_cipher, cover_cipher, cover_version,
                        is_open, created_at, updated_at, expires_at
                    ) VALUES (?, ?, ?, NULL, 0, 1, ?, ?, ?)
                    """,
                    (card_id, admin_hash, meta_cipher, now_iso, now_iso, expires_iso),
                )
                row = conn.execute(
                    """
                    SELECT id, admin_hash, meta_cipher, cover_version,
                           CASE WHEN cover_cipher IS NOT NULL THEN 1 ELSE 0 END AS has_cover,
                           is_open, created_at, updated_at, expires_at
                    FROM cards WHERE id = ?
                    """,
                    (card_id,),
                ).fetchone()
                assert row is not None
                return dict(row)
            except sqlite3.IntegrityError:
                continue
    raise RuntimeError("Could not allocate unique card id.")


def get_card(card_id: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT id, admin_hash, meta_cipher, cover_version,
                   CASE WHEN cover_cipher IS NOT NULL THEN 1 ELSE 0 END AS has_cover,
                   is_open, created_at, updated_at, expires_at
            FROM cards WHERE id = ?
            """,
            (card_id,),
        ).fetchone()
        if not row:
            return None
        card = dict(row)
        if card["expires_at"] <= utc_now_iso():
            conn.execute("DELETE FROM cards WHERE id = ?", (card_id,))
            return None
        return card


def update_card(
    card_id: str,
    meta_cipher: str | None = None,
    is_open: bool | None = None,
) -> dict[str, Any] | None:
    updates: list[str] = []
    values: list[Any] = []
    if meta_cipher is not None:
        updates.append("meta_cipher = ?")
        values.append(meta_cipher)
    if is_open is not None:
        updates.append("is_open = ?")
        values.append(1 if is_open else 0)
    if not updates:
        return get_card(card_id)

    updates.append("updated_at = ?")
    values.append(utc_now_iso())
    values.append(card_id)
    with get_conn() as conn:
        conn.execute(f"UPDATE cards SET {', '.join(updates)} WHERE id = ?", values)
    return get_card(card_id)


def set_card_cover(card_id: str, cover_cipher: bytes | None) -> dict[str, Any] | None:
    now_iso = utc_now_iso()
    with get_conn() as conn:
        conn.execute(
            """
            UPDATE cards
            SET cover_cipher = ?,
                cover_version = cover_version + 1,
                updated_at = ?
            WHERE id = ?
            """,
            (sqlite3.Binary(cover_cipher) if cover_cipher is not None else None, now_iso, card_id),
        )
    return get_card(card_id)


def get_card_cover(card_id: str) -> bytes | None:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT cover_cipher, expires_at FROM cards WHERE id = ?",
            (card_id,),
        ).fetchone()
        if not row:
            return None
        if row["expires_at"] <= utc_now_iso():
            conn.execute("DELETE FROM cards WHERE id = ?", (card_id,))
            return None
        if row["cover_cipher"] is None:
            return None
        return bytes(row["cover_cipher"])


def delete_card(card_id: str) -> bool:
    with get_conn() as conn:
        cur = conn.execute("DELETE FROM cards WHERE id = ?", (card_id,))
        return cur.rowcount > 0


def count_signatures(card_id: str) -> int:
    with get_conn() as conn:
        row = conn.execute(
            "SELECT COUNT(*) AS cnt FROM signatures WHERE card_id = ?", (card_id,)
        ).fetchone()
        return int(row["cnt"]) if row else 0


def list_signatures(card_id: str) -> list[dict[str, Any]]:
    with get_conn() as conn:
        rows = conn.execute(
            """
            SELECT id, card_id, payload_cipher, created_at
            FROM signatures
            WHERE card_id = ?
            ORDER BY id ASC
            """,
            (card_id,),
        ).fetchall()
    return [dict(row) for row in rows]


def get_signature(card_id: str, sig_id: int) -> dict[str, Any] | None:
    with get_conn() as conn:
        row = conn.execute(
            """
            SELECT id, card_id, payload_cipher, edit_hash, created_at
            FROM signatures
            WHERE card_id = ? AND id = ?
            """,
            (card_id, sig_id),
        ).fetchone()
    return dict(row) if row else None


def insert_signature(card_id: str, payload_cipher: str, edit_hash: str) -> dict[str, Any]:
    now_iso = utc_now_iso()
    with get_conn() as conn:
        cur = conn.execute(
            """
            INSERT INTO signatures (card_id, payload_cipher, edit_hash, created_at)
            VALUES (?, ?, ?, ?)
            """,
            (card_id, payload_cipher, edit_hash, now_iso),
        )
        sig_id = cur.lastrowid
        row = conn.execute(
            "SELECT id, card_id, payload_cipher, created_at FROM signatures WHERE id = ?",
            (sig_id,),
        ).fetchone()
    assert row is not None
    return dict(row)


def update_signature_cipher(card_id: str, sig_id: int, payload_cipher: str) -> dict[str, Any] | None:
    with get_conn() as conn:
        cur = conn.execute(
            "UPDATE signatures SET payload_cipher = ? WHERE card_id = ? AND id = ?",
            (payload_cipher, card_id, sig_id),
        )
        if cur.rowcount == 0:
            return None
        row = conn.execute(
            "SELECT id, card_id, payload_cipher, created_at FROM signatures WHERE card_id = ? AND id = ?",
            (card_id, sig_id),
        ).fetchone()
    return dict(row) if row else None


def batch_update_signatures(card_id: str, updates: list[tuple[int, str]]) -> list[dict[str, Any]]:
    with get_conn() as conn:
        for sig_id, payload_cipher in updates:
            conn.execute(
                "UPDATE signatures SET payload_cipher = ? WHERE card_id = ? AND id = ?",
                (payload_cipher, card_id, sig_id),
            )
    return list_signatures(card_id)


def delete_signature(card_id: str, sig_id: int) -> bool:
    with get_conn() as conn:
        cur = conn.execute(
            "DELETE FROM signatures WHERE card_id = ? AND id = ?",
            (card_id, sig_id),
        )
        return cur.rowcount > 0

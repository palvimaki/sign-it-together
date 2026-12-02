from __future__ import annotations

import base64
import hashlib
import os
import sqlite3
from datetime import datetime, timedelta, timezone
from pathlib import Path

import pytest
from fastapi.testclient import TestClient


def sha256_hex(val: str) -> str:
    return hashlib.sha256(val.encode("utf-8")).hexdigest()


def fake_cipher(label: str) -> str:
    raw = (b"0123456789ab" + label.encode("utf-8") + b"_gcm_tag_16bytes_")
    return base64.b64encode(raw).decode("ascii")


@pytest.fixture()
def client(tmp_path: Path, monkeypatch: pytest.MonkeyPatch):
    db_file = tmp_path / "test.db"
    monkeypatch.setenv("SIT_DATA_DIR", str(tmp_path))
    monkeypatch.setenv("SIT_DB_PATH", str(db_file))
    monkeypatch.setenv("SIT_TTL_DAYS", "90")

    import importlib
    import app.config as cfg
    import app.db as db_mod
    import app.main as main_mod

    importlib.reload(cfg)
    importlib.reload(db_mod)
    importlib.reload(main_mod)

    with TestClient(main_mod.app) as c:
        yield c, db_file, db_mod


def test_full_blind_e2ee_lifecycle(client):
    c, db_file, _ = client

    # Health & homepage
    r_h = c.get("/health")
    assert r_h.status_code == 200
    assert r_h.json()["status"] == "ok"

    r_home = c.get("/")
    assert r_home.status_code == 200
    assert "X-Content-Type-Options" in r_home.headers
    assert r_home.headers.get("Referrer-Policy") == "no-referrer"

    # 1. Create blind encrypted card (client only sends admin_hash + ciphertext)
    admin_token = "organizer-secret-capability-token"
    meta1 = fake_cipher("encrypted-card-meta-v1")
    r = c.post(
        "/api/v1/cards",
        json={"admin_hash": sha256_hex(admin_token), "meta_cipher": meta1},
    )
    assert r.status_code == 201, r.text
    card = r.json()["card"]
    card_id = card["id"]
    assert card["is_open"] is True
    assert card["has_cover"] is False
    assert card["meta_cipher"] == meta1

    # Card page must send noindex header
    r_page = c.get(f"/c/{card_id}")
    assert r_page.status_code == 200
    assert "noindex" in r_page.headers.get("X-Robots-Tag", "")

    # 2. Upload encrypted cover photo (requires valid X-Admin-Token)
    cover_blob = b"IV1234567890" + b"\xab" * 512
    r_unauth = c.put(f"/api/v1/cards/{card_id}/cover", content=cover_blob)
    assert r_unauth.status_code == 403

    r_cov = c.put(
        f"/api/v1/cards/{card_id}/cover",
        headers={"X-Admin-Token": admin_token},
        content=cover_blob,
    )
    assert r_cov.status_code == 200
    assert r_cov.json()["card"]["has_cover"] is True

    r_cov_get = c.get(f"/api/v1/cards/{card_id}/cover")
    assert r_cov_get.status_code == 200
    assert r_cov_get.content == cover_blob

    # 3. Friend reads card (is_admin=False) and adds encrypted signature
    r_pub = c.get(f"/api/v1/cards/{card_id}")
    assert r_pub.status_code == 200
    assert r_pub.json()["card"]["is_admin"] is False

    edit_token = "friend-edit-capability-token"
    sig_cipher = fake_cipher("encrypted-signature-1")
    r_sig = c.post(
        f"/api/v1/cards/{card_id}/signatures",
        json={"payload_cipher": sig_cipher, "edit_hash": sha256_hex(edit_token)},
    )
    assert r_sig.status_code == 201
    sig_id = r_sig.json()["signature"]["id"]

    # 4. Friend can patch own signature with X-Edit-Token, not without it
    sig_cipher_moved = fake_cipher("encrypted-signature-1-moved")
    assert (
        c.patch(
            f"/api/v1/cards/{card_id}/signatures/{sig_id}",
            json={"payload_cipher": sig_cipher_moved},
        ).status_code
        == 403
    )
    r_patch = c.patch(
        f"/api/v1/cards/{card_id}/signatures/{sig_id}",
        headers={"X-Edit-Token": edit_token},
        json={"payload_cipher": sig_cipher_moved},
    )
    assert r_patch.status_code == 200
    assert r_patch.json()["signature"]["payload_cipher"] == sig_cipher_moved

    # 5. Organizer batch update (auto-arrange) & close signing
    sig_cipher_arranged = fake_cipher("encrypted-signature-1-arranged")
    r_batch = c.put(
        f"/api/v1/cards/{card_id}/signatures/batch",
        headers={"X-Admin-Token": admin_token},
        json={"items": [{"id": sig_id, "payload_cipher": sig_cipher_arranged}]},
    )
    assert r_batch.status_code == 200
    assert r_batch.json()["signatures"][0]["payload_cipher"] == sig_cipher_arranged

    r_close = c.patch(
        f"/api/v1/cards/{card_id}",
        headers={"X-Admin-Token": admin_token},
        json={"is_open": False},
    )
    assert r_close.status_code == 200
    assert r_close.json()["card"]["is_open"] is False

    # Closed card rejects new public signatures
    r_closed_sig = c.post(
        f"/api/v1/cards/{card_id}/signatures",
        json={"payload_cipher": fake_cipher("late"), "edit_hash": sha256_hex("late-tok")},
    )
    assert r_closed_sig.status_code == 403

    # 6. Organizer permanently deletes card -> gone from DB (cascade deletes signatures too)
    r_del = c.delete(
        f"/api/v1/cards/{card_id}",
        headers={"X-Admin-Token": admin_token},
    )
    assert r_del.status_code == 200
    assert c.get(f"/api/v1/cards/{card_id}").status_code == 404
    assert c.get(f"/api/v1/cards/{card_id}/cover").status_code == 404

    with sqlite3.connect(db_file) as conn:
        assert conn.execute("SELECT COUNT(*) FROM signatures").fetchone()[0] == 0


def test_expired_card_auto_purged(client):
    c, db_file, db_mod = client
    admin_token = "exp-admin"
    r = c.post(
        "/api/v1/cards",
        json={"admin_hash": sha256_hex(admin_token), "meta_cipher": fake_cipher("old-card")},
    )
    assert r.status_code == 201
    card_id = r.json()["card"]["id"]

    # Backdate expires_at in SQLite
    past = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat()
    with sqlite3.connect(db_file) as conn:
        conn.execute("UPDATE cards SET expires_at = ? WHERE id = ?", (past, card_id))
        conn.commit()

    # Accessing expired card returns 404 and deletes it
    assert c.get(f"/api/v1/cards/{card_id}").status_code == 404
    assert db_mod.purge_expired_cards() == 0

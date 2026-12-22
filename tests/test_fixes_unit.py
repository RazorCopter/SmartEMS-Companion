from __future__ import annotations

import asyncio
from datetime import datetime
import os
from pathlib import Path
import subprocess
from types import SimpleNamespace
from zoneinfo import ZoneInfo

import httpx
import pytest

from companion_api import main as api_main

BACKUP_SH = Path(__file__).parent.parent / "deploy/docker/backup.sh"


@pytest.mark.asyncio
async def test_evening_digest_is_sent_once(monkeypatch):
    sent: list[str] = []

    class FakeDatetime(datetime):
        @classmethod
        def now(cls, tz=None):
            return datetime(2026, 12, 22, 20, 31, tzinfo=tz or ZoneInfo("Europe/Rome"))

    class Session:
        async def __aenter__(self):
            return self

        async def __aexit__(self, *_args):
            return None

    rounds = 0

    async def fake_sleep(_seconds):
        nonlocal rounds
        rounds += 1
        if rounds > 3:
            raise asyncio.CancelledError

    async def notif(_db):
        return {"enabled": True, "bot_token": "t", "chat_id": "c", "events": {"daily_digest": True}}

    async def runtime(_db):
        return {}

    async def economics(*_args):
        return {"today": {"pv_kwh": 12.5, "self_sufficiency_pct": 80, "total_benefit_eur": 3.2}}

    async def live(*_args, **_kwargs):
        return {"telemetry": {"soc": 77}}

    async def send(_token, _chat, message):
        sent.append(message)
        return True, None

    monkeypatch.setattr(api_main, "datetime", FakeDatetime)
    monkeypatch.setattr(api_main.asyncio, "sleep", fake_sleep)
    monkeypatch.setattr(api_main, "_load_telegram_notification_settings", notif)
    monkeypatch.setattr(api_main, "load_companion_settings", runtime)
    monkeypatch.setattr(api_main, "query_economics_summary", economics)
    monkeypatch.setattr(api_main, "get_live_payload", live)
    monkeypatch.setattr(api_main, "send_telegram_message", send)
    settings = SimpleNamespace(companion_timezone="Europe/Rome", device_id="d", battery_capacity_wh=10240.0)
    app = SimpleNamespace(state=SimpleNamespace(settings=settings, session_factory=Session))
    with pytest.raises(asyncio.CancelledError):
        await api_main._evening_telegram_digest_loop(app)
    assert len(sent) == 1 and "12.50 kWh" in sent[0] and "77%" in sent[0]


def test_esp_401_tells_which_setting_is_missing():
    response = httpx.Response(401, text="")
    missing = api_main._esp_rejection(SimpleNamespace(esp32_password=""), response, "Comando AUX1 rifiutato")
    wrong = api_main._esp_rejection(SimpleNamespace(esp32_password="x"), response, "Comando AUX1 rifiutato")
    assert "imposta ESP32_PASSWORD" in missing.detail and "non corrisponde" in wrong.detail
    # A 401 to the browser would look like an expired Companion session.
    assert missing.status_code == wrong.status_code == 502


@pytest.mark.parametrize("script,ok", [
    ('echo "data"; echo "-- PostgreSQL database dump complete"', True),
    ('echo "data"; exit 1', False),
    ('echo "data"', False),
])
def test_backup_marks_success_only_for_a_complete_dump(tmp_path, script, ok):
    bin_dir, backups = tmp_path / "bin", tmp_path / "backups"
    bin_dir.mkdir()
    backups.mkdir()
    fake = bin_dir / "pg_dump"
    fake.write_text(f"#!/bin/sh\n{script}\n")
    fake.chmod(0o755)
    env = {**os.environ, "PATH": f"{bin_dir}:{os.environ['PATH']}", "BACKUP_DIR": str(backups),
           "POSTGRES_USER": "u", "POSTGRES_DB": "d"}
    result = subprocess.run(["sh", str(BACKUP_SH), "once"], env=env, capture_output=True, text=True)
    assert (result.returncode == 0) is ok, result.stderr
    assert (backups / ".last_backup_ok").exists() is ok
    assert len(list(backups.glob("*.sql.gz"))) == int(ok) and not list(backups.glob("*.tmp"))
    assert (subprocess.run(["sh", str(BACKUP_SH), "health"], env=env).returncode == 0) is ok
    if ok:
        old = 1_000_000_000
        os.utime(backups / ".last_backup_ok", (old, old))
        assert subprocess.run(["sh", str(BACKUP_SH), "health"], env=env).returncode != 0

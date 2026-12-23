from __future__ import annotations

import asyncio
from contextlib import ExitStack, asynccontextmanager, suppress
import csv
from datetime import datetime, timedelta, timezone
import io
import json
import logging
from typing import Any, Literal
from zoneinfo import ZoneInfo

import asyncpg
from fastapi import (
    Cookie,
    Depends,
    FastAPI,
    HTTPException,
    Query,
    Request,
    Response,
    WebSocket,
    WebSocketDisconnect,
    status,
)
from fastapi.encoders import jsonable_encoder
from fastapi.responses import JSONResponse, StreamingResponse
import httpx
from prometheus_client import CONTENT_TYPE_LATEST, generate_latest
from pydantic import BaseModel, Field
from sqlalchemy import desc, select, text
from sqlalchemy.dialects.postgresql import insert
from sqlalchemy.ext.asyncio import AsyncSession, async_sessionmaker, create_async_engine

from energy_domain.esp_logs import esp_log_segments
from energy_domain.notifications import (
    NOTIFICATION_CATALOG,
    NOTIFICATION_SETTINGS_KEY,
    discover_telegram_chats,
    format_telegram_event_message,
    mask_bot_token,
    normalize_notification_settings,
    send_telegram_message,
)

from companion_db.models import CompanionSetting, Device, EmsDecision, EmsEvent, SystemHealth
from energy_domain import SecretRedactingFilter
from energy_domain.water_heater import OVERRIDE_KEY, SETTINGS_KEY, WaterHeaterConfig, load_config

from .auth import (
    CSRF_COOKIE_NAME,
    SESSION_COOKIE_NAME,
    SessionInfo,
    authenticate_user,
    ensure_bootstrap_users,
    login_rate_limiter,
    require_admin_csrf,
    require_viewer,
    require_viewer_csrf,
    sign_session,
    verify_session,
)
from . import __version__
from .config import ApiSettings
from .pdf_export import build_simple_pdf
from .queries import (
    DEFAULT_MPPT_PV_CORRECTION_PCT,
    power_balance_hour,
    get_live_payload,
    get_system_resources,
    get_system_status,
    is_legacy_stride_gap,
    load_companion_settings,
    set_mppt_pv_correction_pct,
    query_analytics_report,
    query_battery_summary,
    query_comparison_summary,
    query_coverage_summary,
    query_decisions_and_intervals,
    query_decision_series,
    decision_runtime,
    query_economics_summary,
    query_native_transitions,
    query_operating_mode,
    query_energy_kpi,
    query_history,
    resolve_window,
    water_heater_day,
)

logging.basicConfig(
    level=logging.INFO,
    format="%(asctime)s %(levelname)s [%(name)s] %(message)s",
)
for handler in logging.getLogger().handlers:
    handler.addFilter(SecretRedactingFilter())

logger = logging.getLogger("companion.api")


class LiveBroadcaster:
    """Broadcasts PostgreSQL NOTIFY afore_live events to connected WebSocket & SSE clients."""

    def __init__(self) -> None:
        self._subscribers: set[asyncio.Queue[str]] = set()

    def subscribe(self) -> asyncio.Queue[str]:
        q: asyncio.Queue[str] = asyncio.Queue(maxsize=64)
        self._subscribers.add(q)
        return q

    def unsubscribe(self, q: asyncio.Queue[str]) -> None:
        self._subscribers.discard(q)

    def publish(self, message: str) -> None:
        for q in list(self._subscribers):
            if q.full():
                with suppress(asyncio.QueueEmpty):
                    q.get_nowait()
            with suppress(asyncio.QueueFull):
                q.put_nowait(message)


async def pg_notify_listener(dsn: str, broadcaster: LiveBroadcaster) -> None:
    raw_dsn = dsn.replace("postgresql+asyncpg://", "postgresql://")
    while True:
        conn: asyncpg.Connection | None = None
        try:
            conn = await asyncpg.connect(raw_dsn)

            def _on_notify(_conn: Any, _pid: int, _channel: str, payload: str) -> None:
                broadcaster.publish(payload)

            await conn.add_listener("afore_live", _on_notify)
            logger.info("Listening on PostgreSQL NOTIFY afore_live")
            while True:
                await asyncio.sleep(30)
                await conn.execute("SELECT 1")
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("NOTIFY listener interrupted (%s); retrying in 3s", exc)
            await asyncio.sleep(3)
        finally:
            if conn is not None:
                with suppress(Exception):
                    await conn.close()


class LoginRequest(BaseModel):
    username: str = Field(min_length=1, max_length=64)
    password: str = Field(min_length=1, max_length=128)


class SettingsPatchRequest(BaseModel):
    timezone: str | None = None
    locale: str | None = None
    theme: str | None = None
    units_power: str | None = None
    sem_concordance_watt_threshold: float | None = Field(default=None, ge=10.0, le=2000.0)
    mppt_pv_correction_pct: float | None = Field(default=None, ge=-30.0, le=15.0)
    retention_raw_mqtt_days: int | None = Field(default=None, ge=1, le=3650)
    # The hourly rollup re-reads the last 7 days: shorter raw retention would erase it.
    retention_telemetry_days: int | None = Field(default=None, ge=8, le=3650)
    retention_agg_1m_days: int | None = Field(default=None, ge=7, le=3650)


class UserPreferencesPayload(BaseModel):
    style: Literal["classic", "emerald"] = "classic"
    color_scheme: Literal["dark", "light", "system"] = "dark"
    density: Literal["comfortable", "compact"] = "comfortable"
    reduced_motion: bool = False
    dashboard_theme: Literal["current", "reactor", "schematic"] = "current"


async def _evening_telegram_digest_loop(app: FastAPI) -> None:
    """Sends a daily 20:30 local-time Telegram energy & savings digest when enabled."""
    last_sent_date: str | None = None
    while True:
        try:
            await asyncio.sleep(45)
            settings: ApiSettings = app.state.settings
            tz = ZoneInfo(settings.companion_timezone)
            now_local = datetime.now(tz)
            today_str = now_local.strftime("%Y-%m-%d")
            if last_sent_date == today_str:
                continue
            if now_local.hour != 20 or now_local.minute < 30 or now_local.minute > 35:
                continue
            async with app.state.session_factory() as db:
                notif = await _load_telegram_notification_settings(db)
                if not notif.get("enabled") or not notif.get("bot_token") or not notif.get("chat_id"):
                    last_sent_date = today_str
                    continue
                if not notif.get("events", {}).get("daily_digest", True):
                    last_sent_date = today_str
                    continue
                runtime = await load_companion_settings(db)
                t_raw = runtime.get("energy_tariffs") or runtime.get("tariffs") or {}
                imp_eur = float(t_raw.get("import_eur_kwh", 0.28))
                exp_eur = float(t_raw.get("export_eur_kwh", 0.10))
                econ = await query_economics_summary(
                    db, settings.device_id, settings.companion_timezone, imp_eur, exp_eur
                )
                live = await get_live_payload(
                    db,
                    settings.device_id,
                    tz_name=settings.companion_timezone,
                    battery_capacity_wh=settings.battery_capacity_wh,
                )
                today = econ["today"]
                soc = (live.get("telemetry") or {}).get("soc")
                pv_kwh = today.get("pv_kwh")
                ss_pct = today.get("self_sufficiency_pct")
                benefit = today.get("total_benefit_eur")
                detail = (
                    f"FV prodotto: {pv_kwh:.2f} kWh · Autosufficienza: {ss_pct:.0f}% · "
                    f"Beneficio oggi: +{benefit:.2f} € · SOC attuale: {soc if soc is not None else 'N/D'}%"
                    if pv_kwh is not None and ss_pct is not None and benefit is not None
                    else f"Riepilogo serale impianto completato · SOC attuale: {soc if soc is not None else 'N/D'}%"
                )
                msg = format_telegram_event_message(
                    event_type="DAILY_DIGEST",
                    severity="info",
                    title=f"Riepilogo serale ({now_local.strftime('%d/%m/%Y')})",
                    detail=detail,
                    tz_name=settings.companion_timezone,
                )
                ok, err = await send_telegram_message(notif["bot_token"], notif["chat_id"], msg)
                if ok:
                    last_sent_date = today_str
                else:
                    logger.warning("Evening Telegram digest failed: %s", err)
        except asyncio.CancelledError:
            raise
        except Exception as exc:
            logger.warning("Evening digest loop error: %s", exc, exc_info=True)


@asynccontextmanager
async def lifespan(app: FastAPI):
    settings = ApiSettings()
    engine = create_async_engine(settings.database_url, pool_pre_ping=True, pool_size=10, max_overflow=10)
    session_factory = async_sessionmaker(engine, expire_on_commit=False)
    broadcaster = LiveBroadcaster()

    app.state.settings = settings
    app.state.db_engine = engine
    app.state.session_factory = session_factory
    app.state.broadcaster = broadcaster

    for attempt in range(1, 15):
        try:
            async with session_factory() as session:
                await ensure_bootstrap_users(
                    session,
                    admin_user=settings.companion_admin_user,
                    admin_password=settings.companion_admin_password,
                    viewer_user=settings.companion_viewer_user,
                    viewer_password=settings.companion_viewer_password,
                )
            break
        except Exception as exc:
            logger.info("Waiting for DB bootstrap (%d/15): %s", attempt, exc)
            await asyncio.sleep(2)

    listener_task = asyncio.create_task(pg_notify_listener(settings.database_url, broadcaster))
    digest_task = asyncio.create_task(_evening_telegram_digest_loop(app))
    try:
        yield
    finally:
        listener_task.cancel()
        digest_task.cancel()
        with suppress(asyncio.CancelledError):
            await listener_task
        with suppress(asyncio.CancelledError):
            await digest_task
        await engine.dispose()


app = FastAPI(
    title="Afore EMS Companion API",
    version=__version__,
    description="Telemetry, history and decision audit API. EMS commands go through the ESP32, never to Modbus.",
    lifespan=lifespan,
)


async def get_db(request: Request) -> AsyncSession:
    async with request.app.state.session_factory() as session:
        yield session


@app.get("/api/v1/health")
async def health(db: AsyncSession = Depends(get_db)) -> dict[str, Any]:
    db_ok = False
    operating_mode: str | None = None
    try:
        operating_mode = (await db.execute(select(Device.operating_mode).limit(1))).scalar_one_or_none()
        db_ok = True
    except Exception:
        db_ok = False
    return {
        "status": "ok" if db_ok else "degraded",
        "database": "online" if db_ok else "offline",
        "operating_mode": operating_mode,
        "read_only": False,
        "modbus_write_capable": False,
        "version": __version__,
        "timestamp": datetime.now(timezone.utc).isoformat(),
    }


@app.get("/metrics")
async def metrics() -> Response:
    return Response(content=generate_latest(), media_type=CONTENT_TYPE_LATEST)


@app.post("/api/v1/auth/login")
async def login(
    body: LoginRequest,
    request: Request,
    response: Response,
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    client_ip = request.client.host if request.client else "unknown"
    login_rate_limiter.check(client_ip)

    user = await authenticate_user(db, body.username, body.password)
    if user is None:
        login_rate_limiter.record_failure(client_ip)
        raise HTTPException(status_code=status.HTTP_401_UNAUTHORIZED, detail="Credenziali non valide")
    login_rate_limiter.reset(client_ip)

    cfg: ApiSettings = request.app.state.settings
    token, csrf = sign_session(user.username, user.role, cfg.companion_secret_key, cfg.companion_session_ttl_hours)
    response.set_cookie(
        SESSION_COOKIE_NAME,
        token,
        httponly=True,
        samesite="lax",
        secure=cfg.companion_cookie_secure,
        max_age=cfg.companion_session_ttl_hours * 3600,
    )
    response.set_cookie(
        CSRF_COOKIE_NAME,
        csrf,
        httponly=False,
        samesite="lax",
        secure=cfg.companion_cookie_secure,
        max_age=cfg.companion_session_ttl_hours * 3600,
    )
    return {"username": user.username, "role": user.role, "csrf_token": csrf}


@app.post("/api/v1/auth/logout")
async def logout(response: Response) -> dict[str, bool]:
    response.delete_cookie(SESSION_COOKIE_NAME)
    response.delete_cookie(CSRF_COOKIE_NAME)
    return {"logged_out": True}


@app.get("/api/v1/auth/me")
async def auth_me(
    request: Request,
    session_cookie: str | None = Cookie(default=None, alias=SESSION_COOKIE_NAME),
) -> dict[str, Any]:
    info = verify_session(session_cookie, request.app.state.settings.companion_secret_key)
    if info is None:
        return {"authenticated": False, "username": None, "role": None, "csrf_token": None}
    return {"authenticated": True, "username": info.username, "role": info.role, "csrf_token": info.csrf_token}


def _user_prefs_key(username: str) -> str:
    return f"user_prefs:{username}"


@app.get("/api/v1/user/preferences")
async def get_user_preferences(
    user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    row = await db.get(CompanionSetting, _user_prefs_key(user.username))
    defaults = UserPreferencesPayload()
    if row is not None and isinstance(row.value_json, dict):
        try:
            defaults = UserPreferencesPayload.model_validate(row.value_json)
        except Exception:
            defaults = UserPreferencesPayload()
    return {**defaults.model_dump(), "username": user.username}


@app.put("/api/v1/user/preferences")
async def put_user_preferences(
    body: UserPreferencesPayload,
    user: SessionInfo = Depends(require_viewer_csrf),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    payload = body.model_dump()
    stmt = (
        insert(CompanionSetting)
        .values(key=_user_prefs_key(user.username), value_json=payload)
        .on_conflict_do_update(
            index_elements=["key"],
            set_={"value_json": payload, "updated_at": datetime.now(timezone.utc)},
        )
    )
    await db.execute(stmt)
    await db.commit()
    return {**payload, "username": user.username}


@app.get("/api/v1/economics")
async def get_economics_summary(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    runtime = await load_companion_settings(db)
    t_raw = runtime.get("energy_tariffs") or runtime.get("tariffs") or {}
    imp_eur = float(t_raw.get("import_eur_kwh", 0.28))
    exp_eur = float(t_raw.get("export_eur_kwh", 0.10))
    return await query_economics_summary(db, cfg.device_id, cfg.companion_timezone, imp_eur, exp_eur)


@app.get("/api/v1/system/status")
async def system_status(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    return await get_system_status(db, request.app.state.settings.device_id)


@app.get("/api/v1/system/resources")
async def system_resources(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    sys_status = await get_system_status(db, request.app.state.settings.device_id)
    return await get_system_resources(db, sys_status)


@app.get("/api/v1/live")
async def live(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    runtime = await load_companion_settings(db)
    tz_name = runtime.get("timezone", {}).get("value", cfg.companion_timezone)
    return await get_live_payload(
        db,
        cfg.device_id,
        tz_name=tz_name,
        battery_capacity_wh=cfg.battery_capacity_wh,
    )


@app.get("/api/v1/diagnostics/esp-logs")
def export_esp_logs(_user: SessionInfo = Depends(require_viewer)) -> StreamingResponse:
    stack = ExitStack()
    snapshots = []
    try:
        for path in esp_log_segments():
            try:
                stream = stack.enter_context(path.open("rb"))
            except FileNotFoundError:
                # The collector may rotate the oldest segment during enumeration.
                continue
            size = stream.seek(0, 2)
            offset = max(0, size - 4096)
            stream.seek(offset)
            end = stream.read(size - offset).rfind(b"\n")
            if end >= 0:
                stream.seek(0)
                snapshots.append((stream, offset + end + 1))
        if not snapshots:
            raise HTTPException(status_code=404, detail="Nessun log ESP32 registrato")
    except BaseException:
        stack.close()
        raise

    def chunks():
        with stack:
            for stream, remaining in snapshots:
                while remaining:
                    chunk = stream.read(min(remaining, 64 * 1024))
                    if not chunk:
                        break
                    remaining -= len(chunk)
                    yield chunk

    stamp = datetime.now(timezone.utc).strftime("%Y%m%dT%H%M%SZ")
    return StreamingResponse(
        chunks(),
        media_type="text/plain; charset=utf-8",
        headers={"Content-Disposition": f'attachment; filename="esp32-log-{stamp}.log"', "Cache-Control": "no-store"},
    )


@app.get("/api/v1/diagnostics/power-balance")
async def power_balance(
    request: Request,
    format: str = "json",
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> Response:
    rows = await power_balance_hour(db, request.app.state.settings.device_id)
    if format != "csv":
        return JSONResponse({"rows": rows})
    output = io.StringIO()
    writer = csv.DictWriter(output, fieldnames=list(rows[0]) if rows else ["sample_utc"])
    writer.writeheader()
    writer.writerows(rows)
    return Response("\ufeff" + output.getvalue(), media_type="text/csv",
                    headers={"Content-Disposition": 'attachment; filename="bilancio-ultima-ora.csv"'})


@app.websocket("/api/v1/ws/live")
async def ws_live(websocket: WebSocket) -> None:
    cfg: ApiSettings = websocket.app.state.settings
    cookie = websocket.cookies.get(SESSION_COOKIE_NAME)
    if verify_session(cookie, cfg.companion_secret_key) is None:
        # Refusing the handshake would reach the browser as a generic 1006: accept, then say why.
        await websocket.accept()
        await websocket.close(code=4401)
        return

    await websocket.accept()
    q = websocket.app.state.broadcaster.subscribe()
    try:
        async with websocket.app.state.session_factory() as db:
            payload = await get_live_payload(db, cfg.device_id, tz_name=cfg.companion_timezone, battery_capacity_wh=cfg.battery_capacity_wh)
            await websocket.send_json({"type": "snapshot", "data": payload})

        while True:
            try:
                _event = await asyncio.wait_for(q.get(), timeout=15.0)
                async with websocket.app.state.session_factory() as db:
                    payload = await get_live_payload(db, cfg.device_id, tz_name=cfg.companion_timezone, battery_capacity_wh=cfg.battery_capacity_wh)
                await websocket.send_json({"type": "update", "data": payload})
            except asyncio.TimeoutError:
                await websocket.send_json({"type": "heartbeat", "timestamp": datetime.now(timezone.utc).isoformat()})
    except WebSocketDisconnect:
        pass
    finally:
        websocket.app.state.broadcaster.unsubscribe(q)


@app.get("/api/v1/stream/live")
async def sse_live(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
) -> StreamingResponse:
    cfg: ApiSettings = request.app.state.settings
    broadcaster: LiveBroadcaster = request.app.state.broadcaster
    q = broadcaster.subscribe()

    async def event_stream():
        try:
            async with request.app.state.session_factory() as db:
                snap = await get_live_payload(db, cfg.device_id, tz_name=cfg.companion_timezone, battery_capacity_wh=cfg.battery_capacity_wh)
                yield f"event: snapshot\ndata: {json.dumps(snap)}\n\n"
            while True:
                if await request.is_disconnected():
                    break
                try:
                    await asyncio.wait_for(q.get(), timeout=15.0)
                    async with request.app.state.session_factory() as db:
                        snap = await get_live_payload(db, cfg.device_id, tz_name=cfg.companion_timezone, battery_capacity_wh=cfg.battery_capacity_wh)
                    yield f"event: update\ndata: {json.dumps(snap)}\n\n"
                except asyncio.TimeoutError:
                    yield f"event: ping\ndata: {json.dumps({'ts': datetime.now(timezone.utc).isoformat()})}\n\n"
        finally:
            broadcaster.unsubscribe(q)

    return StreamingResponse(event_stream(), media_type="text/event-stream")


@app.get("/api/v1/history")
async def history(
    request: Request,
    range: str = Query(default="today", pattern="^(1h|3h|6h|12h|today|yesterday|7d|30d|12m|custom)$"),
    start: str | None = None,
    end: str | None = None,
    bucket: str = Query(default="auto", pattern="^(auto|1m|5m|15m|1h|1d)$"),
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    s, e, auto_bucket = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)
    chosen_bucket = auto_bucket if bucket == "auto" else bucket
    return await query_history(db, cfg.device_id, s, e, chosen_bucket)


@app.get("/api/v1/decisions")
async def decisions(
    request: Request,
    range: str = Query(default="today", pattern="^(15m|1h|today|yesterday|3d|7d|30d|12m|custom)$"),
    start: str | None = None,
    end: str | None = None,
    strategy: str | None = None,
    safety_only: bool = False,
    limit: int = Query(default=200, ge=1, le=1000),
    offset: int = Query(default=0, ge=0),
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    s, e, _ = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)
    result = await query_decisions_and_intervals(
        db,
        cfg.device_id,
        s,
        e,
        strategy=strategy,
        safety_only=safety_only,
        limit=limit,
        offset=offset,
    )
    mqtt_config = await db.get(CompanionSetting, "mqtt_config")
    base_topic = _merge_mqtt_config(cfg, mqtt_config.value_json if mqtt_config else None)["base_topic"]
    result["native_transitions"] = await query_native_transitions(db, f"{base_topic}/system/manual", s, e)
    return result


@app.get("/api/v1/decisions/series")
async def decision_series(
    request: Request,
    range: str = Query(default="today", pattern="^(15m|1h|today|yesterday|3d|7d|custom)$"),
    start: str | None = None,
    end: str | None = None,
    strategy: str | None = None,
    safety_only: bool = False,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    if range == "custom" and not (start and end):
        raise HTTPException(422, "Indicare inizio e fine")
    try:
        s, e, _ = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)
    except ValueError as exc:
        raise HTTPException(422, "Intervallo non valido") from exc
    if e <= s:
        raise HTTPException(422, "La fine deve seguire l'inizio")
    return await query_decision_series(db, cfg.device_id, s, e, range, strategy, safety_only)


@app.get("/api/v1/decisions/{decision_id}")
async def decision_detail(
    decision_id: str,
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    dev = request.app.state.settings.device_id
    q = select(EmsDecision).where(EmsDecision.device_id == dev)
    if ":" in decision_id:
        boot_id, seq_str = decision_id.rsplit(":", 1)
        try:
            seq = int(seq_str)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="ID decisione non valido") from exc
        q = q.where(EmsDecision.boot_id == boot_id, EmsDecision.seq == seq)
    else:
        try:
            seq = int(decision_id)
        except ValueError as exc:
            raise HTTPException(status_code=400, detail="ID decisione non valido") from exc
        q = q.where(EmsDecision.seq == seq)

    row = (await db.execute(q.order_by(desc(EmsDecision.source_timestamp)).limit(1))).scalar_one_or_none()
    if row is None:
        raise HTTPException(status_code=404, detail="Decisione non trovata")

    return {
        "id": f"{row.boot_id}:{row.seq}",
        "seq": row.seq,
        "boot_id": row.boot_id,
        "source_timestamp": row.source_timestamp.isoformat(),
        "received_at": row.received_at.isoformat() if row.received_at else None,
        "uptime_ms": row.uptime_ms,
        "time_source": row.time_source,
        "time_valid": row.time_valid,
        "strategy": row.strategy,
        "configured_strategy": row.configured_strategy,
        "previous_strategy": row.previous_strategy,
        "state": row.state,
        "transition": row.transition,
        "telemetry": {
            "soc": row.soc,
            "pv_w": row.pv_w,
            "load_w": row.load_w,
            "battery_w": row.battery_w,
            "grid_w": row.grid_w,
            "quality": row.quality_json,
        },
        "ha_inputs": row.ha_inputs_json,
        "candidate_w": row.candidate_w,
        "limited_w": row.limited_w,
        "simulated_w": row.simulated_w,
        "safety_min_w": row.safety_min_w,
        "safety_max_w": row.safety_max_w,
        "safety_reason": row.safety_reason,
        "reason": row.reason,
        **decision_runtime(row),
        "aux1": row.aux1,
        "raw_payload": row.raw_payload_json,
    }


@app.get("/api/v1/events")
async def events(
    request: Request,
    range: str = Query(default="today", pattern="^(15m|1h|today|yesterday|3d|7d|30d|12m|custom)$"),
    start: str | None = None,
    end: str | None = None,
    event_type: str | None = None,
    limit: int = Query(default=200, ge=1, le=1000),
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    s, e, _ = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)
    q = select(EmsEvent).where(
        EmsEvent.device_id == cfg.device_id,
        EmsEvent.occurred_at >= s,
        EmsEvent.occurred_at <= e,
    )
    if event_type:
        q = q.where(EmsEvent.event_type == event_type)
    rows = (await db.execute(q.order_by(desc(EmsEvent.occurred_at)).limit(limit))).scalars().all()
    return {
        "events": [
            {
                "id": ev.id,
                "occurred_at": ev.occurred_at.isoformat(),
                "boot_id": ev.boot_id,
                "event_type": ev.event_type,
                "severity": ev.severity,
                "title": ev.title,
                "detail": ev.detail,
                "metadata": ev.metadata_json,
                "legacy_stride_gap": is_legacy_stride_gap(ev.event_type, ev.title, ev.detail),
            }
            for ev in rows
        ]
    }


@app.get("/api/v1/kpi")
async def kpi(
    request: Request,
    range: str = Query(default="today", pattern="^(today|yesterday|7d|30d|12m|custom)$"),
    start: str | None = None,
    end: str | None = None,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    s, e, _ = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)
    energy = await query_energy_kpi(db, cfg.device_id, s, e, battery_capacity_wh=cfg.battery_capacity_wh)
    coverage = None
    if range == "today":
        coverage = await query_coverage_summary(db, cfg.device_id, s, datetime.now(timezone.utc), energy)
        if coverage.get("coverage_since_first_sample_pct") is not None:
            energy["data_availability_pct"] = coverage["coverage_since_first_sample_pct"]
    report = await query_analytics_report(db, cfg.device_id, s, e, tz_name=cfg.companion_timezone, battery_capacity_wh=cfg.battery_capacity_wh)
    return {"period": {"start": s.isoformat(), "end": e.isoformat()}, "energy": energy, "coverage": coverage, "analytics": report}


@app.get("/api/v1/comparison")
async def comparison(
    request: Request,
    range: str = Query(default="today", pattern="^(today|yesterday|7d|30d|12m|custom)$"),
    start: str | None = None,
    end: str | None = None,
    watt_threshold: float | None = Query(default=None, ge=10.0, le=2000.0),
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    runtime = await load_companion_settings(db)
    saved_thresh = runtime.get("sem_concordance_watt_threshold", {}).get("value", cfg.sem_concordance_watt_threshold)
    threshold = watt_threshold if watt_threshold is not None else float(saved_thresh)
    s, e, _ = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)
    return await query_comparison_summary(db, cfg.device_id, s, e, watt_threshold=threshold)


@app.get("/api/v1/battery")
async def battery(
    request: Request,
    range: str = Query(default="today", pattern="^(today|yesterday|7d|30d|12m|custom)$"),
    start: str | None = None,
    end: str | None = None,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    s, e, _ = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)
    return await query_battery_summary(db, cfg.device_id, s, e, battery_capacity_wh=cfg.battery_capacity_wh)


@app.get("/api/v1/reports")
async def reports(
    request: Request,
    range: str = Query(default="today", pattern="^(today|yesterday|7d|30d|12m|custom)$"),
    start: str | None = None,
    end: str | None = None,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    s, e, _ = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)
    report = await query_analytics_report(
        db,
        cfg.device_id,
        s,
        e,
        tz_name=cfg.companion_timezone,
        battery_capacity_wh=cfg.battery_capacity_wh,
        watt_threshold=cfg.sem_concordance_watt_threshold,
    )
    sys_status = await get_system_status(db, cfg.device_id)
    report["system"] = sys_status
    return report


def _mode_description(mode: str | None, live_pct: float | None) -> str:
    if mode == "LIVE":
        return "LIVE (controllo attivo sull'inverter)"
    if mode == "SHADOW":
        return "SHADOW (decisioni simulate, nessun comando applicato)"
    if mode == "MISTA":
        return f"MISTA (LIVE per il {live_pct}% dei campioni)"
    return "non disponibile (nessun campione nel periodo)"


@app.get("/api/v1/export")
async def export_data(
    request: Request,
    format: str = Query(default="json", pattern="^(json|csv|pdf)$"),
    scope: str = Query(default="history", pattern="^(history|decisions|comparison|report)$"),
    range: str = Query(default="today", pattern="^(today|yesterday|7d|30d|12m|custom)$"),
    start: str | None = None,
    end: str | None = None,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> Response:
    cfg: ApiSettings = request.app.state.settings
    s, e, bucket = resolve_window(range, tz_name=cfg.companion_timezone, start_iso=start, end_iso=end)

    if scope == "history":
        data = await query_history(db, cfg.device_id, s, e, bucket, tz_name=cfg.companion_timezone)
        rows = data["series"]
    elif scope == "decisions":
        data = await query_decisions_and_intervals(db, cfg.device_id, s, e, limit=1000)
        rows = data["decisions"]
    elif scope == "comparison":
        data = await query_comparison_summary(db, cfg.device_id, s, e, watt_threshold=cfg.sem_concordance_watt_threshold)
        rows = data["series"]
    else:
        data = await query_analytics_report(db, cfg.device_id, s, e, tz_name=cfg.companion_timezone, battery_capacity_wh=cfg.battery_capacity_wh)
        rows = [data]

    period_mode = await query_operating_mode(db, cfg.device_id, s, e)
    filename = f"afore-companion-{scope}-{range}.{format}"
    if format == "json":
        return JSONResponse(
            content=jsonable_encoder(
                {
                    "operating_mode": period_mode["mode"],
                    "live_pct": period_mode["live_pct"],
                    "scope": scope,
                    "data": data,
                }
            ),
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    if format == "csv":
        buf = io.StringIO()
        if rows and isinstance(rows[0], dict):
            flat_rows = rows
            if scope == "report":
                flat_rows = [
                    {
                        "start": data["period"]["start"],
                        "end": data["period"]["end"],
                        "operating_mode": data["operating_mode"],
                        "live_pct": data["live_pct"],
                        **{k: v for k, v in data["energy"].items() if not isinstance(v, dict)},
                        "concordance_pct": data["comparison"]["concordance_pct"],
                        "availability_pct": data["data_quality"]["availability_pct"],
                    }
                ]
            headers_csv = list(flat_rows[0].keys())
            writer = csv.DictWriter(buf, fieldnames=headers_csv)
            writer.writeheader()
            for r in flat_rows:
                writer.writerow({k: ("" if v is None else v) for k, v in r.items()})
        return Response(
            content=buf.getvalue(),
            media_type="text/csv; charset=utf-8",
            headers={"Content-Disposition": f'attachment; filename="{filename}"'},
        )

    # PDF report export
    rep = data if scope == "report" else await query_analytics_report(db, cfg.device_id, s, e)
    en = rep["energy"]
    cmp_kpi = rep["comparison"]
    dq = rep["data_quality"]
    pdf_lines = [
        f"Periodo: {rep['period']['start']} -> {rep['period']['end']}",
        f"Modalita: {_mode_description(rep['operating_mode'], rep['live_pct'])}",
        "",
        "--- RIEPILOGO ENERGETICO ---",
        f"Produzione FV: {en.get('pv_kwh')} kWh (misurato)",
        f"Consumo casa: {en.get('load_kwh')} kWh (derivato)",
        f"Importazione rete: {en.get('grid_import_kwh')} kWh | Esportazione: {en.get('grid_export_kwh')} kWh",
        f"Batteria carica / scarica: {en.get('battery_charge_kwh')} / {en.get('battery_discharge_kwh')} kWh",
        f"Autoconsumo: {en.get('self_consumption_pct')}% | Autosufficienza: {en.get('self_sufficiency_pct')}%",
        "",
        "--- CONFRONTO SEM / ESP ---",
        f"Concordanza: {cmp_kpi.get('concordance_pct')}% ({cmp_kpi.get('concordant_points')}/{cmp_kpi.get('comparable_points')})",
        f"Differenza media: {cmp_kpi.get('mean_watt_diff')} W | P95: {cmp_kpi.get('p95_watt_diff')} W",
        f"Interventi Safety: {cmp_kpi.get('safety_interventions')}",
        "",
        "--- QUALITA DATI ---",
        f"Campioni telemetria: {dq.get('telemetry_samples')} | Disponibilita: {dq.get('availability_pct')}%",
        f"Gap secondi: {dq.get('gap_seconds')} s | Riavvii ESP: {dq.get('esp_reboots')}",
    ]
    pdf_bytes = build_simple_pdf("Afore EMS Companion - Report Energetico", pdf_lines)
    return Response(
        content=pdf_bytes,
        media_type="application/pdf",
        headers={"Content-Disposition": f'attachment; filename="{filename}"'},
    )


@app.get("/api/v1/settings")
async def get_settings(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    runtime = await load_companion_settings(db)
    sys_status = await get_system_status(db, cfg.device_id)
    comps = sys_status["components"]
    resources = await get_system_resources(db, sys_status)
    retention = await read_retention_days(db)

    return {
        "operating_mode": sys_status["operating_mode"],
        "live_control_available": True,
        "companion": {
            "timezone": runtime.get("timezone", {}).get("value", cfg.companion_timezone),
            "locale": runtime.get("locale", {}).get("value", cfg.companion_locale),
            "theme": runtime.get("theme", {}).get("value", "dark"),
            "units_power": runtime.get("units_power", {}).get("value", "kW"),
            "sem_concordance_watt_threshold": runtime.get("sem_concordance_watt_threshold", {}).get(
                "value", cfg.sem_concordance_watt_threshold
            ),
            "mppt_pv_correction_pct": runtime.get("mppt_pv_correction_pct", {}).get(
                "value", DEFAULT_MPPT_PV_CORRECTION_PCT
            ),
        },
        "retention": {
            "raw_mqtt_days": retention.get("retention_raw_mqtt_days", cfg.retention_raw_mqtt_days),
            "telemetry_days": retention.get("retention_telemetry_days", cfg.retention_telemetry_days),
            "agg_1m_days": retention.get("retention_agg_1m_days", cfg.retention_agg_1m_days),
            "decisions_days": cfg.retention_decisions_days,
            "backup_retention_days": cfg.backup_retention_days,
        },
        "resources": resources,
        "integrations": {
            "mqtt": {
                "enabled": cfg.mqtt_enabled,
                "host": cfg.mqtt_host,
                "port": cfg.mqtt_port,
                "base_topic": cfg.mqtt_base_topic,
                "username_configured": bool(cfg.mqtt_user),
                "password_configured": bool(cfg.mqtt_password),
                "status": comps["mqtt"]["status"],
                "last_connected_at": comps["mqtt"]["recorded_at"],
                "last_error": comps["mqtt"]["detail"].get("error"),
            },
            "esp32": {
                "enabled": cfg.esp32_enabled,
                "url": cfg.esp32_url,
                "username": cfg.esp32_username,
                "password_configured": bool(cfg.esp32_password),
                "status": comps["esp32"]["status"],
                "last_connected_at": comps["esp32"]["recorded_at"],
                "last_error": comps["esp32"]["detail"].get("error"),
            },
            "home_assistant": {
                "mqtt_inputs_active": comps["home_assistant"]["status"] == "online",
                "rest_fallback_enabled": cfg.ha_rest_enabled,
                "url": cfg.ha_url if cfg.ha_rest_enabled else None,
                "token_configured": bool(cfg.ha_token),
                "status": comps["home_assistant"]["status"],
                "last_seen_at": comps["home_assistant"]["recorded_at"],
            },
            "database": comps["database"],
        },
    }


RETENTION_TABLES = {
    "retention_raw_mqtt_days": "mqtt_messages",
    "retention_telemetry_days": "telemetry_samples",
    "retention_agg_1m_days": "telemetry_1m",
}


async def read_retention_days(db: AsyncSession) -> dict[str, int]:
    """Retention actually enforced by TimescaleDB, keyed like RETENTION_TABLES."""
    rows = (
        await db.execute(
            text(
                """
                SELECT COALESCE(ca.view_name, j.hypertable_name) AS name,
                       EXTRACT(EPOCH FROM (j.config->>'drop_after')::interval) / 86400 AS days
                FROM timescaledb_information.jobs j
                LEFT JOIN timescaledb_information.continuous_aggregates ca
                       ON ca.materialization_hypertable_name = j.hypertable_name
                WHERE j.proc_name = 'policy_retention'
                """
            )
        )
    ).all()
    by_table = {r.name: int(r.days) for r in rows if r.days is not None}
    return {key: by_table[table] for key, table in RETENTION_TABLES.items() if table in by_table}


async def apply_retention_days(db: AsyncSession, updates: dict[str, Any]) -> None:
    for key, table in RETENTION_TABLES.items():
        if key in updates:
            await db.execute(text(f"SELECT remove_retention_policy('{table}', if_exists => TRUE)"))
            await db.execute(
                text(f"SELECT add_retention_policy('{table}', make_interval(days => :days))"), {"days": int(updates[key])}
            )


@app.patch("/api/v1/settings")
async def patch_settings(
    body: SettingsPatchRequest,
    _admin: SessionInfo = Depends(require_admin_csrf),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    updates = body.model_dump(exclude_none=True)
    for k, v in updates.items():
        stmt = (
            insert(CompanionSetting)
            .values(key=k, value_json={"value": v})
            .on_conflict_do_update(
                index_elements=["key"],
                set_={"value_json": {"value": v}, "updated_at": datetime.now(timezone.utc)},
            )
        )
        await db.execute(stmt)
    current = await read_retention_days(db) if RETENTION_TABLES.keys() & updates.keys() else {}
    await apply_retention_days(db, {k: v for k, v in updates.items() if k in RETENTION_TABLES and current.get(k) != v})
    await db.commit()
    if "mppt_pv_correction_pct" in updates:
        set_mppt_pv_correction_pct(float(updates["mppt_pv_correction_pct"]))
    return {"updated": list(updates.keys())}


@app.post("/api/v1/settings/test-connection")
async def test_connection(
    request: Request,
    target: str = Query(pattern="^(esp32|database)$"),
    _admin: SessionInfo = Depends(require_admin_csrf),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    if target == "database":
        await db.execute(text("SELECT 1"))
        return {"target": "database", "ok": True, "detail": "TimescaleDB reachable"}

    auth = httpx.BasicAuth(cfg.esp32_username, cfg.esp32_password) if cfg.esp32_password else None
    try:
        async with httpx.AsyncClient(
            base_url=cfg.esp32_url,
            auth=auth,
            timeout=4.0,
        ) as client:
            r = await client.get("/api/v1/health")
            r.raise_for_status()
            info = r.json()
        return {
            "target": "esp32",
            "ok": True,
            "firmware": info.get("firmware"),
            "mode": info.get("mode"),
        }
    except Exception as exc:
        return {"target": "esp32", "ok": False, "detail": str(exc)[:160]}


def _esp_client(cfg: ApiSettings, timeout: float) -> httpx.AsyncClient:
    auth = httpx.BasicAuth(cfg.esp32_username, cfg.esp32_password) if cfg.esp32_password else None
    return httpx.AsyncClient(
        base_url=cfg.esp32_url, auth=auth, timeout=timeout, headers={"X-Requested-With": "AforeEMS"}
    )


def _esp_rejection(cfg: ApiSettings, response: httpx.Response, action: str) -> HTTPException:
    if response.status_code == 401:
        hint = (
            "la password ESP32_PASSWORD del Companion non corrisponde a quella dell'ESP32"
            if cfg.esp32_password
            else "imposta ESP32_PASSWORD nel file .env del Companion"
        )
        return HTTPException(status_code=502, detail=f"{action}: l'ESP32 richiede la password admin ({hint}).")
    return HTTPException(status_code=400, detail=f"{action}: {response.text[:160]}")


class EmsPolicyUpdateRequest(BaseModel):
    strategy: int | None = Field(default=None, ge=0, le=5)
    delegate_native_self_use: int | None = Field(default=None, ge=0, le=1)
    surplus_only: int | None = Field(default=None, ge=0, le=1)
    grid_charge: int | None = Field(default=None, ge=0, le=1)
    charge_a: int | None = Field(default=None, ge=0, le=500)
    discharge_a: int | None = Field(default=None, ge=0, le=500)
    charge_w: int | None = Field(default=None, ge=0, le=20000)
    charge_first_w: int | None = Field(default=None, ge=0, le=20000)
    target_w: int | None = Field(default=None, ge=0, le=20000)
    soc_min: int | None = Field(default=None, ge=0, le=99)
    summer_soc_min: int | None = Field(default=None, ge=0, le=99)
    winter_soc_min: int | None = Field(default=None, ge=0, le=99)
    soc_target: int | None = Field(default=None, ge=1, le=100)
    predictive: int | None = Field(default=None, ge=0, le=1)
    auto_season: int | None = Field(default=None, ge=0, le=1)
    deadline_minute: int | None = Field(default=None, ge=0, le=1439)
    anticipation_min: int | None = Field(default=None, ge=0, le=180)
    low_sun_kwh: int | None = Field(default=None, ge=0, le=100)
    full_hold_s: int | None = Field(default=None, ge=1, le=86400)
    winter_start: int | None = Field(default=None, ge=101, le=1231)
    winter_end: int | None = Field(default=None, ge=101, le=1231)
    surplus_damping: int | None = Field(default=None, ge=0, le=1)
    fog_protection: int | None = Field(default=None, ge=0, le=1)
    fog_use_ha: int | None = Field(default=None, ge=0, le=1)
    fog_on_spread_x10: int | None = Field(default=None, ge=0, le=100)
    fog_on_rad_w: int | None = Field(default=None, ge=0, le=1000)
    fog_on_max_hour: int | None = Field(default=None, ge=0, le=24)
    fog_off_rad_w: int | None = Field(default=None, ge=50, le=1200)
    fog_off_spread_x10: int | None = Field(default=None, ge=0, le=150)
    fog_off_combo_rad_w: int | None = Field(default=None, ge=0, le=1000)
    fog_off_ratio_pct: int | None = Field(default=None, ge=10, le=150)
    deadband_w: int | None = Field(default=None, ge=0, le=1000)
    ramp_w_s: int | None = Field(default=None, ge=1, le=20000)
    export_limit_w: int | None = Field(default=None, ge=0, le=20000)


@app.get("/api/v1/ems/policy")
async def get_esp32_ems_policy(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    try:
        async with _esp_client(cfg, 5.0) as client:
            r_pol = await client.get("/api/v1/ems/policy")
            r_pol.raise_for_status()
            policy = r_pol.json()
            manual: dict[str, Any] = {}
            decision: dict[str, Any] = {}
            try:
                r_man = await client.get("/api/v1/manual")
                if r_man.is_success:
                    manual = r_man.json()
            except Exception:
                pass
            try:
                r_dec = await client.get("/api/v1/ems/decision")
                if r_dec.is_success:
                    decision = r_dec.json()
            except Exception:
                pass
        return {"policy": policy, "manual": manual, "decision": decision}
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Impossibile leggere policy da ESP32: {str(exc)[:160]}") from exc


@app.post("/api/v1/ems/policy")
async def update_esp32_ems_policy(
    body: EmsPolicyUpdateRequest,
    request: Request,
    _admin: SessionInfo = Depends(require_admin_csrf),
) -> dict[str, Any]:
    updates = body.model_dump(exclude_none=True)
    if not updates:
        raise HTTPException(status_code=400, detail="Nessun parametro EMS da aggiornare")
    if (
        body.fog_off_rad_w is not None
        and body.fog_on_rad_w is not None
        and body.fog_off_rad_w < body.fog_on_rad_w
    ):
        raise HTTPException(status_code=400, detail="fog_off_rad_w deve essere >= fog_on_rad_w")
    if (
        body.fog_off_spread_x10 is not None
        and body.fog_on_spread_x10 is not None
        and body.fog_off_spread_x10 < body.fog_on_spread_x10
    ):
        raise HTTPException(status_code=400, detail="fog_off_spread_x10 deve essere >= fog_on_spread_x10")
    cfg: ApiSettings = request.app.state.settings
    form_body = "&".join(f"{k}={int(v)}" for k, v in updates.items())
    try:
        async with _esp_client(cfg, 6.0) as client:
            r = await client.post(
                "/api/v1/ems/policy",
                content=form_body,
                headers={"Content-Type": "application/x-www-form-urlencoded"},
            )
            if not r.is_success:
                raise _esp_rejection(cfg, r, "Parametri rifiutati")
            return {"ok": True, "updated": list(updates.keys()), "policy": r.json()}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Errore invio policy a ESP32: {str(exc)[:160]}") from exc


class AuxControlRequest(BaseModel):
    on: bool
    auto_off_s: int = Field(default=0, ge=0, le=86400)


class MqttSettingsUpdateRequest(BaseModel):
    enabled: bool = True
    host: str = Field(default="", max_length=255)
    port: int = Field(default=1883, ge=1, le=65535)
    tls: bool = False
    username: str = Field(default="", max_length=128)
    password: str | None = Field(default=None, max_length=256)
    clear_password: bool = False
    base_topic: str = Field(default="afore/afore-ems/v1", max_length=255)
    publish_enabled: bool = True
    publish_prefix: str = Field(default="companion", max_length=64)
    publish_interval_s: int = Field(default=20, ge=10, le=3600)
    ha_discovery_enabled: bool = True
    ha_discovery_prefix: str = Field(default="homeassistant", max_length=64)


def _merge_mqtt_config(cfg: ApiSettings, stored: dict[str, Any] | None) -> dict[str, Any]:
    s = stored if isinstance(stored, dict) else {}
    raw_pwd = s.get("password") if "password" in s else cfg.mqtt_password
    return {
        "enabled": bool(s.get("enabled", cfg.mqtt_enabled)),
        "host": str(s.get("host", cfg.mqtt_host) or "").strip(),
        "port": int(s.get("port", cfg.mqtt_port) or 1883),
        "tls": bool(s.get("tls", False)),
        "username": str(s.get("username", cfg.mqtt_user) or "").strip(),
        "password_configured": bool(raw_pwd),
        "base_topic": str(s.get("base_topic", cfg.mqtt_base_topic) or "afore/afore-ems/v1").strip().strip("/"),
        "publish_enabled": bool(s.get("publish_enabled", True)),
        "publish_prefix": str(s.get("publish_prefix", "companion") or "companion").strip().strip("/"),
        "publish_interval_s": max(10, min(3600, int(s.get("publish_interval_s", 20) or 20))),
        "ha_discovery_enabled": bool(s.get("ha_discovery_enabled", True)),
        "ha_discovery_prefix": str(s.get("ha_discovery_prefix", "homeassistant") or "homeassistant").strip().strip("/"),
    }


@app.get("/api/v1/settings/mqtt")
async def get_mqtt_settings(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    row = await session.get(CompanionSetting, "mqtt_config")
    return _merge_mqtt_config(cfg, row.value_json if row else None)


@app.post("/api/v1/settings/mqtt")
async def update_mqtt_settings(
    body: MqttSettingsUpdateRequest,
    request: Request,
    _admin: SessionInfo = Depends(require_admin_csrf),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    row = await session.get(CompanionSetting, "mqtt_config")
    prev = row.value_json if (row and isinstance(row.value_json, dict)) else {}

    host = body.host.strip()
    if body.enabled and not host:
        raise HTTPException(status_code=400, detail="Host broker MQTT obbligatorio quando MQTT è attivo")

    if body.clear_password:
        final_password = ""
    elif body.password is not None and body.password != "":
        final_password = body.password
    else:
        final_password = str(prev.get("password", cfg.mqtt_password) or "")

    value_json = {
        "enabled": bool(body.enabled),
        "host": host,
        "port": int(body.port),
        "tls": bool(body.tls),
        "username": body.username.strip(),
        "password": final_password,
        "base_topic": body.base_topic.strip().strip("/") or "afore/afore-ems/v1",
        "publish_enabled": bool(body.publish_enabled),
        "publish_prefix": body.publish_prefix.strip().strip("/") or "companion",
        "publish_interval_s": max(10, min(3600, int(body.publish_interval_s))),
        "ha_discovery_enabled": bool(body.ha_discovery_enabled),
        "ha_discovery_prefix": body.ha_discovery_prefix.strip().strip("/") or "homeassistant",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    if row is None:
        session.add(CompanionSetting(key="mqtt_config", value_json=value_json))
    else:
        row.value_json = value_json
    await session.commit()
    return {"ok": True, "config": _merge_mqtt_config(cfg, value_json)}


DEFAULT_HOME_LOADS: list[dict[str, Any]] = [
    {"key": "gstation", "label": "G-Station", "icon": "gamepad", "thresholds": [100, 250, 400], "wide": False, "enabled": True},
    {"key": "bambulab", "label": "BambuLab", "icon": "printer", "thresholds": [100, 300, 500], "wide": False, "enabled": True},
    {"key": "condizionatori", "label": "Condizionatori", "icon": "wind", "thresholds": [300, 800, 1500], "wide": False, "enabled": True},
    {"key": "luci", "label": "Luci", "icon": "lightbulb", "thresholds": [100, 300, 500], "wide": False, "enabled": True},
    {"key": "prese", "label": "Prese", "icon": "plug", "thresholds": [500, 800, 1600], "wide": False, "enabled": True},
    {"key": "frigo", "label": "Frigo", "icon": "refrigerator", "thresholds": [50, 100, 150], "wide": False, "enabled": True},
    {"key": "lavastoviglie", "label": "Lavastoviglie", "icon": "utensils", "thresholds": [500, 1000, 1500], "wide": False, "enabled": True},
    {"key": "forni", "label": "Forni", "icon": "flame", "thresholds": [500, 1000, 2000], "wide": False, "enabled": True},
    {"key": "caffettiera", "label": "Caffettiera", "icon": "coffee", "thresholds": [100, 400, 800], "wide": False, "enabled": True},
    {"key": "lavatrice", "label": "Lavatrice", "icon": "waves", "thresholds": [300, 800, 1500], "wide": False, "enabled": True},
    {"key": "lab", "label": "Lab", "icon": "flask", "thresholds": [150, 400, 800], "wide": False, "enabled": True},
    {"key": "g_server", "label": "G-Server", "icon": "server", "thresholds": [50, 100, 150], "wide": False, "enabled": True},
    {"key": "pompa", "label": "Pompa", "icon": "droplets", "thresholds": [50, 120, 150], "wide": False, "enabled": True},
    {"key": "playstation", "label": "PlayStation", "icon": "tv", "thresholds": [50, 100, 150], "wide": False, "enabled": True},
    {"key": "ghost_load", "label": "Ghost Load", "icon": "ghost", "thresholds": [50, 100, 150], "wide": False, "enabled": True},
    {"key": "hotwater", "label": "HotWater", "icon": "thermometer", "thresholds": [100, 800, 2000], "wide": True, "enabled": True},
]


class HomeLoadItemModel(BaseModel):
    key: str = Field(..., min_length=1, max_length=64)
    label: str = Field(..., min_length=1, max_length=64)
    icon: str = Field(default="plug", max_length=32)
    thresholds: list[int] = Field(default_factory=lambda: [100, 300, 600], min_length=3, max_length=3)
    wide: bool = False
    enabled: bool = True


class HomeLoadsSettingsRequest(BaseModel):
    items: list[HomeLoadItemModel] = Field(default_factory=list, max_length=64)


@app.get("/api/v1/settings/home-loads")
async def get_home_loads_settings(
    _user: SessionInfo = Depends(require_viewer),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    row = await session.get(CompanionSetting, "home_loads_config")
    if row and isinstance(row.value_json, dict) and isinstance(row.value_json.get("items"), list):
        return {"items": row.value_json["items"], "is_default": False}
    return {"items": DEFAULT_HOME_LOADS, "is_default": True}


@app.post("/api/v1/settings/home-loads")
async def update_home_loads_settings(
    body: HomeLoadsSettingsRequest,
    _admin: SessionInfo = Depends(require_admin_csrf),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cleaned: list[dict[str, Any]] = []
    seen: set[str] = set()
    for item in body.items:
        k = item.key.strip().lower().replace(" ", "_")
        if not k or k in seen:
            continue
        seen.add(k)
        t0, t1, t2 = sorted(max(0, int(v)) for v in item.thresholds[:3])
        cleaned.append({
            "key": k,
            "label": item.label.strip() or k,
            "icon": item.icon.strip() or "plug",
            "thresholds": [t0, t1, t2],
            "wide": bool(item.wide),
            "enabled": bool(item.enabled),
        })
    value_json = {
        "items": cleaned,
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    row = await session.get(CompanionSetting, "home_loads_config")
    if row is None:
        session.add(CompanionSetting(key="home_loads_config", value_json=value_json))
    else:
        row.value_json = value_json
    await session.commit()
    return {"ok": True, "items": cleaned}


async def _store_setting(session: AsyncSession, key: str, value: dict[str, Any]) -> None:
    row = await session.get(CompanionSetting, key)
    if row is None:
        session.add(CompanionSetting(key=key, value_json=value))
    else:
        row.value_json = value
    await session.commit()


@app.get("/api/v1/settings/water-heater")
async def get_water_heater_settings(
    _user: SessionInfo = Depends(require_viewer),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    row = await session.get(CompanionSetting, SETTINGS_KEY)
    return {"config": load_config(row.value_json if row else None).model_dump(), "defaults": WaterHeaterConfig().model_dump()}


@app.post("/api/v1/settings/water-heater")
async def update_water_heater_settings(
    body: WaterHeaterConfig,
    _admin: SessionInfo = Depends(require_admin_csrf),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    await _store_setting(session, SETTINGS_KEY, body.model_dump())
    return {"ok": True, "config": body.model_dump()}


class WaterHeaterCommandRequest(BaseModel):
    action: Literal["on", "off", "resume"]
    minutes: int = Field(default=60, ge=5, le=1440)


@app.post("/api/v1/water-heater/command")
async def command_water_heater(
    body: WaterHeaterCommandRequest,
    _admin: SessionInfo = Depends(require_admin_csrf),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    """Timed manual command. The collector, which holds the MQTT connection, applies it within seconds."""
    value: dict[str, Any] = {}
    if body.action != "resume":
        until = datetime.now(timezone.utc) + timedelta(minutes=body.minutes)
        value = {"on": body.action == "on", "until": until.isoformat()}
    await _store_setting(session, OVERRIDE_KEY, value)
    return {"ok": True, "override": value or None}


@app.get("/api/v1/water-heater/day")
async def water_heater_day_series(
    request: Request,
    _user: SessionInfo = Depends(require_viewer),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    start, _, _ = resolve_window("today", tz_name=cfg.companion_timezone)
    status = await session.execute(
        select(SystemHealth.detail_json).where(
            SystemHealth.device_id == cfg.device_id, SystemHealth.component == "water_heater"
        )
    )
    topic = (status.scalar_one_or_none() or {}).get("topic")
    return {"series": await water_heater_day(session, cfg.device_id, topic, start, datetime.now(timezone.utc))}


class EnergyTariffsRequest(BaseModel):
    import_eur_kwh: float = Field(default=0.28, ge=0.0, le=5.0)
    export_eur_kwh: float = Field(default=0.10, ge=0.0, le=5.0)
    currency: str = Field(default="EUR", min_length=1, max_length=8)


@app.get("/api/v1/settings/tariffs")
async def get_energy_tariffs(
    _user: SessionInfo = Depends(require_viewer),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    row = await session.get(CompanionSetting, "energy_tariffs")
    v = row.value_json if (row and isinstance(row.value_json, dict)) else {}
    return {
        "import_eur_kwh": float(v.get("import_eur_kwh", 0.28)),
        "export_eur_kwh": float(v.get("export_eur_kwh", 0.10)),
        "currency": str(v.get("currency", "EUR") or "EUR"),
    }


@app.post("/api/v1/settings/tariffs")
async def update_energy_tariffs(
    body: EnergyTariffsRequest,
    _admin: SessionInfo = Depends(require_admin_csrf),
    session: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    value_json = {
        "import_eur_kwh": round(float(body.import_eur_kwh), 4),
        "export_eur_kwh": round(float(body.export_eur_kwh), 4),
        "currency": body.currency.strip().upper() or "EUR",
        "updated_at": datetime.now(timezone.utc).isoformat(),
    }
    row = await session.get(CompanionSetting, "energy_tariffs")
    if row is None:
        session.add(CompanionSetting(key="energy_tariffs", value_json=value_json))
    else:
        row.value_json = value_json
    await session.commit()
    return {"ok": True, **value_json}


class EmsOperatingModeRequest(BaseModel):
    mode: Literal["LIVE", "SHADOW"]


@app.post("/api/v1/ems/mode")
async def update_esp32_operating_mode(
    body: EmsOperatingModeRequest,
    request: Request,
    _admin: SessionInfo = Depends(require_admin_csrf),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    try:
        async with _esp_client(cfg, 6.0) as client:
            r = await client.post(
                "/api/v1/manual",
                json={"action": "mode", "payload": {"mode": body.mode}},
            )
            if not r.is_success:
                raise _esp_rejection(cfg, r, f"Passaggio a {body.mode} rifiutato")
            data = r.json()
            manual: dict[str, Any] = data if isinstance(data, dict) else {}
            try:
                r_man = await client.get("/api/v1/manual")
                if r_man.is_success:
                    manual = r_man.json()
            except Exception:
                pass
            return {
                "ok": bool(data.get("accepted", True)) if isinstance(data, dict) else True,
                "mode": body.mode,
                "manual": manual,
                "detail": data,
            }
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Errore cambio modalità su ESP32: {str(exc)[:160]}") from exc


@app.post("/api/v1/ems/aux1")
async def control_esp32_aux1(
    body: AuxControlRequest,
    request: Request,
    _admin: SessionInfo = Depends(require_admin_csrf),
) -> dict[str, Any]:
    cfg: ApiSettings = request.app.state.settings
    payload: dict[str, Any] = {"on": body.on}
    if body.on and body.auto_off_s > 0:
        payload["auto_off_s"] = body.auto_off_s
    try:
        async with _esp_client(cfg, 6.0) as client:
            r = await client.post(
                "/api/v1/manual",
                json={"action": "aux", "payload": payload},
            )
            if not r.is_success:
                raise _esp_rejection(cfg, r, "Comando AUX1 rifiutato")
            data = r.json()
            if not isinstance(data, dict):
                raise HTTPException(status_code=502, detail="Risposta AUX1 non valida dall'ESP32")
            return {"ok": bool(data.get("accepted", True)), "aux1": data.get("aux1"), "detail": data}
    except HTTPException:
        raise
    except Exception as exc:
        raise HTTPException(status_code=502, detail=f"Errore comando AUX1 su ESP32: {str(exc)[:160]}") from exc


class NotificationSettingsUpdateRequest(BaseModel):
    enabled: bool = False
    bot_token: str | None = None
    chat_id: str = ""
    chat_title: str = ""
    events: dict[str, bool] = Field(default_factory=dict)


class TelegramDiscoverRequest(BaseModel):
    bot_token: str | None = None


class TelegramTestRequest(BaseModel):
    bot_token: str | None = None
    chat_id: str | None = None


async def _load_telegram_notification_settings(db: AsyncSession) -> dict[str, Any]:
    row = await db.get(CompanionSetting, NOTIFICATION_SETTINGS_KEY)
    return normalize_notification_settings(row.value_json if row else None)


@app.get("/api/v1/notifications/settings")
async def get_notification_settings(
    _user: SessionInfo = Depends(require_viewer),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    cfg = await _load_telegram_notification_settings(db)
    return {
        "enabled": cfg["enabled"],
        "bot_token_configured": bool(cfg["bot_token"]),
        "bot_token_masked": mask_bot_token(cfg["bot_token"]),
        "chat_id": cfg["chat_id"],
        "chat_title": cfg["chat_title"],
        "events": cfg["events"],
        "catalog": NOTIFICATION_CATALOG,
    }


@app.put("/api/v1/notifications/settings")
async def put_notification_settings(
    body: NotificationSettingsUpdateRequest,
    _admin: SessionInfo = Depends(require_admin_csrf),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    current = await _load_telegram_notification_settings(db)
    incoming_token = (body.bot_token or "").strip()
    token = incoming_token if incoming_token else current["bot_token"]
    merged = normalize_notification_settings(
        {
            "enabled": body.enabled,
            "bot_token": token,
            "chat_id": body.chat_id,
            "chat_title": body.chat_title,
            "events": {**current["events"], **body.events},
        }
    )
    stmt = (
        insert(CompanionSetting)
        .values(key=NOTIFICATION_SETTINGS_KEY, value_json=merged)
        .on_conflict_do_update(
            index_elements=["key"],
            set_={"value_json": merged, "updated_at": datetime.now(timezone.utc)},
        )
    )
    await db.execute(stmt)
    await db.commit()
    return {
        "enabled": merged["enabled"],
        "bot_token_configured": bool(merged["bot_token"]),
        "bot_token_masked": mask_bot_token(merged["bot_token"]),
        "chat_id": merged["chat_id"],
        "chat_title": merged["chat_title"],
        "events": merged["events"],
    }


@app.post("/api/v1/notifications/telegram/discover")
async def telegram_discover(
    body: TelegramDiscoverRequest,
    _admin: SessionInfo = Depends(require_admin_csrf),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    current = await _load_telegram_notification_settings(db)
    token = (body.bot_token or "").strip() or current["bot_token"]
    return await discover_telegram_chats(token)


@app.post("/api/v1/notifications/telegram/test")
async def telegram_test(
    body: TelegramTestRequest,
    _admin: SessionInfo = Depends(require_admin_csrf),
    db: AsyncSession = Depends(get_db),
) -> dict[str, Any]:
    current = await _load_telegram_notification_settings(db)
    token = (body.bot_token or "").strip() or current["bot_token"]
    chat_id = (body.chat_id or "").strip() or current["chat_id"]
    msg = format_telegram_event_message(
        event_type="TELEGRAM_TEST",
        severity="info",
        title="Test notifica Telegram",
        detail="Collegamento tra Afore EMS Companion e Telegram attivo.",
    )
    ok, detail = await send_telegram_message(token, chat_id, msg)
    return {"ok": ok, "detail": detail}

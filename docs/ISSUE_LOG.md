# Afore EMS Companion · Issue Log

| ID | Description | Severity | Impact | Proposal | Future Milestone |
|---|---|---|---|---|---|
| CMP-01 | The live ESP32 firmware (`v5.1-console-5c`) does not emit an explicit `boot_id` UUID field in `/api/v1/ems/decision` or `ems/decision` MQTT JSON (unlike `07_DECISION_AUDIT_SCHEMA.md`). Only `seq`, `uptime_ms`, and `timestamp` are present. | Medium | Without `boot_id` on the wire, sequence resets across ESP32 reboots must be inferred in the collector by detecting `seq < prev_seq` or `uptime_ms` drops. | Collector deterministically synthesizes and persists a `boot_id` per boot session on sequence/uptime reset; optionally add `boot_id` to firmware audit JSON in a later firmware update. | M7.2 / Firmware v5.2 |
| CMP-02 | `10.0.10.10:1883` requires MQTT authentication (`CONNACK rc=5`). Credentials are stored on the ESP32 NVS / broker host and must be injected via `.env` at deployment time. | Medium | Without `MQTT_USER` and `MQTT_PASSWORD` in `.env`, live broker ingestion cannot authenticate; local stack falls back to ESP32 REST polling or dev Mosquitto simulator. | Provide credentials in `.env` during host deployment; keep `docker-compose.dev.yml` self-contained with local Mosquitto + replay bridge for offline verification. | Deploy Host |
| CMP-03 | Home Assistant SEM entities (`sensor.sem_decisione_prevista`, `sensor.sem_corrente_calcolata`, `select.solarman_modalita_ems`) are not published by `afore_esp_inputs.yaml` directly to MQTT yet. | Medium | Live SEM/ESP comparison requires HA to publish SEM state/attributes onto `afore/afore-ems/v1/sem/#` (or optional HA REST read-only fallback). | Provide ready-to-install `companion/deploy/ha/afore_companion_sem.yaml` HA package and support both MQTT SEM topics and optional read-only HA REST polling. | M7.2 / HA Setup |
| CMP-04 | PDF report export relies on browser/print-optimized HTML or lightweight server PDF generation; rich server-rendered ECharts-to-PDF rendering is deferred past MVP if headless Chromium in the API container increases ARM64 image bloat. | Low | CSV and JSON exports are complete and exact; printable report view + structured PDF summary work, while multi-chart vector PDF can be refined later. | Deliver full CSV, JSON, and print-ready / lightweight PDF report export in MVP, keeping API image lean for `linux/amd64` and `linux/arm64`. | Post-MVP C8+ |
| CMP-05 | Battery SOH (`soh`), battery temperature (`battery_temp`), grid current (`grid_a`), and inverter running status (`running`) are not yet populated by the ESP32 FC04 profile (per V51-19). | Low | Battery page and telemetry details must display `Non disponibile` / `unavailable` rather than fabricating or zero-filling these channels. | Keep fields nullable end-to-end and label `measured` vs `derived` vs `configured` vs `provisional` vs `unavailable`. | Firmware G5 |
| CMP-06 | Local prototype runs over plain HTTP inside LAN (`COMPANION_COOKIE_SECURE=false` in `.env.example`). | Medium | Session cookies travel over HTTP if not fronted by a TLS reverse proxy. | Enable TLS termination at reverse proxy and set `COMPANION_COOKIE_SECURE=true` + Entra ID / OIDC before exposing outside trusted LAN. | Hardening / Prod |
| CMP-07 | Multi-theme fonts rely on system sans fallbacks (`Inter`, `IBM Plex Sans`, `Segoe UI`) rather than self-hosted WOFF2 files. | Low | Rendering keeps zero external CDN calls and fast LAN load (< 2s), with minor glyph metric variance across OS platforms. | Keep fast system/local font stack by default; optionally bundle self-hosted `Inter`/`IBM Plex Sans` WOFF2 subsets later. | M8.2 Polish |

## Added in 2.3.1

- `Reattore`: "Flussi e giornata" has the motion of the standard power flow (particles, orbits, source auras, energy pulse with replay) plus the day drawn from midnight, a sweep, a comet on the SOC trace, and live markers that ping at each reading. Shared pieces are in `components/emerald/flowMotion.tsx`.
- With reduced motion, the aura behind a node is round instead of square.

## Added in 2.3.0

- Dashboard themes: `Attuale` (default), `Reattore` and `Unifilare`, picked from the dashboard header and stored per user in `dashboard_theme`.

## Fixed in 2.2.0

- Evening Telegram digest: missing `ZoneInfo` import, so it was never sent.
- Backup: a failed `pg_dump` was recorded as a success.
- Self-consumption: the PV correction was also applied to the exported energy.
- History: long periods read `telemetry_1h`, because raw samples expire after 90 days.
- Reports: setpoint churn and SEM comparison are computed in SQL.
- Strategy intervals: REST backfill no longer reopens strategies that had ended.
- Operating mode: recorded with each telemetry sample and shown in history, reports and exports. Samples stored before 2.2.0 always say SHADOW.
- Login limiter counts failures only, per real client address.
- EMS settings follow changes made elsewhere and report conflicts.
- `TARGET_UNREACHABLE` is one event at the start and one at the end (`TARGET_UNREACHABLE_END`), after a stable minute.
- SHADOW requested by the user is `MODE_SHADOW_REQUESTED`, not an unexpected fallback.
- Daily kWh of home loads survive a restart.
- Retention settings change the real TimescaleDB policies. Telemetry retention cannot go below 8 days.
- The live WebSocket reconnects by itself.

## Fixed in 2.7.2

- `system_health`: an unchanged status is written every 10 to 60 s depending on the component, not at every message (`HEALTH_WRITE_POLICIES` in the collector). Status changes, faults, modes, switch states and errors are still written at once. `aux1` stays at 10 s because the dashboard shows "N/D" after 30 s; the live watts of the home loads are written every time.

## Fixed in 2.7.1

- Database writes: the REST backfill updated the single `devices` row once for each of the 256 decisions it re-read every 30 s. It is now written at most every 15 s, and at once when the boot, the operating mode or the firmware changes. After a restart the sequence resumes from the stored decisions.
- Home Assistant inputs repeated in `system/ha_inputs` are stored when they change (and once an hour), not every 5 s. The input counters in the reports count stored rows, so they are lower than before.
- `ems_decisions` is compressed after 2 days instead of 14.

## Fixed in 2.5.1

- `Reattore`: each update that arrived during the opening left a copy of the moving line on the dial (two sibling elements shared a React key). The opening is now one radar beam with a trail: its first turn draws the day, then it slows down and keeps scanning.

## Added in 2.5.0

- Holiday mode for the water heater: no heating from the first day away until the day of return.

## Fixed in 2.4.1

- The water heater waited for a 95% battery. With the guided charge the EMS gets there only near its deadline (15:30), so the water started too late while the surplus went to the grid. It now also uses the sun the battery is not asked to take, and has a turn before the battery (default from 12:00).

## Added in 2.4.0

- Water heater as a solar store: surplus rules in the collector, `Scaldabagno` page with its thresholds, heater in all three dashboards, two Telegram notifications.
- Starts in shadow mode. Tested with a simulated plant and broker, not on the real switch.

## Current verification and closure criteria

| ID | Current status and evidence | Remaining work and acceptance criteria |
|---|---|---|
| CMP-01 | Open in firmware. ESP32 `v5.1-console-6-pred` still omits `boot_id` from the REST decision response. The collector generates and persists a fallback ID for older firmware. | Emit the same explicit ID over REST and MQTT throughout each ESP boot, with a new ID after reboot. Verify collector restart, retained and replayed decisions, deduplication, and older payloads without the field. |
| CMP-02 | Deployment configuration pending in the local Companion checkout. The broker rejects anonymous access and the local Companion environment has no MQTT credentials configured. | Supply authorized read-only broker credentials to the deployment environment. Verify fresh telemetry and decisions in the Companion collector and API, including after reconnect. Keep credentials outside Git. |
| CMP-03 | Implementation available. The [HA package](../deploy/ha/afore_companion_sem.yaml) publishes SEM snapshots and the collector supports MQTT with optional read-only HA REST polling. HA REST is disabled locally. An authenticated 35-second broker listener received eight telemetry messages and seven decisions, with no SEM snapshot during that window. The decision messages also omitted `boot_id`. | Verify the package is loaded in HA, or configure the read-only fallback if needed. Confirm that fresh SEM and ESP SHADOW decisions appear side by side and that unavailable SEM data stays null. Preserve the current SEM automation state and native inverter control. |
| CMP-04 | MVP delivered. CSV, JSON, printable report and lightweight server PDF are available. Rich server-rendered chart PDF remains optional. | If a chart PDF is required, agree on its chart and print layout, then verify the output, architecture support and deployment footprint. |
| CMP-05 | Open in firmware. Live ESP telemetry omits `soh`, `battery_temp`, `grid_a` and `running`. | Qualify Afore FC04 registers and scaling against a trusted reference. Check direction and units where applicable. Preserve null and unavailable provenance where measurement cannot be validated. |
| CMP-06 | Local hardening pending. The checked configuration uses HTTP and has secure cookies disabled. [Security documentation](SECURITY.md) describes TLS termination and optional OIDC. The deployed perimeter was not verified. | Before exposure outside the trusted LAN, verify TLS termination, HTTP redirect and secure cookie behavior on the deployment. Verify viewer and admin access if federation is adopted. |
| CMP-07 | Optional polish. CSS declares the font families with system fallbacks. The web app has no bundled WOFF2 assets. | If consistent cross-platform typography is required, bundle licensed local subsets and verify that the UI makes no external font requests. |

Resolve CMP-02 before validating CMP-03 in the Companion. CMP-01 and CMP-05 can proceed on the firmware branch independently. CMP-06 gates external exposure. CMP-04 and CMP-07 are optional improvements.

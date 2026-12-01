<div align="center">

# 🌿 SmartEMS-Companion

**Emerald Control — Real-Time Energy Monitor, Analytics & Remote Control Dashboard for SmartEMS-ESP32**

[![Version](https://img.shields.io/badge/version-v1.1.18-00d4aa?style=for-the-badge)](https://github.com/RazorCopter/SmartEMS-Companion)
[![Frontend](https://img.shields.io/badge/React%2018-TypeScript%20%2B%20Vite-38bdf8?style=for-the-badge&logo=react&logoColor=white)](#tech-stack)
[![Backend](https://img.shields.io/badge/FastAPI-Python%203.11-10b981?style=for-the-badge&logo=fastapi&logoColor=white)](#tech-stack)
[![Firmware](https://img.shields.io/badge/ESP32-SmartEMS--ESP32%20v5.2.7-f59e0b?style=for-the-badge)](https://github.com/RazorCopter/SmartEMS-ESP32)
[![Docker](https://img.shields.io/badge/Docker-Compose%20Ready-2563eb?style=for-the-badge&logo=docker&logoColor=white)](#docker-deployment)

*Real-time radial energy flow monitor, isometric hardware showcases, 6-hour & historical analytics, LIVE/SHADOW failsafe control, Home Assistant MQTT Auto-Discovery, and Telegram notifications.*

</div>

---

## 📸 Screenshots

### Dashboard Live — Emerald Control (Widescreen)
<p align="center">
  <img src="docs/images/dashboard-live.jpg" alt="SmartEMS-Companion — Dashboard Live Emerald Control" width="100%" />
</p>

### Dettaglio Nodo — Utenze Casa & 16 Carichi MQTT Live
<p align="center">
  <img src="docs/images/home-node-detail.jpg" alt="SmartEMS-Companion — Dettaglio Nodo Utenze Casa" width="420" />
</p>

---

## ✨ Key Features

- **⚡ Interactive Radial Energy Monitor:** Animated source-colored power flows, multi-layer orb aura on active receiving nodes, 35 W deadband clamping, and Orbitron numeric typography.
- **🏠 Isometric Node Showcases:** Click any node (**PV**, **Grid**, **Battery**, **Home**) to open the portalized detail drawer with live West/East MPPT strings, dual battery module telemetry, grid exchange metrics, and **16 individual Home Assistant appliance loads** via MQTT.
- **🎛️ Full Remote EMS Control (`Impostazioni EMS`):**
  - Switch between **`LIVE`** and **`SHADOW`** (`POST /api/v1/ems/mode` → ESP32 `/api/v1/manual`) with real-time visibility of `desired_mode`, `runtime_state` (`LIVE_ACTIVE` / `LIVE_FAILSAFE_HOLD` / `SHADOW`), and `fault_count_15m`.
  - Tune SOC floors, seasonal thresholds, Charge First modes, Fog Protection parameters, and AUX1 relay directly from the UI.
- **📊 Historical Analytics & PDF Reports:** Multi-day energy balance, self-sufficiency KPIs, strategy timeline bands, battery cycle/throughput tracking, and downloadable PDF reports.
- **📡 Collector MQTT Energy Publisher & HA Auto-Discovery:** Publishes aggregated daily/live energy KPIs to MQTT with automatic Home Assistant Discovery and hot-reloadable broker settings from the UI.
- **🔔 Smart Telegram Alerts:** Grace-buffered offline alerts, reboot detection, and distinct warning vs. error notifications for transient `LIVE_FAILSAFE_HOLD` vs. latched faults.

---

## 🏗️ Architecture

```mermaid
flowchart LR
    ESP["SmartEMS-ESP32<br/>(v5.2.7 · 10.0.0.110)"]
    MQTT["MQTT Broker"]
    COL["Companion Collector<br/>(Async Ingestor + Energy Publisher)"]
    DB[("SQLite / PostgreSQL<br/>Time-Series DB")]
    API["Companion API<br/>(FastAPI · Auth + CSRF)"]
    WEB["Emerald Control Web UI<br/>(React + ECharts + Vite)"]

    ESP <--> MQTT
    MQTT <--> COL
    COL --> DB
    DB --> API
    API <-->|"REST Proxy + CSRF"| ESP
    WEB <--> API
```

---

## 🧰 Tech Stack

| Layer | Technologies |
| :--- | :--- |
| **Web UI (`apps/web`)** | React 18, TypeScript, Vite, TanStack Query, ECharts, Vitest |
| **API (`apps/api`)** | FastAPI, Pydantic v2, SQLAlchemy (async), `httpx`, WeasyPrint/ReportLab |
| **Collector (`apps/collector`)** | `aiomqtt`, async ingestion engine, HA Auto-Discovery energy publisher |
| **Domain (`packages/energy-domain`)** | Shared Pydantic telemetry/manual/decision models & notification rules |

---

## 🐳 Docker Deployment

```bash
git clone https://github.com/RazorCopter/SmartEMS-Companion.git
cd SmartEMS-Companion
cp .env.example .env
# Edit .env with ESP32_URL, MQTT_HOST, credentials, and ADMIN_PASSWORD
docker compose up -d --build
```

---

## 💻 Local Development & Testing

### Backend (API & Collector)
```powershell
python -m venv .venv
.\.venv\Scripts\Activate.ps1
pip install -e packages/energy-domain -e database -e apps/api -e apps/collector pytest
pytest tests/test_api_and_pdf.py -q
```

### Frontend (Web UI)
```powershell
cd apps/web
npm ci
npm test -- --run
npm run build
```

---

## 🔗 Ecosystem

- **[SmartEMS-ESP32](https://github.com/RazorCopter/SmartEMS-ESP32)** — Edge ESP32-S3 firmware (`v5.2.7-live-ESP32`) for Afore hybrid inverters.

# Mappatura MQTT & Home Assistant · Afore EMS Companion

## Topic ingeriti (sola sottoscrizione)

| Topic | Frequenza tipica | Destinazione DB | Note |
|---|---|---|---|
| `afore/afore-ems/v1/availability` | LWT / connect | `system_health` (`esp32`), `ems_events` | `"online"` / `"offline"` |
| `afore/afore-ems/v1/telemetry` | 5 s | `telemetry_samples`, `energy_samples`, `system_health` | Canali nullable con `quality` e `age_ms` |
| `afore/afore-ems/v1/ems/state` | 5 s (retained) | `ems_decisions` | Stato SHADOW corrente |
| `afore/afore-ems/v1/ems/decision` | 5 s | `ems_decisions`, `ems_strategy_intervals`, `ems_events` | `executed=false`, `applied=null`, `modbus_write_count=0` |
| `afore/afore-ems/v1/ems/ack` | Su comando | `aux_events`, `ems_events` | Conferma comandi SHADOW/AUX |
| `afore/afore-ems/v1/config/state` | 30 s | `configuration_revisions`, `ems_events` | Policy configurata ESP32 |
| `afore/afore-ems/v1/diagnostics` | 30 s | `system_health` (`esp32`), `devices` | RSSI, heap, PSRAM, reset_reason, reads/errors |
| `afore/afore-ems/v1/system/manual` | 5 s | `system_health` (`aux1`) | `operating_mode=SHADOW`, `live_lock`, `aux1` |
| `afore/afore-ems/v1/system/ha_inputs` | 5 s | `system_health` (`home_assistant`), `external_inputs` | Provenienza, età e scadenza input HA. In `external_inputs` solo quando cambiano, e una volta all'ora |
| `afore/afore-ems/v1/input/#` & `forecast/solar` | Evento / 5 min | `external_inputs` | `forecast_solar`, `forecast_ratio`, `weather`, `load_profile`, `heartbeat` |
| `afore/afore-ems/v1/sem/#` | 30 s / cambio stato | `external_inputs`, `sem_comparisons` | Topic dedicato prodotto da HA (`deploy/ha/afore_companion_sem.yaml`) |

| `zigbee2mqtt/bridge/devices` | Retained | nessuna | Elenco dispositivi: serve a trovare l'interruttore dello scaldabagno |
| `<interruttore scaldabagno>` | A ogni variazione | `mqtt_messages`, `system_health` (`water_heater`), `ems_events` | `state`, `power`, `voltage`, `current` |

## Scaldabagno come accumulo solare

Il collector parla direttamente con l'interruttore: niente cloud e niente Home Assistant.

- **Topic**: quello scelto nella pagina Scaldabagno. Se è vuoto, il primo dispositivo Zigbee2MQTT con `state` e `power` il cui nome contiene hotwater, scaldabagno, boiler o velis. Altrimenti il ponte `afore/afore-ems/v1/companion/water_heater/device`.
- **Comandi**: `<topic>/set` con `{"state":"ON"}` o `{"state":"OFF"}`. Vale solo se l'interruttore conferma il nuovo stato; dopo 3 tentativi parte un avviso e si riprova ogni 5 minuti.
- **Sole disponibile** = immissione in rete + carica batteria + consumo dello scaldabagno. Non dipende quindi dal fatto che sia acceso.
- **Divisione con la batteria** (`ems/decision`, massimo 3 minuti): sotto la soglia di SOC lo scaldabagno usa il sole che resta dopo `candidate_w`, la potenza chiesta dalla strategia (`TARGET_SOC`, `CHARGE_FIRST`, `MAINTENANCE`). In `TARGET_SOC`, dall'ora del turno e fino alla prima acqua calda del giorno, passa davanti alla batteria. In `SELF_USE` vale solo la soglia di SOC.
- **Vacanza** (`vacation_from`, `vacation_until`): in Automatico resta spento fino al giorno del rientro, che è già un giorno normale. I comandi manuali hanno la precedenza.
- **Senza telemetria** non accende; se è acceso in Automatico, spegne dopo 3 minuti.
- **Se si ferma il Companion** lo stato resta quello che era: il package facoltativo `deploy/ha/afore_water_heater.yaml` spegne dopo 10 minuti. Lo stesso file contiene il ponte per interruttori non Zigbee2MQTT.

## Integrazione Home Assistant per Confronto SEM

Installare `deploy/ha/afore_companion_sem.yaml` in `/config/packages/` su Home Assistant per pubblicare lo snapshot SEM (`sensor.sem_decisione_prevista`, `sensor.sem_corrente_calcolata`, `select.solarman_modalita_ems`) su `afore/afore-ems/v1/sem/snapshot`.

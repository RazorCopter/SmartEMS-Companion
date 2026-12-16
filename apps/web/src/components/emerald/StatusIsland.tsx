import { useEffect, useRef, useState } from "react";
import { Activity, ChevronDown, Cpu, Home, Radio } from "lucide-react";
import { AnimatePresence, motion } from "motion/react";
import { springSnappy } from "../../lib/motionPresets";

interface StatusIslandProps {
  espStatus?: string;
  mqttStatus?: string;
  haStatus?: string;
  skewMs?: number | null;
  rssiDbm?: number | null;
  mqttReconnects?: number | null;
  anyOffline?: boolean;
}

function statusTone(s?: string): "ok" | "warn" | "err" | "neutral" {
  if (s === "online") return "ok";
  if (s === "degraded") return "warn";
  if (s === "offline") return "err";
  return "neutral";
}

function statusText(s?: string): string {
  if (s === "online") return "Online";
  if (s === "degraded") return "Avviso";
  if (s === "offline") return "Offline";
  return "N/D";
}

/**
 * Kokonut UI-inspired expandable Status Island in the app header.
 */
export function StatusIsland({
  espStatus,
  mqttStatus,
  haStatus,
  skewMs,
  rssiDbm,
  mqttReconnects,
  anyOffline = false,
}: StatusIslandProps) {
  const [open, setOpen] = useState(false);
  const wrapRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (!open) return;
    const onDown = (e: MouseEvent) => {
      if (wrapRef.current && !wrapRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") setOpen(false);
    };
    window.addEventListener("mousedown", onDown);
    window.addEventListener("keydown", onKey);
    return () => {
      window.removeEventListener("mousedown", onDown);
      window.removeEventListener("keydown", onKey);
    };
  }, [open]);

  const tone = anyOffline ? "err" : espStatus === "degraded" ? "warn" : "ok";

  return (
    <div ref={wrapRef} className="em-status-island-wrap">
      <motion.button
        type="button"
        layout
        transition={springSnappy}
        className={`em-status-island-trigger em-tone-${tone}`}
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        aria-label="Dettaglio stato canali telemetria"
      >
        <span className={`em-island-dot em-dot-${tone}`} aria-hidden="true" />
        <span className="em-island-label">
          {anyOffline ? "Canale offline" : espStatus === "online" ? "ESP32 Live" : "Stato Sistema"}
        </span>
        <motion.span
          animate={{ rotate: open ? 180 : 0 }}
          transition={springSnappy}
          style={{ display: "inline-flex" }}
        >
          <ChevronDown size={13} aria-hidden="true" />
        </motion.span>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            className="em-status-island-popover"
            initial={{ opacity: 0, y: -6, scale: 0.96 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -6, scale: 0.96 }}
            transition={springSnappy}
            role="region"
            aria-label="Stato live sottosistemi"
          >
            <div className="em-island-row">
              <span className="em-island-k"><Cpu size={13} /> ESP32</span>
              <strong className={`em-island-v em-tone-text-${statusTone(espStatus)}`}>{statusText(espStatus)}</strong>
            </div>
            <div className="em-island-row">
              <span className="em-island-k"><Radio size={13} /> MQTT</span>
              <strong className={`em-island-v em-tone-text-${statusTone(mqttStatus)}`}>{statusText(mqttStatus)}</strong>
            </div>
            <div className="em-island-row">
              <span className="em-island-k"><Home size={13} /> Home Assistant</span>
              <strong className={`em-island-v em-tone-text-${statusTone(haStatus)}`}>{statusText(haStatus)}</strong>
            </div>
            {skewMs != null && (
              <div className="em-island-row">
                <span className="em-island-k"><Activity size={13} /> Skew Grid/Batt</span>
                <strong className="em-island-v mono">{skewMs} ms</strong>
              </div>
            )}
            {rssiDbm != null && (
              <div className="em-island-row">
                <span className="em-island-k"><Activity size={13} /> Wi-Fi RSSI</span>
                <strong className={`em-island-v mono ${rssiDbm >= -67 ? "em-tone-text-ok" : rssiDbm >= -78 ? "em-tone-text-warn" : "em-tone-text-err"}`}>
                  {rssiDbm} dBm
                </strong>
              </div>
            )}
            {mqttReconnects != null && (
              <div className="em-island-row">
                <span className="em-island-k"><Radio size={13} /> Riconn. MQTT</span>
                <strong className="em-island-v mono">{mqttReconnects}</strong>
              </div>
            )}
          </motion.div>
        )}
      </AnimatePresence>
    </div>
  );
}

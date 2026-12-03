import { useState } from "react";
import { motion } from "motion/react";
import { springSnappy } from "../../lib/motionPresets";

export interface UptimeDayDatum {
  label: string;
  uptimePct: number;
  samples?: number;
  note?: string;
}

interface UptimeCardProps {
  title?: string;
  days: UptimeDayDatum[];
}

/**
 * Kokonut UI-inspired Uptime Card: hover-to-magnify bars + click-to-pin day detail.
 */
export function UptimeCard({ title = "Affidabilità Telemetria (14 giorni)", days }: UptimeCardProps) {
  const [hoveredIdx, setHoveredIdx] = useState<number | null>(null);
  const [pinnedIdx, setPinnedIdx] = useState<number | null>(null);

  const activeIdx = hoveredIdx ?? pinnedIdx ?? (days.length > 0 ? days.length - 1 : null);
  const activeDay = activeIdx != null ? days[activeIdx] : null;
  const avgPct =
    days.length > 0
      ? days.reduce((acc, d) => acc + d.uptimePct, 0) / days.length
      : 100;

  return (
    <div className="em-uptime-card">
      <div className="em-uptime-head">
        <div>
          <span className="em-uptime-title">{title}</span>
          {activeDay && (
            <div className="em-uptime-detail mono">
              <span>{activeDay.label}</span>
              <strong>{activeDay.uptimePct.toFixed(1)}%</strong>
              {activeDay.note && <span className="em-uptime-note">· {activeDay.note}</span>}
            </div>
          )}
        </div>
        <span className="em-uptime-avg mono">{avgPct.toFixed(1)}% medio</span>
      </div>

      <div className="em-uptime-bars" role="list" aria-label={title}>
        {days.map((d, idx) => {
          const isFocus = activeIdx === idx;
          const isNear = activeIdx != null && Math.abs(activeIdx - idx) === 1;
          const color =
            d.uptimePct >= 99
              ? "#10b981"
              : d.uptimePct >= 95
              ? "#34d399"
              : d.uptimePct >= 85
              ? "#f59e0b"
              : "#f43f5e";

          return (
            <motion.button
              key={d.label}
              type="button"
              role="listitem"
              className={`em-uptime-bar ${pinnedIdx === idx ? "pinned" : ""}`}
              title={`${d.label}: ${d.uptimePct.toFixed(1)}%`}
              aria-label={`${d.label}: ${d.uptimePct.toFixed(1)}%`}
              onMouseEnter={() => setHoveredIdx(idx)}
              onMouseLeave={() => setHoveredIdx(null)}
              onClick={() => setPinnedIdx((prev) => (prev === idx ? null : idx))}
              animate={{
                scaleY: isFocus ? 1.28 : isNear ? 1.12 : 1,
                opacity: activeIdx == null || isFocus || isNear ? 1 : 0.72,
              }}
              transition={springSnappy}
              style={{
                background: color,
                height: `${Math.max(35, Math.min(100, d.uptimePct))}%`,
              }}
            />
          );
        })}
      </div>
    </div>
  );
}

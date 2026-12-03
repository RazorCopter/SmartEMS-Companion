import { motion } from "motion/react";

interface RingDatum {
  label: string;
  valuePct: number | null;
  color: string;
  trackColor?: string;
}

interface ActivityRingsCardProps {
  rings: RingDatum[];
  size?: number;
  strokeWidth?: number;
  title?: string;
}

/**
 * Kokonut UI-inspired concentric Activity Rings animated via Motion spring physics.
 */
export function ActivityRingsCard({
  rings,
  size = 128,
  strokeWidth = 9,
  title = "Bilancio Energetico",
}: ActivityRingsCardProps) {
  const center = size / 2;
  const gap = 4;

  return (
    <div className="em-activity-rings-wrap" aria-label={title}>
      <svg width={size} height={size} viewBox={`0 0 ${size} ${size}`} className="em-activity-rings-svg">
        {rings.map((ring, idx) => {
          const radius = Math.max(10, center - strokeWidth / 2 - idx * (strokeWidth + gap));
          const circumference = 2 * Math.PI * radius;
          const pct = ring.valuePct != null && Number.isFinite(ring.valuePct)
            ? Math.max(0, Math.min(100, ring.valuePct))
            : 0;
          const targetOffset = circumference * (1 - pct / 100);

          return (
            <g key={ring.label} transform={`rotate(-90 ${center} ${center})`}>
              <circle
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={ring.trackColor ?? "rgba(148, 163, 184, 0.14)"}
                strokeWidth={strokeWidth}
              />
              <motion.circle
                cx={center}
                cy={center}
                r={radius}
                fill="none"
                stroke={ring.color}
                strokeWidth={strokeWidth}
                strokeLinecap="round"
                strokeDasharray={circumference}
                initial={{ strokeDashoffset: circumference }}
                animate={{ strokeDashoffset: targetOffset }}
                transition={{ type: "spring", stiffness: 110, damping: 20, delay: idx * 0.08 }}
                style={{ filter: `drop-shadow(0 0 6px ${ring.color}40)` }}
              />
            </g>
          );
        })}
      </svg>
      <div className="em-activity-rings-legend">
        {rings.map((ring) => (
          <div key={ring.label} className="em-activity-ring-row">
            <span className="em-activity-ring-dot" style={{ background: ring.color }} />
            <span className="em-activity-ring-label">{ring.label}</span>
            <strong className="em-activity-ring-val mono" style={{ color: ring.color }}>
              {ring.valuePct != null && Number.isFinite(ring.valuePct) ? `${Math.round(ring.valuePct)}%` : "N/D"}
            </strong>
          </div>
        ))}
      </div>
    </div>
  );
}

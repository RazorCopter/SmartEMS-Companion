import { useEffect, useRef, useState, type ReactNode } from "react";
import { motion } from "motion/react";
import { springSnappy, tactileHover, tactileTap } from "../../lib/motionPresets";

interface HoldToConfirmButtonProps {
  onConfirm: () => void;
  disabled?: boolean;
  holdMs?: number;
  className?: string;
  title?: string;
  children: ReactNode;
  holdLabel?: string;
}

/**
 * Kokonut UI-inspired Hold-to-Confirm button for critical hardware actions
 * (e.g. SHADOW -> LIVE, Safe Mode, Predictive override).
 */
export function HoldToConfirmButton({
  onConfirm,
  disabled = false,
  holdMs = 650,
  className = "",
  title,
  children,
  holdLabel = "Tieni premuto…",
}: HoldToConfirmButtonProps) {
  const [holding, setHolding] = useState(false);
  const [progress, setProgress] = useState(0);
  const rafRef = useRef<number | null>(null);
  const startRef = useRef<number>(0);
  const firedRef = useRef(false);

  const stopHold = () => {
    if (rafRef.current != null) {
      cancelAnimationFrame(rafRef.current);
      rafRef.current = null;
    }
    setHolding(false);
    setProgress(0);
  };

  useEffect(() => {
    return () => {
      if (rafRef.current != null) cancelAnimationFrame(rafRef.current);
    };
  }, []);

  const startHold = () => {
    if (disabled || holding) return;
    firedRef.current = false;
    setHolding(true);
    startRef.current = performance.now();

    const tick = (now: number) => {
      const elapsed = now - startRef.current;
      const pct = Math.min(1, elapsed / holdMs);
      setProgress(pct);
      if (pct >= 1) {
        if (!firedRef.current) {
          firedRef.current = true;
          stopHold();
          onConfirm();
        }
        return;
      }
      rafRef.current = requestAnimationFrame(tick);
    };

    rafRef.current = requestAnimationFrame(tick);
  };

  return (
    <motion.button
      type="button"
      disabled={disabled}
      title={title}
      className={`em-hold-btn ${holding ? "holding" : ""} ${className}`.trim()}
      onPointerDown={startHold}
      onPointerUp={stopHold}
      onPointerLeave={stopHold}
      onPointerCancel={stopHold}
      onKeyDown={(e) => {
        if ((e.key === "Enter" || e.key === " ") && !holding && !disabled) {
          e.preventDefault();
          startHold();
        }
      }}
      onKeyUp={(e) => {
        if (e.key === "Enter" || e.key === " ") {
          stopHold();
        }
      }}
      whileHover={disabled ? undefined : tactileHover}
      whileTap={disabled ? undefined : tactileTap}
      transition={springSnappy}
    >
      <span
        className="em-hold-btn-fill"
        aria-hidden="true"
        style={{ transform: `scaleX(${progress})` }}
      />
      <span className="em-hold-btn-content">
        {holding ? holdLabel : children}
      </span>
    </motion.button>
  );
}

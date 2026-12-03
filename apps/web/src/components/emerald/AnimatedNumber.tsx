import { useEffect, useRef, useState } from "react";
import { useMotionValue, useReducedMotion, useSpring } from "motion/react";

interface AnimatedNumberProps {
  value: number | null | undefined;
  decimals?: number;
  suffix?: string;
  prefix?: string;
  fallback?: string;
  className?: string;
}

/**
 * Smoothly interpolates numeric telemetry/KPI values using Motion's spring physics
 * with tabular-nums alignment and it-IT locale formatting.
 */
export function AnimatedNumber({
  value,
  decimals = 0,
  suffix = "",
  prefix = "",
  fallback = "N/D",
  className = "",
}: AnimatedNumberProps) {
  const prefersReducedMotion = useReducedMotion();
  const isValid = value != null && Number.isFinite(value);
  const target = isValid ? value : 0;

  const motionValue = useMotionValue(target);
  const springValue = useSpring(motionValue, {
    stiffness: 180,
    damping: 26,
    mass: 0.7,
  });

  const [display, setDisplay] = useState<number>(target);
  const hasInitialized = useRef(false);

  useEffect(() => {
    if (!isValid) return;
    if (prefersReducedMotion || !hasInitialized.current) {
      motionValue.jump(target);
      setDisplay(target);
      hasInitialized.current = true;
      return;
    }
    motionValue.set(target);
  }, [target, isValid, prefersReducedMotion, motionValue]);

  useEffect(() => {
    const unsub = springValue.on("change", (latest) => {
      if (Number.isFinite(latest)) {
        setDisplay(latest);
      }
    });
    return unsub;
  }, [springValue]);

  if (!isValid) {
    return <span className={className}>{fallback}</span>;
  }

  const formatted = new Intl.NumberFormat("it-IT", {
    minimumFractionDigits: decimals,
    maximumFractionDigits: decimals,
  }).format(Math.abs(display) < Math.pow(10, -(decimals + 1)) ? 0 : display);

  return (
    <span className={`em-num-tech ${className}`.trim()} style={{ fontVariantNumeric: "tabular-nums" }}>
      {prefix}
      {formatted}
      {suffix}
    </span>
  );
}

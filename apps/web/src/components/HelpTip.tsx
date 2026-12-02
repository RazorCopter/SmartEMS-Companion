import { useCallback, useEffect, useRef, useState } from "react";
import { createPortal } from "react-dom";
import { Info } from "lucide-react";

export function HelpTip({
  id,
  title,
  text,
  align = "left",
}: {
  id: string;
  title: string;
  text: string;
  align?: "left" | "right";
}) {
  const [open, setOpen] = useState(false);
  const [coords, setCoords] = useState<{ top: number; left: number; above: boolean }>({
    top: 0,
    left: 0,
    above: false,
  });
  const btnRef = useRef<HTMLButtonElement | null>(null);

  const updatePosition = useCallback(() => {
    const btn = btnRef.current;
    if (!btn || typeof window === "undefined") return;
    const rect = btn.getBoundingClientRect();
    const bubbleWidth = Math.min(275, window.innerWidth * 0.76);
    const pad = 12;
    let left = align === "right" ? rect.right - bubbleWidth : rect.left;
    left = Math.max(pad, Math.min(left, window.innerWidth - bubbleWidth - pad));
    const spaceBelow = window.innerHeight - rect.bottom;
    const above = spaceBelow < 140 && rect.top > 140;
    const top = above ? rect.top - 8 : rect.bottom + 8;
    setCoords({ top, left, above });
  }, [align]);

  useEffect(() => {
    if (!open) return;
    updatePosition();
    const onScrollOrResize = () => updatePosition();
    window.addEventListener("scroll", onScrollOrResize, true);
    window.addEventListener("resize", onScrollOrResize);
    return () => {
      window.removeEventListener("scroll", onScrollOrResize, true);
      window.removeEventListener("resize", onScrollOrResize);
    };
  }, [open, updatePosition]);

  const show = () => {
    updatePosition();
    setOpen(true);
  };

  return (
    <span
      className={`tip-wrap ${open ? "is-open" : ""}`}
      onMouseEnter={show}
      onMouseLeave={() => setOpen(false)}
    >
      <button
        ref={btnRef}
        type="button"
        className="tip-btn"
        aria-label={`Spiegazione: ${title}`}
        aria-expanded={open}
        aria-controls={id}
        onFocus={show}
        onBlur={() => setOpen(false)}
        onClick={() => (open ? setOpen(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "Escape") setOpen(false);
        }}
      >
        <Info size={13} aria-hidden="true" />
      </button>
      {open &&
        typeof document !== "undefined" &&
        createPortal(
          <span
            id={id}
            role="tooltip"
            className={`tip-bubble tip-bubble-portal ${coords.above ? "is-above" : ""}`}
            style={{ top: coords.top, left: coords.left }}
          >
            <strong>{title}:</strong> {text}
          </span>,
          document.body
        )}
    </span>
  );
}

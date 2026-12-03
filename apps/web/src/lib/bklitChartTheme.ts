import * as echarts from "echarts";
import type { EChartsOption, LineSeriesOption } from "echarts";

function hexToRgba(color: string, alpha: number): string {
  const c = color.trim();
  if (c.startsWith("#")) {
    const raw = c.slice(1);
    const full = raw.length === 3 ? raw.split("").map((ch) => ch + ch).join("") : raw;
    if (full.length === 6) {
      const r = parseInt(full.slice(0, 2), 16);
      const g = parseInt(full.slice(2, 4), 16);
      const b = parseInt(full.slice(4, 6), 16);
      return `rgba(${r}, ${g}, ${b}, ${alpha})`;
    }
  }
  const rgbMatch = c.match(/^rgba?\(([^)]+)\)$/i);
  if (rgbMatch) {
    const parts = rgbMatch[1].split(",").map((p) => p.trim());
    if (parts.length >= 3) {
      return `rgba(${parts[0]}, ${parts[1]}, ${parts[2]}, ${alpha})`;
    }
  }
  return color;
}

/**
 * Bklit UI-inspired vertical area gradient fill (fades smoothly to 0 at baseline).
 */
export function bklitAreaGradient(color: string, topAlpha = 0.28, bottomAlpha = 0.0): echarts.graphic.LinearGradient {
  return new echarts.graphic.LinearGradient(0, 0, 0, 1, [
    { offset: 0, color: hexToRgba(color, topAlpha) },
    { offset: 0.75, color: hexToRgba(color, topAlpha * 0.28) },
    { offset: 1, color: hexToRgba(color, bottomAlpha) },
  ]);
}

/**
 * Bklit UI-inspired glassmorphism tooltip + dashed crosshair + X-axis Date Pill.
 */
export function bklitTooltipConfig(palette: {
  tooltipBg?: string;
  tooltipBorder?: string;
  textPrimary: string;
}): EChartsOption["tooltip"] {
  return {
    trigger: "axis",
    confine: true,
    backgroundColor: palette.tooltipBg ?? "rgba(10, 18, 28, 0.86)",
    borderColor: palette.tooltipBorder ?? "rgba(148, 163, 184, 0.22)",
    borderWidth: 1,
    padding: [10, 13],
    textStyle: {
      color: palette.textPrimary,
      fontSize: 12,
      fontFamily: "Inter Variable, Inter, system-ui, sans-serif",
    },
    extraCssText:
      "backdrop-filter: blur(12px); -webkit-backdrop-filter: blur(12px); border-radius: 10px; box-shadow: 0 12px 32px rgba(0, 0, 0, 0.42);",
    axisPointer: {
      type: "line",
      lineStyle: {
        color: "rgba(16, 185, 129, 0.48)",
        width: 1,
        type: "dashed",
      },
      label: {
        show: true,
        backgroundColor: "rgba(13, 27, 40, 0.94)",
        borderColor: "rgba(16, 185, 129, 0.45)",
        borderWidth: 1,
        borderRadius: 999,
        padding: [4, 9],
        color: "#e2f8ef",
        fontSize: 11,
        fontWeight: 600,
      },
    },
  };
}

/**
 * Bklit UI-inspired smooth curve + hover halo dot styling.
 */
export function bklitLineEnhancement(color: string, smooth = 0.34): Partial<LineSeriesOption> {
  return {
    showSymbol: false,
    symbol: "circle",
    symbolSize: 8,
    smooth,
    emphasis: {
      focus: "series",
      itemStyle: {
        color,
        borderColor: "rgba(255, 255, 255, 0.55)",
        borderWidth: 4,
        shadowBlur: 12,
        shadowColor: color,
      },
    },
  };
}

/**
 * Minimal gridline styling (removes redundant axis ticks/lines so curves stand out).
 */
export const bklitAxisLineClean = {
  axisLine: { show: false },
  axisTick: { show: false },
} as const;

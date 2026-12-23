export type ThemeStyle = "emerald";
export type ColorSchemePreference = "dark" | "light" | "system";
export type ResolvedColorScheme = "dark" | "light";
export type UiDensity = "comfortable" | "compact";

/** Layout of the live dashboard: the standard one, the 24 h reactor dial, or the single-line schematic. */
export type DashboardTheme = "current" | "reactor" | "schematic";

export interface ThemePreferences {
  style: ThemeStyle;
  color_scheme: ColorSchemePreference;
  density: UiDensity;
  reduced_motion: boolean;
  dashboard_theme: DashboardTheme;
}

export const DEFAULT_THEME_PREFERENCES: ThemePreferences = {
  style: "emerald",
  color_scheme: "dark",
  density: "comfortable",
  reduced_motion: false,
  dashboard_theme: "current",
};

export interface ChartPalette {
  canvasBg: string;
  tooltipBg: string;
  tooltipBorder: string;
  textPrimary: string;
  textSecondary: string;
  axisLabel: string;
  splitLine: string;
  sliderBorder: string;
  pv: string;
  pvArea: string;
  home: string;
  battery: string;
  batteryArea: string;
  grid: string;
  soc: string;
  shadow: string;
  safety: string;
  sem: string;
  candidate: string;
}

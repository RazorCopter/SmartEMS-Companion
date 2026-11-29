import { createContext, useContext } from "react";
import { getChartPalette } from "./themeRegistry";
import {
  DEFAULT_THEME_PREFERENCES,
  type ChartPalette,
  type ResolvedColorScheme,
  type ThemePreferences,
  type ThemeStyle,
} from "./themeTypes";

export interface ThemeContextValue {
  preferences: ThemePreferences;
  effectiveStyle: ThemeStyle;
  resolvedScheme: ResolvedColorScheme;
  reducedMotion: boolean;
  chartPalette: ChartPalette;
  syncing: boolean;
  updatePreferences: (patch: Partial<ThemePreferences>) => void;
  toggleColorScheme: () => void;
  resetToDefault: () => void;
}

export const ThemeContext = createContext<ThemeContextValue | null>(null);

const FALLBACK_THEME_CTX: ThemeContextValue = {
  preferences: DEFAULT_THEME_PREFERENCES,
  effectiveStyle: "emerald",
  resolvedScheme: "dark",
  reducedMotion: false,
  chartPalette: getChartPalette("emerald", "dark"),
  syncing: false,
  updatePreferences: () => {},
  toggleColorScheme: () => {},
  resetToDefault: () => {},
};

export function useOptionalTheme(): ThemeContextValue {
  return useContext(ThemeContext) ?? FALLBACK_THEME_CTX;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) {
    throw new Error("useTheme deve essere utilizzato all'interno di ThemeProvider");
  }
  return ctx;
}

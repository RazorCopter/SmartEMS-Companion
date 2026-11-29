import { type ReactNode, useCallback, useEffect, useMemo, useState } from "react";
import { apiFetch } from "../lib/api";
import { getChartPalette } from "./themeRegistry";
import {
  applyThemeAttributes,
  loadCachedPreferences,
  resolveSystemReducedMotion,
  resolveSystemScheme,
  sanitizePreferences,
  saveCachedPreferences,
} from "./themeStorage";
import {
  DEFAULT_THEME_PREFERENCES,
  type ResolvedColorScheme,
  type ThemePreferences,
} from "./themeTypes";
import { ThemeContext, type ThemeContextValue } from "./useTheme";

interface Props {
  username?: string | null;
  children: ReactNode;
}

export function ThemeProvider({ username, children }: Props) {
  const [preferences, setPreferences] = useState<ThemePreferences>(() => loadCachedPreferences(username));
  const [systemScheme, setSystemScheme] = useState<ResolvedColorScheme>(() => resolveSystemScheme());
  const [osReducedMotion, setOsReducedMotion] = useState<boolean>(() => resolveSystemReducedMotion());
  const [syncing, setSyncing] = useState(false);

  useEffect(() => {
    if (typeof window === "undefined" || typeof window.matchMedia !== "function") return;
    const mqScheme = window.matchMedia("(prefers-color-scheme: light)");
    const mqMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
    const onScheme = () => setSystemScheme(mqScheme.matches ? "light" : "dark");
    const onMotion = () => setOsReducedMotion(mqMotion.matches);
    mqScheme.addEventListener("change", onScheme);
    mqMotion.addEventListener("change", onMotion);
    return () => {
      mqScheme.removeEventListener("change", onScheme);
      mqMotion.removeEventListener("change", onMotion);
    };
  }, []);

  useEffect(() => {
    if (!username) {
      setPreferences(loadCachedPreferences(null));
      return;
    }

    setPreferences(loadCachedPreferences(username));

    let cancelled = false;
    apiFetch<ThemePreferences>("/api/v1/user/preferences")
      .then((serverPrefs) => {
        if (cancelled) return;
        const clean = sanitizePreferences(serverPrefs);
        setPreferences(clean);
        saveCachedPreferences(clean, username);
      })
      .catch(() => {
        // Keep local cache / default if API unavailable
      });

    return () => {
      cancelled = true;
    };
  }, [username]);

  const effectiveStyle = "emerald" as const;
  const resolvedScheme: ResolvedColorScheme =
    preferences.color_scheme === "system" ? systemScheme : preferences.color_scheme;
  const reducedMotion = preferences.reduced_motion || osReducedMotion;

  useEffect(() => {
    applyThemeAttributes({ ...preferences, style: effectiveStyle }, resolvedScheme, osReducedMotion);
  }, [preferences, resolvedScheme, osReducedMotion]);

  const persist = useCallback(
    (next: ThemePreferences) => {
      const clean = sanitizePreferences(next);
      setPreferences(clean);
      saveCachedPreferences(clean, username);
      if (username) {
        setSyncing(true);
        apiFetch<ThemePreferences>("/api/v1/user/preferences", {
          method: "PUT",
          body: JSON.stringify(clean),
        })
          .catch(() => {})
          .finally(() => setSyncing(false));
      }
    },
    [username],
  );

  const updatePreferences = useCallback(
    (patch: Partial<ThemePreferences>) => {
      persist({ ...preferences, ...patch, style: "emerald" });
    },
    [preferences, persist],
  );

  const toggleColorScheme = useCallback(() => {
    const nextScheme: ResolvedColorScheme = resolvedScheme === "dark" ? "light" : "dark";
    updatePreferences({ color_scheme: nextScheme });
  }, [resolvedScheme, updatePreferences]);

  const resetToDefault = useCallback(() => {
    persist({ ...DEFAULT_THEME_PREFERENCES });
  }, [persist]);

  const chartPalette = useMemo(
    () => getChartPalette(effectiveStyle, resolvedScheme),
    [resolvedScheme],
  );

  const value = useMemo<ThemeContextValue>(
    () => ({
      preferences,
      effectiveStyle,
      resolvedScheme,
      reducedMotion,
      chartPalette,
      syncing,
      updatePreferences,
      toggleColorScheme,
      resetToDefault,
    }),
    [
      preferences,
      resolvedScheme,
      reducedMotion,
      chartPalette,
      syncing,
      updatePreferences,
      toggleColorScheme,
      resetToDefault,
    ],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

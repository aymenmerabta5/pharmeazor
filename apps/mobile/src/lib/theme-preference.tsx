import AsyncStorage from "@react-native-async-storage/async-storage";
import * as React from "react";
import { Appearance, Platform, useColorScheme } from "react-native";
import {
  parseThemePreference,
  resolveThemeScheme,
  THEME_STORAGE_KEY,
  themeClassNames,
  type ResolvedScheme,
  type ThemePreference,
} from "./theme-preference-model";

interface ThemePreferenceContextValue {
  preference: ThemePreference;
  resolvedScheme: ResolvedScheme;
  setPreference(preference: ThemePreference): void;
}

const ThemePreferenceContext = React.createContext<ThemePreferenceContextValue | null>(null);

/**
 * Owns the light/dark/system choice.
 *
 * Native tokens follow `Appearance`, so the choice is applied there with
 * `Appearance.setColorScheme`. On web the tokens are CSS variables behind
 * uniwind's light/dark variants: an explicit choice toggles the matching root
 * class, and "system" removes both classes so the media query decides.
 */
export function ThemePreferenceProvider({
  children,
}: {
  children: React.ReactNode;
}): React.JSX.Element {
  const systemScheme: ResolvedScheme = useColorScheme() === "dark" ? "dark" : "light";
  const [preference, setPreferenceState] = React.useState<ThemePreference>("system");

  React.useEffect(() => {
    let cancelled = false;
    AsyncStorage.getItem(THEME_STORAGE_KEY)
      .then((stored) => {
        if (!cancelled) setPreferenceState(parseThemePreference(stored));
      })
      .catch(() => {
        // A storage failure only loses the saved choice; the system scheme
        // stays in force.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  const resolvedScheme = resolveThemeScheme(preference, systemScheme);

  React.useEffect(() => {
    if (Platform.OS === "web") {
      const classes = themeClassNames(preference, resolvedScheme);
      const root = document.documentElement;
      root.classList.toggle("light", classes.light);
      root.classList.toggle("dark", classes.dark);
      return;
    }
    Appearance.setColorScheme(preference === "system" ? "unspecified" : preference);
  }, [preference, resolvedScheme]);

  const setPreference = React.useCallback((next: ThemePreference) => {
    setPreferenceState(next);
    AsyncStorage.setItem(THEME_STORAGE_KEY, next).catch(() => {
      // The in-memory choice still applies for this session.
    });
  }, []);

  const value = React.useMemo(
    () => ({ preference, resolvedScheme, setPreference }),
    [preference, resolvedScheme, setPreference],
  );

  return <ThemePreferenceContext value={value}>{children}</ThemePreferenceContext>;
}

export function useThemePreference(): ThemePreferenceContextValue {
  const value = React.useContext(ThemePreferenceContext);
  if (!value) throw new Error("useThemePreference must be used inside ThemePreferenceProvider");
  return value;
}

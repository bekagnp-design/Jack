import AsyncStorage from '@react-native-async-storage/async-storage';
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from 'react';
import { translate, type Lang, type MessageKey } from '@/lib/i18n';
import { DEFAULT_SETTINGS, parseSettings, type Settings } from '@/lib/settings';

const KEY = 'ste.settings.v1';

export type T = (key: MessageKey, vars?: Record<string, string | number>) => string;

interface SettingsCtx {
  settings: Settings;
  loaded: boolean;
  update(patch: Partial<Omit<Settings, 'v'>>): void;
  lang: Lang;
  t: T;
}

const Ctx = createContext<SettingsCtx | null>(null);

export function SettingsProvider({ children }: { children: ReactNode }) {
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const [loaded, setLoaded] = useState(false);

  useEffect(() => {
    AsyncStorage.getItem(KEY)
      .then((raw) => setSettings(parseSettings(raw)))
      .catch(() => undefined)
      .finally(() => setLoaded(true));
  }, []);

  const update = useCallback((patch: Partial<Omit<Settings, 'v'>>) => {
    setSettings((prev) => {
      const next = parseSettings(JSON.stringify({ ...prev, ...patch }));
      AsyncStorage.setItem(KEY, JSON.stringify(next)).catch(() => undefined);
      return next;
    });
  }, []);

  const value = useMemo<SettingsCtx>(() => {
    const lang = settings.lang;
    return { settings, loaded, update, lang, t: (k, v) => translate(lang, k, v) };
  }, [settings, loaded, update]);

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useSettings(): SettingsCtx {
  const c = useContext(Ctx);
  if (!c) throw new Error('useSettings outside SettingsProvider');
  return c;
}

export function useT(): T {
  return useSettings().t;
}

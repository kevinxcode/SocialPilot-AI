import { useCallback, useEffect, useState } from 'react';
import { getActiveSettings, updateActiveSettings, type DeepPartial } from '@/services/storage/settings';
import { translate, type TKey } from '@/i18n';
import type { Settings } from '@/types/models';

/** Settings of the project open in the dashboard; `update` saves project settings for that project only. */
export function useSettings() {
  const [settings, setSettings] = useState<Settings | null>(null);
  const show = useCallback((s: Settings) => {
    document.documentElement.lang = s.language; // read by tr() in '@/i18n'
    setSettings(s);
  }, []);
  useEffect(() => {
    let alive = true;
    const read = () => getActiveSettings().then((s) => alive && show(s));
    void read();
    const onChange = (changes: Record<string, chrome.storage.StorageChange>) => {
      if (changes.settings) void read();
    };
    chrome.storage.onChanged.addListener(onChange);
    return () => {
      alive = false;
      chrome.storage.onChanged.removeListener(onChange);
    };
  }, [show]);
  const update = useCallback(async (patch: DeepPartial<Settings>) => {
    show(await updateActiveSettings(patch));
  }, [show]);
  return { settings, update };
}

export function useT() {
  const { settings } = useSettings();
  const lang = settings?.language ?? 'id';
  return useCallback((k: TKey) => translate(lang, k), [lang]);
}

/** Applies the theme to the window and tells which one is really shown (also when it follows the system). */
export function useTheme(theme: Settings['theme'] | undefined): boolean {
  const [isDark, setDark] = useState(false);
  useEffect(() => {
    const mq = window.matchMedia?.('(prefers-color-scheme: dark)');
    const apply = () => {
      const dark = theme === 'dark' || (theme !== 'light' && !!mq?.matches);
      document.documentElement.classList.toggle('dark', dark);
      setDark(dark);
    };
    apply();
    mq?.addEventListener?.('change', apply);
    return () => mq?.removeEventListener?.('change', apply);
  }, [theme]);
  return isDark;
}

// 合成下单偏好：轻量合成三态。和主题一样存 SecureStore，改完立刻生效。
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { sanitizeLiteMode, type LiteMode } from './craftopts';

export interface CraftPrefs {
  /** 轻量合成：跟随网络默认 / 强制开 / 强制关 */
  lite: LiteMode;
}

export const DEFAULT_CRAFT_PREFS: CraftPrefs = { lite: 'auto' };

const KEY = 'ui.craft';

function loadPrefs(): CraftPrefs {
  try {
    const raw = JSON.parse(SecureStore.getItem(KEY) ?? 'null');
    return { lite: sanitizeLiteMode(raw?.lite) };
  } catch {
    return DEFAULT_CRAFT_PREFS;
  }
}

interface CraftCtx {
  prefs: CraftPrefs;
  setLite: (mode: LiteMode) => void;
}

const Ctx = createContext<CraftCtx | null>(null);

export function CraftPrefsProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<CraftPrefs>(loadPrefs);

  const update = useCallback((next: CraftPrefs) => {
    setPrefs(next);
    try {
      SecureStore.setItem(KEY, JSON.stringify(next));
    } catch {
      // 存不下就只在本次运行里生效
    }
  }, []);

  const value = useMemo<CraftCtx>(
    () => ({
      prefs,
      setLite: (mode) => update({ ...prefs, lite: sanitizeLiteMode(mode) }),
    }),
    [prefs, update],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCraftPrefs(): CraftCtx {
  const ctx = useContext(Ctx);
  return ctx ?? { prefs: DEFAULT_CRAFT_PREFS, setLite: () => {} };
}

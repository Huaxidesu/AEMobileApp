// 合成下单与追踪偏好：轻量合成三态、连接保活、完成提醒、CPU 列表排序。
// 和主题一样存 SecureStore，改完立刻生效。
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { sanitizeFlag, sanitizeLiteMode, type LiteMode } from './craftopts';
import { sanitizeCpuSortBy, sanitizeCpuSortDir, type CpuSortBy, type CpuSortDir } from './cpulogic';

export interface CraftPrefs {
  /** 轻量合成：跟随网络默认 / 强制开 / 强制关 */
  lite: LiteMode;
  /** 有订单在跟时保持 AE 连接（前台服务），默认开启 */
  keepAlive: boolean;
  /** 订单完成或失败时发系统通知，默认开启 */
  notify: boolean;
  /** CPU 列表排序类型，与游戏内 CPU 排序按钮一致 */
  cpuSortBy: CpuSortBy;
  /** CPU 列表排序方向：asc 为游戏内升序，desc 为降序 */
  cpuSortDir: CpuSortDir;
  /** CPU 明细隐藏仅储存条目；与图标库「隐藏已存」一样作为本机偏好持久化 */
  hideStored: boolean;
}

export const DEFAULT_CRAFT_PREFS: CraftPrefs = {
  lite: 'auto', keepAlive: true, notify: true, cpuSortBy: 'name', cpuSortDir: 'asc', hideStored: false,
};

const KEY = 'ui.craft';

function loadPrefs(): CraftPrefs {
  try {
    const raw = JSON.parse(SecureStore.getItem(KEY) ?? 'null');
    return {
      lite: sanitizeLiteMode(raw?.lite),
      keepAlive: sanitizeFlag(raw?.keepAlive, DEFAULT_CRAFT_PREFS.keepAlive),
      notify: sanitizeFlag(raw?.notify, DEFAULT_CRAFT_PREFS.notify),
      cpuSortBy: sanitizeCpuSortBy(raw?.cpuSortBy),
      cpuSortDir: sanitizeCpuSortDir(raw?.cpuSortDir),
      hideStored: sanitizeFlag(raw?.hideStored, DEFAULT_CRAFT_PREFS.hideStored),
    };
  } catch {
    return DEFAULT_CRAFT_PREFS;
  }
}

interface CraftCtx {
  prefs: CraftPrefs;
  setLite: (mode: LiteMode) => void;
  setKeepAlive: (on: boolean) => void;
  setNotify: (on: boolean) => void;
  setCpuSortBy: (by: CpuSortBy) => void;
  setCpuSortDir: (dir: CpuSortDir) => void;
  setHideStored: (on: boolean) => void;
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
      setKeepAlive: (on) => update({ ...prefs, keepAlive: !!on }),
      setNotify: (on) => update({ ...prefs, notify: !!on }),
      setCpuSortBy: (by) => update({ ...prefs, cpuSortBy: sanitizeCpuSortBy(by) }),
      setCpuSortDir: (dir) => update({ ...prefs, cpuSortDir: sanitizeCpuSortDir(dir) }),
      setHideStored: (on) => update({ ...prefs, hideStored: !!on }),
    }),
    [prefs, update],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCraftPrefs(): CraftCtx {
  const ctx = useContext(Ctx);
  return ctx ?? {
    prefs: DEFAULT_CRAFT_PREFS, setLite: () => {}, setKeepAlive: () => {}, setNotify: () => {},
    setCpuSortBy: () => {}, setCpuSortDir: () => {}, setHideStored: () => {},
  };
}

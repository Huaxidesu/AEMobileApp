// 下单页三排快捷按钮的数值。和主题一样存 SecureStore，改完立刻生效（下单页订阅这个 context）。
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { isLegacyAddSmall, sanitizeOps, OP_SET_SIZE } from './quantity';

export interface QuantityPrefs {
  /** 第一排：对当前值做乘法 */
  mul: number[];
  /** 第二排：小额度加法 */
  addSmall: number[];
  /** 第三排：大额度加法（1k / 1M / 1G / 1T） */
  addLarge: number[];
}

export type QuantityRow = keyof QuantityPrefs;

export const DEFAULT_QUANTITY_PREFS: QuantityPrefs = {
  mul: [1, 2, 10, 100],
  addSmall: [1, 10, 100, 1000],
  addLarge: [1000, 1000000, 1000000000, 1000000000000],
};

export const QUANTITY_ROW_LABELS: Record<QuantityRow, string> = {
  mul: '乘法（×N）',
  addSmall: '加法（+N）',
  addLarge: '大数加法',
};

const KEY = 'ui.quantity';

/**
 * 旧默认值 → 新默认值的一次性迁移。
 *
 * 老用户 SecureStore 里存着旧默认值，只改常量对他们无效，所以在这里替换一次：
 * **只有整排仍等于旧默认值时才换**，玩家自己调过的保持原样（判定见 quantity.ts）。
 */
function migrateLegacy(raw: any): any {
  if (!isLegacyAddSmall(raw?.addSmall)) return raw;
  return { ...raw, addSmall: DEFAULT_QUANTITY_PREFS.addSmall.slice() };
}

function cleanPrefs(raw: any): QuantityPrefs {
  return {
    mul: sanitizeOps(raw?.mul, DEFAULT_QUANTITY_PREFS.mul),
    addSmall: sanitizeOps(raw?.addSmall, DEFAULT_QUANTITY_PREFS.addSmall),
    addLarge: sanitizeOps(raw?.addLarge, DEFAULT_QUANTITY_PREFS.addLarge),
  };
}

function loadPrefs(): QuantityPrefs {
  try {
    const stored = JSON.parse(SecureStore.getItem(KEY) ?? 'null');
    const migrated = migrateLegacy(stored);
    const prefs = cleanPrefs(migrated);
    // 迁移过就立刻写回，避免每次启动都算一遍
    if (migrated !== stored) {
      try {
        SecureStore.setItem(KEY, JSON.stringify(prefs));
      } catch {
        // 存不下就只在本次运行里生效
      }
    }
    return prefs;
  } catch {
    return DEFAULT_QUANTITY_PREFS;
  }
}

interface QuantityCtx {
  prefs: QuantityPrefs;
  /** 改某一排的某一格 */
  setSlot: (row: QuantityRow, index: number, value: number) => void;
  reset: () => void;
}

const Ctx = createContext<QuantityCtx | null>(null);

export function QuantityProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<QuantityPrefs>(loadPrefs);

  const update = useCallback((next: QuantityPrefs) => {
    const clean = cleanPrefs(next);
    setPrefs(clean);
    try {
      SecureStore.setItem(KEY, JSON.stringify(clean));
    } catch {
      // 存不下就只在本次运行里生效
    }
  }, []);

  const value = useMemo<QuantityCtx>(
    () => ({
      prefs,
      setSlot: (row, index, v) => {
        const list = prefs[row].slice(0, OP_SET_SIZE);
        list[index] = v;
        update({ ...prefs, [row]: list });
      },
      reset: () => update(DEFAULT_QUANTITY_PREFS),
    }),
    [prefs, update],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useQuantityPrefs(): QuantityCtx {
  const ctx = useContext(Ctx);
  return (
    ctx ?? {
      prefs: DEFAULT_QUANTITY_PREFS,
      setSlot: () => {},
      reset: () => {},
    }
  );
}

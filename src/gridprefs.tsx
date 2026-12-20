// 物品网格的显示偏好：每行几列、每页几行（= 分页大小）、浏览方式（无限下滑 / 翻页）。
// 和主题一样存在 SecureStore 里，改完立刻生效（物品页订阅这个 context）。
import React, { createContext, useCallback, useContext, useMemo, useState } from 'react';
import * as SecureStore from 'expo-secure-store';
import { DEFAULT_GRID, GRID_LIMITS, parseGridPrefs, sanitizeGridPrefs } from './gridlogic';
import type { GridMode, GridPrefs } from './gridlogic';

export { DEFAULT_GRID, GRID_LIMITS };
export type { GridMode, GridPrefs };

const KEY = 'ui.grid';

function loadPrefs(): GridPrefs {
  try {
    return parseGridPrefs(SecureStore.getItem(KEY));
  } catch {
    return DEFAULT_GRID;
  }
}

interface GridCtx {
  prefs: GridPrefs;
  /** 每页能放几个物品（仅翻页模式使用） */
  pageSize: number;
  setColumns: (n: number) => void;
  setRows: (n: number) => void;
  setMode: (m: GridMode) => void;
  /** 切换分组视图 */
  setGrouped: (on: boolean) => void;
  /** 分组视图下是否隐藏已存储段 */
  setHideStored: (on: boolean) => void;
  /** 是否在物品格子下方显示名称（默认显示） */
  setShowNames: (on: boolean) => void;
  reset: () => void;
}

const Ctx = createContext<GridCtx | null>(null);

export function GridProvider({ children }: { children: React.ReactNode }) {
  const [prefs, setPrefs] = useState<GridPrefs>(loadPrefs);

  const update = useCallback((next: GridPrefs) => {
    const clean = sanitizeGridPrefs(next);
    setPrefs(clean);
    try {
      SecureStore.setItem(KEY, JSON.stringify(clean));
    } catch {
      // 存不下就只在本次运行里生效
    }
  }, []);

  const value = useMemo<GridCtx>(
    () => ({
      prefs,
      pageSize: prefs.columns * prefs.rows,
      setColumns: (n) => update({ ...prefs, columns: n }),
      setRows: (n) => update({ ...prefs, rows: n }),
      setMode: (m) => update({ ...prefs, mode: m }),
      setGrouped: (on) => update({ ...prefs, grouped: on }),
      setHideStored: (on) => update({ ...prefs, hideStored: on }),
      setShowNames: (on) => update({ ...prefs, showNames: on }),
      reset: () => update(DEFAULT_GRID),
    }),
    [prefs, update],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useGrid(): GridCtx {
  const ctx = useContext(Ctx);
  return (
    ctx ?? {
      prefs: DEFAULT_GRID,
      pageSize: DEFAULT_GRID.columns * DEFAULT_GRID.rows,
      setColumns: () => {},
      setRows: () => {},
      setMode: () => {},
      setGrouped: () => {},
      setHideStored: () => {},
      setShowNames: () => {},
      reset: () => {},
    }
  );
}

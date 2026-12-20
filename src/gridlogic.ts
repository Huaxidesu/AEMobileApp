// 物品网格偏好的纯逻辑：默认值、读取旧记录与写入前的归一化。
// 与 SecureStore / React 分离，便于在 Node 中验证兼容行为。

/** scroll = 无限下滑（默认）；page = 分页，底部翻页条可跳页 */
export type GridMode = 'scroll' | 'page';

export interface GridPrefs {
  /** 每行几列 */
  columns: number;
  /** 每页几行（翻页模式的页大小 = columns × rows） */
  rows: number;
  /** 浏览方式 */
  mode: GridMode;
  /** 分组视图：按 正在合成 / 计划合成 / 已存储 分段排列 */
  grouped: boolean;
  /** 分组视图下隐藏「已存储」段 */
  hideStored: boolean;
  /** 每个物品格子下方显示名称（默认显示） */
  showNames: boolean;
}

export const GRID_LIMITS = {
  columns: { min: 2, max: 8 },
  rows: { min: 2, max: 12 },
};

/** 名称标签区高度：与图标卡间距 4，加两行 11 号字（14 行高）。物品页与布局预览共用。 */
export const GRID_NAME_HEIGHT = 32;

export const DEFAULT_GRID: GridPrefs = {
  columns: 4,
  rows: 6,
  mode: 'scroll',
  grouped: false,
  hideStored: false,
  showNames: true,
};

function clamp(v: number, min: number, max: number): number {
  return Math.max(min, Math.min(max, v));
}

/** 立即生效并落盘的值：数值收敛到允许范围，布尔开关只认明确的 true / false。 */
export function sanitizeGridPrefs(next: GridPrefs): GridPrefs {
  return {
    columns: clamp(next.columns, GRID_LIMITS.columns.min, GRID_LIMITS.columns.max),
    rows: clamp(next.rows, GRID_LIMITS.rows.min, GRID_LIMITS.rows.max),
    mode: next.mode === 'page' ? 'page' : 'scroll',
    grouped: next.grouped === true,
    hideStored: next.hideStored === true,
    showNames: next.showNames !== false,
  };
}

/**
 * 解析 SecureStore 中的记录。
 * 旧版本没有 showNames：按默认显示处理；只有显式写入的 false 才隐藏。
 */
export function parseGridPrefs(raw: string | null): GridPrefs {
  if (!raw) return DEFAULT_GRID;
  try {
    const p = JSON.parse(raw);
    const columns = Number(p?.columns);
    const rows = Number(p?.rows);
    return sanitizeGridPrefs({
      columns: Number.isFinite(columns) ? columns : DEFAULT_GRID.columns,
      rows: Number.isFinite(rows) ? rows : DEFAULT_GRID.rows,
      mode: p?.mode === 'page' ? 'page' : 'scroll',
      grouped: p?.grouped === true,
      hideStored: p?.hideStored === true,
      showNames: p?.showNames !== false,
    });
  } catch {
    return DEFAULT_GRID;
  }
}

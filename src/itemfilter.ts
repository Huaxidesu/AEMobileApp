// 物品页的纯筛选规则：类型多选与「可合成」对物品、流体、源质三类统一生效。
// 可合成状态来自服务端每行的 craftable 标记；带真实样板的流体/源质应保留，其余不显示。
export interface ItemKindFlags {
  item: boolean;
  fluid: boolean;
  essentia: boolean;
}

export interface ItemFilterRow {
  craftable: boolean;
  res: {
    isFluid: boolean;
    isEssentia: boolean;
  };
}

/** 行是否属于当前启用的库存类型（物品 / 流体 / 源质）。 */
export function matchesItemKind(row: Pick<ItemFilterRow, 'res'>, kinds: ItemKindFlags): boolean {
  return row.res.isFluid ? kinds.fluid : row.res.isEssentia ? kinds.essentia : kinds.item;
}

/** 可合成模式只保留 craftable=true 的三类行；全部模式不限制。 */
export function matchesCraftableFilter(row: Pick<ItemFilterRow, 'craftable'>, showAll: boolean): boolean {
  return showAll || row.craftable;
}

/** 按类型与可合成标记过滤，保持原始顺序且不修改入参。 */
export function filterItemRows<T extends ItemFilterRow>(
  rows: readonly T[],
  kinds: ItemKindFlags,
  showAll: boolean,
): T[] {
  const kindsAll = kinds.item && kinds.fluid && kinds.essentia;
  if (kindsAll && showAll) return rows.slice();
  return rows.filter((row) => matchesItemKind(row, kinds) && matchesCraftableFilter(row, showAll));
}

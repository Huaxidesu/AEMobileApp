// 物品页筛选规则：「可合成」只展示可合成物品，不包含流体与源质；
// 全部模式才按类型开关显示物品、流体、源质三类库存。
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

/** 当前筛选范围配套的类型开关：可合成只允许物品，全部模式三类全开。 */
export function itemKindsForScope(showAll: boolean): ItemKindFlags {
  return showAll
    ? { item: true, fluid: true, essentia: true }
    : { item: true, fluid: false, essentia: false };
}

/** 行是否属于当前启用的库存类型（物品 / 流体 / 源质）。 */
export function matchesItemKind(row: Pick<ItemFilterRow, 'res'>, kinds: ItemKindFlags): boolean {
  return row.res.isFluid ? kinds.fluid : row.res.isEssentia ? kinds.essentia : kinds.item;
}

/** 可合成模式只保留带可合成标记的普通物品；流体、源质即使在服务端带标记也不在此范围。 */
export function matchesCraftableFilter(row: Pick<ItemFilterRow, 'craftable' | 'res'>, showAll: boolean): boolean {
  return showAll || (row.craftable && !row.res.isFluid && !row.res.isEssentia);
}

/** 按类型与可合成条件过滤，保持原始顺序且不修改入参。 */
export function filterItemRows<T extends ItemFilterRow>(
  rows: readonly T[],
  kinds: ItemKindFlags,
  showAll: boolean,
): T[] {
  const kindsAll = kinds.item && kinds.fluid && kinds.essentia;
  if (kindsAll && showAll) return rows.slice();
  return rows.filter((row) => matchesItemKind(row, kinds) && matchesCraftableFilter(row, showAll));
}
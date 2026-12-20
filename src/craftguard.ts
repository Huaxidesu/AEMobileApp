// 合成计划入口守卫：以服务端库存行的 craftable 标记为唯一依据，缺失或非 true 一律不允许。
export interface CraftPlanCandidate {
  craftable?: boolean | null;
  kind?: string;
}

export function canGenerateCraftPlan(item: CraftPlanCandidate | null | undefined): boolean {
  return item?.craftable === true;
}
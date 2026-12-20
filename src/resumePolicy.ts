// 页面可见时建立的订阅在回到前台后的重连规则：回到前台必须重连，不能沿用手里的旧数据视图。
export interface ReconnectInput {
  /** 刚从后台回到前台；页面失焦后再聚焦时为 false。 */
  resumed: boolean;
  /** 上一次建立订阅时的数据键（服务器、主网与筛选条件）。 */
  lastKey: string;
  /** 当前数据键。 */
  currentKey: string;
  /** 距离上次实时帧的毫秒数。 */
  ageMs: number;
  /** 数据仍视为新鲜的时限。 */
  maxReuseMs?: number;
}

export function shouldReconnectOnVisible(input: ReconnectInput): boolean {
  return input.resumed || input.lastKey !== input.currentKey || input.ageMs > (input.maxReuseMs ?? 240000);
}

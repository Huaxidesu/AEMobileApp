// 下发给服务端的请求参数：抽成纯函数，便于单测断言「轻量开关、数量、合并目标」等字段没有漏发。
// 单测见 test/craftrequest.test.ts。

/** 主网坐标：AE 控制器所在位置，服务端靠它找到监控器与网络 */
export interface Mainnet {
  dimid: number;
  x: number;
  y: number;
  z: number;
}

export interface PlanInput {
  item: string;
  meta: number;
  nbt?: string | null;
  count: number;
  /** -1 跟随网络默认 / 0 关闭 / 1 开启 */
  lite: number;
}

export interface StartInput extends PlanInput {
  cpuId: number;
  allowMissing?: boolean;
}

/** plan 请求体。没有主网坐标时只发目标与数量，由服务端按令牌定位监控器 */
export function buildPlanParams(config: { mainnet?: Mainnet | null }, input: PlanInput): Record<string, any> {
  return {
    ...(config.mainnet ?? {}),
    item: input.item,
    meta: input.meta,
    nbt: input.nbt ?? '',
    count: input.count,
    lite: input.lite,
  };
}

/** start 请求体：多出 CPU 编号与「允许缺失」开关，轻量开关与计划阶段保持一致 */
export function buildStartParams(config: { mainnet?: Mainnet | null }, input: StartInput): Record<string, any> {
  return {
    ...(config.mainnet ?? {}),
    item: input.item,
    meta: input.meta,
    nbt: input.nbt ?? '',
    count: input.count,
    cpuId: input.cpuId,
    allowMissing: input.allowMissing === true,
    lite: input.lite ?? -1,
  };
}

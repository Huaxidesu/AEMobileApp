// 合成下单选项：轻量合成的三态开关。纯数据，界面与网络层共用，单测见 test/craftopts.test.ts。

/**
 * 轻量合成分三态：
 * - `auto` 跟随网络默认（读 AE2 维护的网络级开关，与游戏内合成面板一致）
 * - `on` 强制开启
 * - `off` 强制关闭
 */
export type LiteMode = 'auto' | 'on' | 'off';

/** 换算成协议字段 `lite`：-1 跟随网络默认 / 0 关闭 / 1 开启 */
export function liteToWire(mode: LiteMode): number {
  if (mode === 'on') return 1;
  if (mode === 'off') return 0;
  return -1;
}

/** 把存储里读到的任意值收敛回三态；不认识的值一律按「跟随网络默认」处理 */
export function sanitizeLiteMode(raw: unknown): LiteMode {
  if (raw === 'on' || raw === 1) return 'on';
  if (raw === 'off' || raw === 0) return 'off';
  return 'auto';
}
/**
 * 布尔开关的容错读取：存储里只有明确写了 `false` 才算关闭，
 * 其余（缺失、脏值、旧版本没这个字段）都用调用方给的默认值。
 */
export function sanitizeFlag(raw: unknown, fallback: boolean): boolean {
  if (raw === false) return false;
  if (raw === true) return true;
  return fallback;
}

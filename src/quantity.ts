// 数量输入：解析（含后缀）、运算与短标签。纯函数，界面与设置共用，单测见 test/quantity.test.ts。

/** 安全整数上限：超过它的数值在 JS 里已无法精确表示，解析与运算都截断到这里。 */
export const QUANTITY_MAX = Number.MAX_SAFE_INTEGER;

/**
 * 后缀倍率，不区分大小写。
 * k / m / g / t 是国际单位习惯，w（万）与 e（亿）是中文习惯写法。
 */
const SUFFIX: Record<string, number> = {
  k: 1e3,
  m: 1e6,
  g: 1e9,
  t: 1e12,
  w: 1e4,
  e: 1e8,
};

/** 整数或小数 + 至多一个字母后缀；小数部分允许 `1.5m` 这种写法 */
const PATTERN = /^(\d+(?:\.\d+)?)([a-z]?)$/i;

/**
 * 把输入框里的文本解析成实际下单数量。
 *
 * 空串、非法写法、0 与负数一律按 1 计（合成 0 件没有意义，界面另用 isValidQuantity 给提示）。
 * 结果向下取整，并截断到 {@link QUANTITY_MAX}。
 */
export function parseQuantity(text: string): number {
  const matched = PATTERN.exec(text.trim());
  if (!matched) return 1;
  const base = Number(matched[1]);
  const suffix = matched[2].toLowerCase();
  const scale = suffix ? SUFFIX[suffix] : 1;
  if (scale == null) return 1;
  const value = Math.floor(base * scale);
  if (!Number.isFinite(value) || value < 1) return 1;
  return Math.min(value, QUANTITY_MAX);
}

/** 输入是否可被理解。空串视为合法（等价于 1），用于决定是否显示红字提示。 */
export function isValidQuantity(text: string): boolean {
  const trimmed = text.trim();
  if (!trimmed) return true;
  const matched = PATTERN.exec(trimmed);
  if (!matched) return false;
  const suffix = matched[2].toLowerCase();
  return !suffix || SUFFIX[suffix] != null;
}

/**
 * 加法按钮的起点值：输入框空着、写着 0 或看不懂时都算 0。
 *
 * 与 {@link parseQuantity} 的差别只在「空串」与「非法」这两档：下单时留空按 1 件，
 * 但加法按钮从 0 起算——空输入点 +1k 应当得到 1000，而不是 1001。
 * 输入框里明确写着 1 时仍按 1 参与运算。
 */
export function parseAddBase(text: string): number {
  const matched = PATTERN.exec(text.trim());
  if (!matched) return 0;
  const base = Number(matched[1]);
  const suffix = matched[2].toLowerCase();
  const scale = suffix ? SUFFIX[suffix] : 1;
  if (scale == null) return 0;
  const value = Math.floor(base * scale);
  if (!Number.isFinite(value) || value < 1) return 0;
  return Math.min(value, QUANTITY_MAX);
}

export type QuantityOp = { kind: 'mul' | 'add'; value: number };

/**
 * 对当前输入做一次运算，返回写回输入框的文本。
 *
 * 乘法读解析后的实际值（空串按 1），加法读 {@link parseAddBase}（空串按 0），
 * 所以两排加法按钮在空输入时得到的就是按钮上的数值本身，连点逐次叠加；
 * 结果同样是整数且不小于 1。
 */
export function applyOp(text: string, op: QuantityOp): string {
  const next = op.kind === 'mul'
    ? parseQuantity(text) * op.value
    : parseAddBase(text) + op.value;
  if (!Number.isFinite(next)) return String(QUANTITY_MAX);
  const value = Math.floor(next);
  return String(Math.min(Math.max(value, 1), QUANTITY_MAX));
}

/**
 * 数量展示用的单位，从大到小排列。
 *
 * 必须与 {@link SUFFIX} 同一套十进制倍率：输入框里写 20k，回显就得是 20K，
 * 否则「输入 20k 显示 19.5K」这种不一致会让人以为下单数量被改了
 * （2026-12-08 真服实测发现，旧实现按 1024 进制展示）。
 */
const COUNT_UNITS: [number, string][] = [
  [1e18, 'E'],
  [1e15, 'P'],
  [1e12, 'T'],
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'K'],
];

/**
 * 把数量缩成「20K / 1.5M / 8.58G」这种短写法，保留三位有效数字并去掉多余的 0。
 *
 * 一万以下直接显示原数（961 就是 961，不写成 9.61K）。
 */
export function formatItemCount(itemCount: number): string {
  if (!Number.isFinite(itemCount)) return '0';
  const n = Math.round(itemCount);
  if (n < 10000) return String(n);
  for (const [size, suffix] of COUNT_UNITS) {
    if (n >= size) return Number((n / size).toPrecision(3)).toString() + suffix;
  }
  return String(n);
}

/** 短标签用的单位，从大到小排列 */
const UNITS: [number, string][] = [
  [1e12, 'T'],
  [1e9, 'G'],
  [1e6, 'M'],
  [1e3, 'k'],
];

/** 把按钮数值缩成「1k / 1M / 1G / 1T」这种短写法，避免按钮上排满一串零。 */
export function formatShort(n: number): string {
  for (const [size, suffix] of UNITS) {
    if (n >= size) {
      const scaled = n / size;
      const text = Number.isInteger(scaled) ? String(scaled) : String(Math.round(scaled * 10) / 10);
      return text + suffix;
    }
  }
  return String(n);
}
/** 快捷按钮一行的个数：三排各四个 */
export const OP_SET_SIZE = 4;

/**
 * 3.6.4 及更早版本的加法排默认值。
 *
 * 64 这个档位在实际下单里很少用得上（整合包下单通常是 10 或 100 的倍数），
 * 3.6.5 起改为 `1 / 10 / 100 / 1000`。
 */
export const LEGACY_ADD_SMALL = [1, 64, 100, 1000];

/**
 * 判断存下来的加法排是不是「原封不动的旧默认值」。
 *
 * 只有整排逐项等于旧默认值才算：玩家自己调过的任何一格都不该被覆盖。
 */
export function isLegacyAddSmall(input: unknown): boolean {
  if (!Array.isArray(input) || input.length !== LEGACY_ADD_SMALL.length) return false;
  return LEGACY_ADD_SMALL.every((v, i) => Number(input[i]) === v);
}

/**
 * 清洗设置里存下来的按钮数值：不合法的项用默认值补，多余的丢弃，缺的补齐。
 *
 * 0、负数、非数字都算不合法（乘 0 或加负数没有意义）；超过上限的截断到 {@link QUANTITY_MAX}。
 */
export function sanitizeOps(input: unknown, fallback: number[]): number[] {
  const list = Array.isArray(input) ? input : [];
  const out: number[] = [];
  for (let i = 0; i < OP_SET_SIZE; i++) {
    const value = Number(list[i]);
    if (Number.isFinite(value) && value >= 1) {
      out.push(Math.min(Math.floor(value), QUANTITY_MAX));
    } else {
      out.push(fallback[i] ?? 1);
    }
  }
  return out;
}

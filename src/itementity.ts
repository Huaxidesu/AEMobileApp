// 改名物品的识别：GTNH 整合包常用「改名的纸 / 改名物品」代表一整套机器，
// 一次下单就能拿到整套。这类物品的 item_name + meta 与原始物品完全相同，
// 只有 NBT 里的 display.Name 不同。
//
// 两个后果：
//   1. 若物品键不带改名值，所有改名物品会在 map 里互相覆盖，App 只剩最后一条；
//   2. 显示名要优先用改名值，否则一整套机器全显示成「纸」。
//
// 只认 display.Name 这一处，其它 NBT（附魔、蜜蜂、耐久）不参与建键 ——
// 否则几千把附魔剑会变成几千行，物品页直接卡死。

/** parsenbt-js 把类型前缀编进键名：复合标签 `comp>`、字符串 `str>` */
const ROOT_KEY = 'comp>';
const DISPLAY_KEY = 'comp>display';
const NAME_KEY = 'str>Name';

/** 流体滴在物品列表里的统一 name（AE2FC 的约定） */
export const FLUID_DROP_NAME = 'ae2fc:fluid_drop';
/** 源质（神秘时代）在物品列表里的统一 name */
export const ESSENTIA_NAME = 'thaumicenergistics:essentia';

/**
 * 从解析后的 NBT 对象里读改名值。
 *
 * 不是改名物品、或改名值是空串时返回 null。
 */
export function readRename(nbtobj: any): string | null {
  if (!nbtobj) return null;
  // 根复合标签的内容都挂在 `comp>` 下：{ 'comp>': { 'comp>display': { 'str>Name': ... } } }
  const root = nbtobj[ROOT_KEY] ?? nbtobj;
  const display = root?.[DISPLAY_KEY];
  if (!display) return null;
  const name = display[NAME_KEY];
  if (typeof name !== 'string') return null;
  const trimmed = name.trim();
  return trimmed ? trimmed : null;
}

/** 这份 NBT 是不是「改名物品」（有非空的 display.Name） */
export function isRenamed(nbtobj: any): boolean {
  return readRename(nbtobj) !== null;
}

/**
 * 造一份只含改名值的最小 NBT 对象，供建键与单测使用。
 *
 * 真实 NBT 里还有别的字段，但建键只需要改名值 —— 用它当键既能区分不同改名，
 * 又不会因为耐久、附魔次数变化而拆行。
 */
export function renameTag(name: string): any {
  return { 'comp>': { [DISPLAY_KEY]: { [NAME_KEY]: name } } };
}

/**
 * 物品键。
 *
 * - 流体滴与源质：必须带完整 NBT —— 所有流体共用 `ae2fc:fluid_drop:0`，
 *   只用 name|meta 做键会互相覆盖。
 * - 改名物品：键里带上改名值 —— 一整套机器都是「改名的纸」，
 *   不带就会互相覆盖，App 只剩最后一条。
 * - 其它物品：故意不带 NBT，否则几千把附魔剑会变成几千行。
 *
 * 规则必须与服务端 `StreamState.key` 一致。
 */
export function itemKeyOf(name: string, meta: number, nbt?: string | null): string {
  if (nbt && (name === FLUID_DROP_NAME || name === ESSENTIA_NAME)) {
    return `${name}|${meta}|${nbt}`;
  }
  const renamed = nbt ? renameOfBase64(nbt) : null;
  if (renamed) return `${name}|${meta}|#${renamed}`;
  return `${name}|${meta}`;
}

/**
 * 从 base64 的 NBT 里直接取改名值，取不到返回 null。
 *
 * 不依赖 parsenbt-js：1.7.10 的 NBT 是明文标签流，`display` 与 `Name` 都按
 * 「长度前缀 + UTF-8」写在一起，扫一遍就能取到。这样做的好处是建键时不产生
 * 对象分配 —— 物品列表每次刷新要对上万行建键。
 *
 * 找不到 `display` 或 `Name` 时返回 null，调用方按「未改名」处理。
 */
export function renameOfBase64(base64: string): string | null {
  try {
    return scanRename(base64ToBytes(base64));
  } catch {
    return null;
  }
}

/** NBT 里的 display 与 Name 都是短字符串：`[00 07] display`、`[00 04] Name` */
const DISPLAY_BYTES = [0x00, 0x07, 0x64, 0x69, 0x73, 0x70, 0x6c, 0x61, 0x79];
const NAME_BYTES = [0x00, 0x04, 0x4e, 0x61, 0x6d, 0x65];

/** 在字节流里找子串，返回下标；找不到返回 -1 */
function indexOfBytes(hay: Uint8Array, needle: number[], from: number): number {
  const last = hay.length - needle.length;
  outer: for (let i = Math.max(0, from); i <= last; i++) {
    for (let j = 0; j < needle.length; j++) {
      if (hay[i + j] !== needle[j]) continue outer;
    }
    return i;
  }
  return -1;
}

/** 从 NBT 字节里扫出 display.Name */
function scanRename(bytes: Uint8Array): string | null {
  const displayAt = indexOfBytes(bytes, DISPLAY_BYTES, 0);
  if (displayAt < 0) return null;
  // Name 必须出现在 display 之后，否则是别的复合标签里的同名字段
  const nameAt = indexOfBytes(bytes, NAME_BYTES, displayAt + DISPLAY_BYTES.length);
  if (nameAt < 0) return null;
  const lenAt = nameAt + NAME_BYTES.length;
  if (lenAt + 1 >= bytes.length) return null;
  const length = (bytes[lenAt] << 8) | bytes[lenAt + 1];
  if (length <= 0 || lenAt + 2 + length > bytes.length) return null;
  const raw = bytes.subarray(lenAt + 2, lenAt + 2 + length);
  let text = '';
  for (let i = 0; i < raw.length; i++) text += String.fromCharCode(raw[i]);
  // NBT 的字符串是修改版 UTF-8，先按 UTF-8 解，解不开就当没改名
  try {
    const decoded = decodeURIComponent(escape(text));
    return decoded.trim() ? decoded.trim() : null;
  } catch {
    return text.trim() ? text.trim() : null;
  }
}

/** base64 → 字节数组。RN 的 atob 不可靠，手工解。 */
function base64ToBytes(base64: string): Uint8Array {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  const clean = base64.replace(/[^A-Za-z0-9+/]/g, '');
  const out: number[] = [];
  for (let i = 0; i < clean.length; i += 4) {
    const c0 = chars.indexOf(clean[i]);
    const c1 = chars.indexOf(clean[i + 1]);
    const c2 = chars.indexOf(clean[i + 2]);
    const c3 = chars.indexOf(clean[i + 3]);
    if (c0 < 0 || c1 < 0) break;
    out.push((c0 << 2) | (c1 >> 4));
    if (c2 >= 0) out.push(((c1 & 15) << 4) | (c2 >> 2));
    if (c3 >= 0) out.push(((c2 & 3) << 6) | c3);
  }
  return new Uint8Array(out);
}

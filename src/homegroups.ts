// 物品页「分组视图」的分段规则：正在合成 → 计划合成 → 已存储 → 其它。
// 纯函数，界面只负责把结果铺开；单测见 test/homegroups.test.ts。
//
// 判定「正在合成」有两个口径，缺一不可：
// 1. 普通物品按「注册名 + meta」比对（与 AE2 的 `mergeJob.isSameType` 一致，不比 NBT）；
// 2. 流体与源质共用一个注册名（`ae2fc:fluid_drop` / `thaumicenergistics:essentia`），
//    只能按带 NBT 的 key 精确比对 —— 否则一口气把几百条流体全算成正在合成。

/** 分段标识。顺序即界面顺序：crafting → planned → stored → other */
export type HomeSection = 'crafting' | 'planned' | 'stored' | 'other';

export const SECTION_ORDER: HomeSection[] = ['crafting', 'planned', 'stored', 'other'];

export const SECTION_TITLES: Record<HomeSection, string> = {
  crafting: '正在合成',
  planned: '计划合成',
  stored: '已存储',
  other: '其它',
};

/** 参与分段的字段。`key` 要能唯一标识一条物品（流体/源质带 NBT） */
export interface SectionItem {
  key: string;
  name: string;
  /** 注册名与 meta 拼成的松 key，用来做普通物品的比对 */
  meta: number;
  count: number;
  craftable: boolean;
  /** 该条是否属于「共用注册名」的物品（key 里带 NBT，只能精确比对） */
  shared?: boolean;
}

/** CPU 列表里用到的字段（与服务端 cpus 帧一致） */
export interface RunningCpu {
  item: string | null;
  meta: number;
  nbt?: string | null;
  /** 剩余待合成数量，界面用来显示进度 */
  remainingCount: number;
  /** CPU 名字，界面显示「并入 #3」之类 */
  cpuName?: string;
}

/** 正在合成的两套 key：松 key 只给共用注册名以外的物品用 */
export interface RunningKeys {
  loose: Set<string>;
  exact: Set<string>;
}

export function looseKeyOf(item: string, meta: number): string {
  return `${item}|${meta}`;
}

export function exactKeyOf(item: string, meta: number, nbt: string): string {
  return `${item}|${meta}|${nbt}`;
}

export function runningKeysOf(cpus: RunningCpu[]): RunningKeys {
  const loose = new Set<string>();
  const exact = new Set<string>();
  for (const cpu of cpus) {
    if (cpu.item == null) continue;
    loose.add(looseKeyOf(cpu.item, cpu.meta));
    if (cpu.nbt) exact.add(exactKeyOf(cpu.item, cpu.meta, cpu.nbt));
  }
  return { loose, exact };
}

/** 这条物品是否正在某台 CPU 上合成 */
export function isRunning(item: SectionItem, running: RunningKeys): boolean {
  if (running.exact.has(item.key)) return true;
  if (item.shared) return false;
  return running.loose.has(looseKeyOf(item.name, item.meta));
}

/**
 * 单个物品属于哪一段。
 *
 * - 正在合成：CPU 列表里有一台在跑它，优先于存量判断；
 * - 计划合成：可合成且当前没有存量（需要从原料做起的那些）；
 * - 已存储：网络里有存量；
 * - 其它：不可合成又没有存量。
 */
export function sectionOf(item: SectionItem, running: RunningKeys): HomeSection {
  if (isRunning(item, running)) return 'crafting';
  if (item.count > 0) return 'stored';
  if (item.craftable) return 'planned';
  return 'other';
}

export interface SectionGroup<T> {
  section: HomeSection;
  title: string;
  items: T[];
}

export interface GroupOptions {
  /** 隐藏「已存储」段（物料太多时只看要做的和正在做的） */
  hideStored?: boolean;
  /** 只保留有内容的分段 */
  dropEmpty?: boolean;
}

/**
 * 把物品按分段归类并保持 SECTION_ORDER 的顺序。
 * 分段内部保持传入顺序（调用方已经排好序，这里不再排序）。
 */
export function groupHomeItems<T extends SectionItem>(
  items: T[],
  running: RunningKeys,
  options: GroupOptions = {},
): SectionGroup<T>[] {
  const buckets = new Map<HomeSection, T[]>();
  for (const section of SECTION_ORDER) buckets.set(section, []);
  for (const item of items) {
    const section = sectionOf(item, running);
    if (section === 'stored' && options.hideStored) continue;
    buckets.get(section)!.push(item);
  }
  const dropEmpty = options.dropEmpty !== false;
  const groups: SectionGroup<T>[] = [];
  for (const section of SECTION_ORDER) {
    const list = buckets.get(section)!;
    if (dropEmpty && list.length === 0) continue;
    groups.push({ section, title: SECTION_TITLES[section], items: list });
  }
  return groups;
}

/** 正在合成的物品到「剩余量 + CPU 名」的映射，供界面在段标题上标注 */
export function runningInfoOf(cpus: RunningCpu[]): Map<string, { remaining: number; cpuName: string }> {
  const info = new Map<string, { remaining: number; cpuName: string }>();
  for (const cpu of cpus) {
    if (cpu.item == null) continue;
    // 共用注册名的物品用精确 key，其余用松 key
    const keys = [looseKeyOf(cpu.item, cpu.meta)];
    if (cpu.nbt) keys.push(exactKeyOf(cpu.item, cpu.meta, cpu.nbt));
    for (const key of keys) {
      const prev = info.get(key);
      if (prev) info.set(key, { remaining: prev.remaining + cpu.remainingCount, cpuName: prev.cpuName });
      else info.set(key, { remaining: cpu.remainingCount, cpuName: cpu.cpuName ?? '' });
    }
  }
  return info;
}

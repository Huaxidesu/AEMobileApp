// 合成监控增量帧的纯逻辑：CPU 列表、任务明细、进度计算。
//
// 不依赖 React Native / 网络层，单测直接导入（test/cpulogic.test.ts）。
// 规则必须与 HorizonApp 的 FrameBuilder / StreamState 保持一致：
// - cpus 全量行：[idx, cpuName, storage, parallelism, item, meta, remaining, startCount, allowMode]；
//   allowMode 为旧服务端没有的可选末位（AE2 CraftingAllow 枚举名）；
//   n 映射按行下标给出 NBT（流体滴、源质、改名物品）。
// - cpus 增量行：[idx, remaining, item, meta, startCount, nbt, allowMode]（v2 服务端没有末位；旧服务端只有前 4 位）。
// - tasks 全量行：[name, meta, present, sent, remaining, crafting, missing] + n；
//   增量行在 v2 服务端为 [name, meta, sent, remaining, nbt]（nbt 可为 null），
//   x 为完整 key 字符串；旧服务端增量行不带 NBT，无法就地归并，只标记需要回填。

export type KeyFn = (name: string, meta: number, nbt?: string | null) => string;

export type CpuFrameKind = 'full' | 'delta' | 'heartbeat' | 'error';

export type CpuAllowMode = 'ALLOW_ALL' | 'ONLY_PLAYER' | 'ONLY_NONPLAYER';

export type CpuSortBy = 'name' | 'crafting' | 'automation' | 'storage' | 'coprocessors';
export const CPU_SORT_ORDER: readonly CpuSortBy[] = ['name', 'crafting', 'automation', 'storage', 'coprocessors'];
export type CpuSortDir = 'asc' | 'desc';

/** 与 AE2 GuiCraftingCPUTable 排序按钮的循环顺序、提示文字保持一致。 */
export const CPU_SORT_LABELS: Record<CpuSortBy, string> = {
  name: '名称',
  crafting: '合成进度',
  automation: '自动化',
  storage: '存储容量',
  coprocessors: '并行处理器',
};

/** AE2 服务端下发的 CPU 排序字段（旧服务端缺少 allowMode）。 */
export interface CpuSortable {
  idx: number;
  cpuName: string;
  storage: number;
  parallelism: number;
  item: string | null;
  remainingCount: number;
  startCount?: number | null;
  allowMode?: CpuAllowMode | null;
}

export interface CpuTaskLike {
  numberPresent: number;
  numberSent: number;
  numberRemainingToCraft: number;
}

const SORT_ALIASES: Record<string, CpuSortBy> = {
  name: 'name', NAME: 'name',
  crafting: 'crafting', CRAFTING: 'crafting',
  automation: 'automation', AUTOMATION: 'automation',
  storage: 'storage', STORAGE_MEMORY: 'storage', STORAGE: 'storage',
  coprocessors: 'coprocessors', COPROCESSORS: 'coprocessors',
};

export function sanitizeCpuSortBy(raw: unknown): CpuSortBy {
  return typeof raw === 'string' ? (SORT_ALIASES[raw] ?? 'name') : 'name';
}

export function sanitizeCpuSortDir(raw: unknown): CpuSortDir {
  return raw === 'desc' || raw === 'DESCENDING' ? 'desc' : 'asc';
}

/** 与游戏内排序类型按钮一致：按 NAME → CRAFTING → AUTOMATION → STORAGE_MEMORY → COPROCESSORS 循环。 */
export function nextCpuSortBy(current: CpuSortBy): CpuSortBy {
  const i = CPU_SORT_ORDER.indexOf(current);
  return CPU_SORT_ORDER[(i + 1) % CPU_SORT_ORDER.length];
}

export function toggleCpuSortDir(current: CpuSortDir): CpuSortDir {
  return current === 'asc' ? 'desc' : 'asc';
}

export function normalizeCpuAllowMode(raw: unknown): CpuAllowMode | null {
  return raw === 'ALLOW_ALL' || raw === 'ONLY_PLAYER' || raw === 'ONLY_NONPLAYER' ? raw : null;
}

function finiteNumber(raw: unknown): number {
  return typeof raw === 'number' && Number.isFinite(raw) ? raw : 0;
}

function compareCpuName(a: CpuSortable, b: CpuSortable): number {
  const an = typeof a.cpuName === 'string' ? a.cpuName : '';
  const bn = typeof b.cpuName === 'string' ? b.cpuName : '';
  // AE2 的 CPU_COMPARATOR 先比较名称是否为空（空名称排在命名 CPU 之后），再用 serial 作稳定决胜。
  if ((an.length === 0) !== (bn.length === 0)) return an.length === 0 ? 1 : -1;
  if (an < bn) return -1;
  if (an > bn) return 1;
  return finiteNumber(a.idx) - finiteNumber(b.idx);
}

function remainingProgressRatio(cpu: CpuSortable): number {
  const total = finiteNumber(cpu.startCount);
  if (!cpu.item || total <= 0) return 1;
  const remaining = cpu.remainingCount;
  if (typeof remaining !== 'number' || !Number.isFinite(remaining)) return 1;
  return remaining / total;
}

function automationSortOrder(mode: CpuAllowMode | null | undefined): number {
  // 与 AE2 automationSortOrder 一致；缺字段的旧服务端按 ALLOW_ALL 参与排序并给出界面提示。
  if (mode === 'ONLY_PLAYER') return 0;
  if (mode === 'ONLY_NONPLAYER') return 2;
  return 1;
}

function compareCpusAsc(a: CpuSortable, b: CpuSortable, by: CpuSortBy): number {
  switch (by) {
    case 'crafting': {
      const ab = a.item != null;
      const bb = b.item != null;
      if (ab !== bb) return ab ? -1 : 1;
      const ar = remainingProgressRatio(a);
      const br = remainingProgressRatio(b);
      if (ar !== br) return ar < br ? -1 : 1;
      return compareCpuName(a, b);
    }
    case 'automation': {
      const delta = automationSortOrder(a.allowMode) - automationSortOrder(b.allowMode);
      return delta !== 0 ? delta : compareCpuName(a, b);
    }
    case 'storage': {
      const sa = finiteNumber(a.storage);
      const sb = finiteNumber(b.storage);
      if (sa !== sb) return sa > sb ? -1 : 1;
      const pa = finiteNumber(a.parallelism);
      const pb = finiteNumber(b.parallelism);
      if (pa !== pb) return pa > pb ? -1 : 1;
      return compareCpuName(a, b);
    }
    case 'coprocessors': {
      const pa = finiteNumber(a.parallelism);
      const pb = finiteNumber(b.parallelism);
      if (pa !== pb) return pa > pb ? -1 : 1;
      const sa = finiteNumber(a.storage);
      const sb = finiteNumber(b.storage);
      if (sa !== sb) return sa > sb ? -1 : 1;
      return compareCpuName(a, b);
    }
    default:
      return compareCpuName(a, b);
  }
}

/**
 * 按 AE2 ContainerCPUTable 的五个比较器排序。
 * 默认方向（asc）对应 AE2 的 SortDir.ASCENDING，即存储容量、并行处理器、自动化优先与合成进度均按原比较器；
 * desc 为完整反转（与 comparator.reversed() 等价），不重新定义各字段的排序方向。
 */
export function sortCpus<T extends CpuSortable>(cpus: readonly T[], by: CpuSortBy, dir: CpuSortDir): T[] {
  const safeBy = sanitizeCpuSortBy(by);
  const safeDir = sanitizeCpuSortDir(dir);
  return [...cpus].sort((a, b) => {
    const c = compareCpusAsc(a, b, safeBy);
    return safeDir === 'desc' ? -c : c;
  });
}

/**
 * CPU 明细的置顶规则：正在合成（sent>0）在前，计划合成（remaining>0）次之，仅现存（两者皆无）在后；
 * 同组保持服务端给的相对顺序。开启隐藏已储存物品时，只移除仅现存条目，对应 AE2 CraftingCpuEntry
 * 的 isVisibleWhenHideStoredEnabled()（hasActiveAmount || hasPendingAmount）。
 */
export function arrangeCpuTasks<T extends CpuTaskLike>(tasks: readonly T[], hideStored: boolean): T[] {
  const rows = tasks.map((task, index) => {
    const rank = task.numberSent > 0 ? 0 : task.numberRemainingToCraft > 0 ? 1 : 2;
    return { task, index, rank };
  });
  return rows
    .filter((row) => !(hideStored && row.rank === 2))
    .sort((a, b) => a.rank - b.rank || a.index - b.index)
    .map((row) => row.task);
}

export interface CpuState {
  idx: number;
  cpuName: string;
  storage: number;
  parallelism: number;
  item: string | null;
  meta: number;
  remainingCount: number;
  nbt?: string | null;
  /** 本次任务开始时的总数量（旧服务端没有该字段） */
  startCount?: number | null;
  /** CPU 的自动化资源模式（旧服务端没有该字段） */
  allowMode?: CpuAllowMode | null;
}

export interface TaskState {
  name: string;
  meta: number;
  numberPresent: number;
  numberSent: number;
  numberRemainingToCraft: number;
  crafting: boolean;
  missing: number;
  nbt: string | null;
}

const NBT_KEYED = new Set(['ae2fc:fluid_drop', 'thaumicenergistics:essentia']);

/**
 * CPU 任务的完成比例（0–1）。
 *
 * 总量与剩余量都来自服务端（AE2 ICraftingCPU.getStartItemCount /
 * getRemainingItemCount），不再填固定的 0.5。任一缺失或空闲时返回 null，
 * 界面据此隐藏进度条，不显示假进度。
 */
export function cpuProgress(cpu: {
  item?: string | null;
  remainingCount?: number;
  startCount?: number | null;
}): number | null {
  if (!cpu || cpu.item == null) return null;
  const start = cpu.startCount;
  if (typeof start !== 'number' || !Number.isFinite(start) || start <= 0) return null;
  const rest = cpu.remainingCount;
  if (typeof rest !== 'number' || !Number.isFinite(rest)) return null;
  const done = (start - rest) / start;
  return Math.max(0, Math.min(1, done));
}

export class CpuAccumulator {
  private map = new Map<number, CpuState>();
  /** 需要向 cpusOnce 回填 NBT 的 CPU（只发生在旧服务端增量帧） */
  private hydration = new Set<number>();
  sid = '';
  seq = 0;

  reset(): void {
    this.map.clear();
    this.hydration.clear();
    this.sid = '';
    this.seq = 0;
  }

  apply(frame: any): CpuFrameKind {
    const t = frame?.t;
    if (t === 'f') {
      this.map.clear();
      this.hydration.clear();
      const nbt = frame.n ?? {};
      const rows = Array.isArray(frame.d) ? frame.d : [];
      rows.forEach((row: any[], i: number) => {
        if (!Array.isArray(row)) return;
        const [idx, cpuName, storage, parallelism, item, meta, remaining, startCount, allowMode] = row;
        if (typeof idx !== 'number') return;
        this.map.set(idx, {
          idx,
          cpuName,
          storage,
          parallelism,
          item: item ?? null,
          meta: typeof meta === 'number' ? meta : 0,
          remainingCount: typeof remaining === 'number' ? remaining : 0,
          nbt: nbt[String(i)] ?? null,
          startCount: typeof startCount === 'number' && Number.isFinite(startCount) ? startCount : null,
          allowMode: normalizeCpuAllowMode(allowMode),
        });
      });
      this.sid = frame.sid ?? '';
      this.seq = frame.seq ?? 0;
      return 'full';
    }
    if (t === 'd') {
      const rows = Array.isArray(frame.c) ? frame.c : [];
      for (const row of rows) this.applyDeltaRow(row);
      const removed = Array.isArray(frame.x) ? frame.x : [];
      for (const idx of removed) {
        if (typeof idx === 'number') {
          this.map.delete(idx);
          this.hydration.delete(idx);
        }
      }
      if (frame.sid) this.sid = frame.sid;
      this.seq = frame.seq ?? this.seq;
      return 'delta';
    }
    if (t === 'k') return 'heartbeat';
    return 'error';
  }

  private applyDeltaRow(row: any[]): void {
    if (!Array.isArray(row) || row.length < 4) return;
    const idx = row[0];
    if (typeof idx !== 'number') return;
    const remaining = typeof row[1] === 'number' ? row[1] : null;
    const nextItem: string | null = row[2] ?? null;
    const nextMeta = typeof row[3] === 'number' ? row[3] : 0;
    const prev = this.map.get(idx);
    const v2 = row.length >= 5;
    if (v2) {
      const startRaw = row[4];
      const start = typeof startRaw === 'number' && Number.isFinite(startRaw) ? startRaw : null;
      const nbtRaw = row.length >= 6 ? row[5] : null;
      const nbt = typeof nbtRaw === 'string' && nbtRaw.length > 0 ? nbtRaw : null;
      // 第 7 位为本轮新增的 allowMode；旧服务端没有则保留已有值。
      const allowMode = row.length >= 7 ? normalizeCpuAllowMode(row[6]) : (prev?.allowMode ?? null);
      if (prev) {
        this.map.set(idx, {
          ...prev,
          remainingCount: remaining ?? prev.remainingCount,
          item: nextItem,
          meta: nextMeta,
          // 增量帧是整行替换：换了物品就绝不能沿用上一条任务的 NBT
          startCount: nextItem == null ? null : start,
          nbt: nextItem == null ? null : nbt,
          allowMode,
        });
        if (nextItem == null) this.hydration.delete(idx);
      } else {
        this.map.set(idx, {
          idx,
          cpuName: `CPU #${idx}`,
          storage: 0,
          parallelism: 0,
          item: nextItem,
          meta: nextMeta,
          remainingCount: remaining ?? 0,
          startCount: nextItem == null ? null : start,
          nbt: nextItem == null ? null : nbt,
          allowMode,
        });
      }
      return;
    }
    // 旧服务端增量帧（3.7.9 及更早）：只有 [idx, remaining, item, meta]，没有 NBT 与总量。
    // 总量无从获取，进度条隐藏；换了任务就清空 NBT 并记下回填，避免继续显示上一条液滴。
    if (!prev) {
      this.map.set(idx, {
        idx,
        cpuName: `CPU #${idx}`,
        storage: 0,
        parallelism: 0,
        item: nextItem,
        meta: nextMeta,
        remainingCount: remaining ?? 0,
        startCount: null,
        nbt: null,
        allowMode: prev?.allowMode ?? null,
      });
      if (nextItem != null) this.hydration.add(idx);
      return;
    }
    const sameItem = prev.item === nextItem && prev.meta === nextMeta;
    if (sameItem) {
      this.map.set(idx, { ...prev, remainingCount: remaining ?? prev.remainingCount });
      if (nextItem == null) this.hydration.delete(idx);
      // 流体滴 / 源质同名同 meta 下可能有多种，旧帧不带 NBT，只能每次回填确认
      else if (NBT_KEYED.has(nextItem)) this.hydration.add(idx);
      return;
    }
    this.map.set(idx, {
      ...prev,
      remainingCount: remaining ?? prev.remainingCount,
      item: nextItem,
      meta: nextMeta,
      startCount: null,
      nbt: null,
    });
    if (nextItem != null) this.hydration.add(idx);
    else this.hydration.delete(idx);
  }

  /** 取走待回填的 CPU 下标（请求失败时用 markHydration 放回） */
  takeHydration(): number[] {
    const ids = Array.from(this.hydration).sort((a, b) => a - b);
    this.hydration.clear();
    return ids;
  }

  markHydration(ids: number[]): void {
    for (const id of ids) {
      const cur = this.map.get(id);
      if (cur && cur.item != null) this.hydration.add(id);
    }
  }

  hasHydration(): boolean {
    return this.hydration.size > 0;
  }

  /**
   * 用 cpusOnce 的完整快照回填。
   *
   * 只合并 item/meta 仍与当前一致的 CPU —— 快照可能是请求发出时的旧任务，
   * 若这期间 CPU 已换任务（增量帧已更新 item/meta），不能覆盖；剩余量始终以增量帧为准。
   * 返回是否改动了显示内容。
   */
  hydrate(list: any[]): boolean {
    let changed = false;
    if (!Array.isArray(list)) return false;
    for (const c of list) {
      if (!c || typeof c.idx !== 'number') continue;
      const cur = this.map.get(c.idx);
      if (!cur) continue;
      if (cur.item == null) {
        this.hydration.delete(c.idx);
        continue;
      }
      if ((c.item ?? null) !== cur.item || c.meta !== cur.meta) continue;
      const patch: Partial<CpuState> = {};
      const cNbt = typeof c.nbt === 'string' && c.nbt.length > 0 ? c.nbt : null;
      if ((cur.nbt ?? null) !== cNbt) patch.nbt = cNbt;
      if (cur.startCount == null && typeof c.startCount === 'number' && Number.isFinite(c.startCount)) {
        patch.startCount = c.startCount;
      }
      if ((!cur.cpuName || cur.cpuName.startsWith('CPU #')) && typeof c.cpuName === 'string' && c.cpuName) {
        patch.cpuName = c.cpuName;
      }
      if (!cur.storage && typeof c.storage === 'number' && c.storage) patch.storage = c.storage;
      if (!cur.parallelism && typeof c.parallelism === 'number' && c.parallelism) patch.parallelism = c.parallelism;
      if (cur.allowMode == null) {
        const mode = normalizeCpuAllowMode(c.allowMode);
        if (mode) patch.allowMode = mode;
      }
      if (Object.keys(patch).length > 0) {
        this.map.set(c.idx, { ...cur, ...patch });
        changed = true;
      }
      this.hydration.delete(c.idx);
    }
    for (const id of Array.from(this.hydration)) {
      const cur = this.map.get(id);
      if (!cur || cur.item == null) this.hydration.delete(id);
    }
    return changed;
  }

  list(): CpuState[] {
    return Array.from(this.map.values()).sort((a, b) => a.idx - b.idx);
  }

  seed(list: CpuState[]): void {
    this.map.clear();
    this.hydration.clear();
    list.forEach((c) => this.map.set(c.idx, c));
  }
}

export class TaskAccumulatorCore {
  private map = new Map<string, TaskState>();
  private refresh = false;
  sid = '';
  seq = 0;

  private readonly keyOf: KeyFn;

  constructor(keyOf: KeyFn) {
    this.keyOf = keyOf;
  }

  reset(): void {
    this.map.clear();
    this.refresh = false;
    this.sid = '';
    this.seq = 0;
  }

  /** 旧服务端增量帧无法就地归并，调用方取走标记后应请求一次 detailsOnce 整表替换 */
  takeRefreshNeeded(): boolean {
    const v = this.refresh;
    this.refresh = false;
    return v;
  }

  apply(frame: any): CpuFrameKind {
    const t = frame?.t;
    if (t === 'f') {
      this.map.clear();
      this.refresh = false;
      const nbt = frame.n ?? {};
      const rows = Array.isArray(frame.d) ? frame.d : [];
      rows.forEach((row: any[], i: number) => {
        if (!Array.isArray(row)) return;
        const [name, meta, present, sent, remaining, crafting, missing] = row;
        if (typeof name !== 'string') return;
        const rowNbt = nbt[String(i)] ?? null;
        // 键必须带 NBT：改名物品与流体滴都靠它区分，否则多行互相覆盖
        this.map.set(this.keyOf(name, meta, rowNbt), {
          name,
          meta,
          numberPresent: present,
          numberSent: sent,
          numberRemainingToCraft: remaining,
          crafting: !!crafting,
          missing,
          nbt: rowNbt,
        });
      });
      this.sid = frame.sid ?? '';
      this.seq = frame.seq ?? 0;
      return 'full';
    }
    if (t === 'd') {
      const rows: any[] = Array.isArray(frame.c) ? frame.c : [];
      const removed: any[] = Array.isArray(frame.x) ? frame.x : [];
      // v2：增量行带第 5 位 NBT（可为 null），移除项是完整 key 字符串
      const v2 = rows.every((r) => Array.isArray(r) && r.length >= 5) && removed.every((r) => typeof r === 'string');
      if (!v2) {
        // 旧服务端（3.7.9 及更早）丢掉 NBT 后，改名物品/流体滴无法定位到正确的行，
        // 就地套用会产生幽灵重复行；只标记由上层整表刷新。
        this.refresh = true;
        if (frame.sid) this.sid = frame.sid;
        this.seq = frame.seq ?? this.seq;
        return 'delta';
      }
      rows.forEach((row: any[]) => {
        const [name, meta, sent, remaining, rowNbt] = row;
        if (typeof name !== 'string') return;
        const nbt = rowNbt ?? null;
        const k = this.keyOf(name, meta, nbt);
        const prev = this.map.get(k);
        if (prev) {
          this.map.set(k, { ...prev, numberSent: sent, numberRemainingToCraft: remaining, nbt });
        } else {
          this.map.set(k, {
            name,
            meta,
            numberPresent: 0,
            numberSent: sent,
            numberRemainingToCraft: remaining,
            crafting: true,
            missing: 0,
            nbt,
          });
        }
      });
      removed.forEach((k) => {
        if (typeof k === 'string') this.map.delete(k);
      });
      if (frame.sid) this.sid = frame.sid;
      this.seq = frame.seq ?? this.seq;
      return 'delta';
    }
    if (t === 'k') return 'heartbeat';
    return 'error';
  }

  list(): TaskState[] {
    return Array.from(this.map.values());
  }

  seed(list: any[]): void {
    this.map.clear();
    this.refresh = false;
    if (!Array.isArray(list)) return;
    for (const t of list) {
      if (!t || typeof t.name !== 'string') continue;
      this.map.set(this.keyOf(t.name, t.meta, t.nbt), {
        name: t.name,
        meta: t.meta,
        numberPresent: t.numberPresent,
        numberSent: t.numberSent,
        numberRemainingToCraft: t.numberRemainingToCraft,
        crafting: !!t.crafting,
        missing: t.missing ?? 0,
        nbt: t.nbt ?? null,
      });
    }
  }
}

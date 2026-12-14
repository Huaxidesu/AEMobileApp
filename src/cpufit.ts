// 合成 CPU 的可用性判定与失败提示。
//
// 单独成模块是为了能直接单测：只做纯计算与字符串映射，不 import 原生模块。
//
// 判定口径（与 AE2 对齐）：
// - `storage` 是 CPU 的**剩余可用存储字节**（CraftingCPUCluster.getAvailableStorage）；
// - `bytesUsed` 是计划给出的**估算占用**（ICraftingJob.getByteTotal）。
//
// 两者口径并不完全一致：估算值按当前库存算，实际占用会随并行度与中间产物变化，
// 常见偏大。早期实现用 `storage >= bytesUsed` 一刀切，把大量其实能跑的 CPU
// 判成「装不下」，玩家只能手动一台台试。这里留出容差：差一成以内仍允许尝试，
// 真装不下时由服务端在 submitJob 阶段给出明确原因。

/** 估算值允许比剩余容量大多少（一成）。留余量是为了抵消估算偏大。 */
const FIT_SLACK = 1.1;

/**
 * 这台 CPU 的剩余容量能不能装下这次任务。
 *
 * @param storage CPU 的剩余可用存储字节
 * @param needBytes 计划的估算占用字节
 */
export function cpuFits(storage: number, needBytes: number): boolean {
  if (!Number.isFinite(storage) || !Number.isFinite(needBytes)) return false;
  if (needBytes <= 0) return true;
  return storage * FIT_SLACK >= needBytes;
}

export type CpuStatus = 'ok' | 'small' | 'busy' | 'merge';

/** 单台 CPU 相对于本次任务的状态 */
export function cpuStatusOf(
  cpu: { storage: number; item?: string | null; meta?: number },
  needBytes: number,
  target: { item: string; meta: number },
): CpuStatus {
  const fits = cpuFits(cpu.storage, needBytes);
  if (cpu.item != null) {
    // 与服务端同一判据：AE2 在 CPU 忙、最终产物同类型、剩余存储够时会把任务并进去
    // （CraftingCPUCluster.submitJob 内部的 mergeJob，isSameType 只比物品与 meta）
    const sameType = cpu.item === target.item && cpu.meta === target.meta;
    return sameType && fits ? 'merge' : 'busy';
  }
  if (!fits) return 'small';
  return 'ok';
}

/**
 * 自动分配：在空闲且装得下的 CPU 里挑**容量最小**的那台。
 *
 * 挑最小的而不是第一台，是为了把大 CPU 留给真正需要它的任务。
 * 没有合适的返回 null，由调用方提示玩家手动选择。
 */
export function pickCpu<T extends { storage: number; item?: string | null; meta: number }>(
  cpus: T[],
  needBytes: number,
  target: { item: string; meta: number },
): T | null {
  // 同类型任务且装得下的忙 CPU 也能接：AE2 会把它并进正在跑的任务里。
  // 这类优先于空闲 CPU —— 合并不会多占一台机器。
  const mergeable = cpus.filter((c) => cpuStatusOf(c, needBytes, target) === 'merge');
  if (mergeable.length > 0) return mergeable[0];
  const usable = cpus.filter((c) => cpuStatusOf(c, needBytes, target) === 'ok');
  if (usable.length === 0) return null;
  return usable.reduce((best, c) => (c.storage < best.storage ? c : best));
}

/**
 * 下单失败的原因翻成人话。
 *
 * 服务端在 submitJob 阶段可能回三类问题，App 直接显示英文原文玩家看不懂：
 * 容量不足、没有空闲 CPU、目标 CPU 正在忙。
 * 认不出的内容原样返回，避免把有用信息吞掉。
 */
export function cpuStatusText(raw?: string | null): string {
  if (!raw) return '下单失败，请稍后重试';
  const text = raw.trim();
  if (!text) return '下单失败，请稍后重试';
  const lower = text.toLowerCase();
  if (lower === 'cpu_too_small' || lower.includes('not enough storage') || lower.includes('too small')) {
    return '这台 CPU 的容量装不下本次任务，请换一台容量更大的，或减少下单数量';
  }
  if (lower === 'no_cpu' || lower.includes('no crafting cpu') || lower.includes('no cpu')) {
    return '网络里没有可用的合成 CPU';
  }
  if (lower === 'cpu_busy' || lower.includes('busy') || lower.includes('already crafting')) {
    return '这台 CPU 正在忙，请换一台空闲的';
  }
  if (lower === 'cpu_missing') {
    return '所选 CPU 已不存在，请重新打开下单页选择';
  }
  if (lower === 'server_world_unavailable') {
    return '服务器维度尚未就绪，请稍后重试';
  }
  // Java 异常原文（Cannot invoke / NullPointerException / ClassCastException）：
  // 玩家看不懂，也不该看到堆栈。统一给一句可操作的提示。
  if (lower.startsWith('cannot invoke') || lower.includes('nullpointerexception')
      || lower.includes('classcastexception') || lower.includes('exception')) {
    return '服务端处理这次下单时出错了，请重试；若一直失败，请联系服主查看服务端日志';
  }
  if (lower === 'missing_material' || lower.includes('missing') || lower.includes('not found')) {
    return '缺少合成所需的材料，可以勾选「允许缺失」后重试';
  }
  return text;
}

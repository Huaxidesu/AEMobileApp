// 合成追踪的判定逻辑：只看 CPU 列表的当前状态，决定一条订单是否算完成或失败。
// 纯函数，界面与网络回调共用，单测见 test/crafttracklogic.test.ts。

export type TrackState = 'running' | 'done' | 'failed';

/** 连续多少帧在 CPU 列表里找不到这台 CPU 才判失败（列表是 5 秒一帧） */
export const TRACK_MISS_LIMIT = 6;

/**
 * 提交后连续多少帧看到目标 CPU 没有任务才判完成。
 *
 * 取值 2 是为了吸收竞态：start 返回成功到第一帧 CPU 列表之间，
 * 极快的订单（例如 1000 根木棍）可能已经做完，第一帧就是空的；
 * 但若任务根本没进去，start 会直接返回失败，不会有追踪记录。
 */
export const TRACK_IDLE_LIMIT = 2;

export interface TrackProgress {
  state: TrackState;
  /** 订单目标：注册名与 meta，用来判断这台 CPU 是不是在做同一种东西 */
  item: string;
  meta: number;
  /** 是否已经亲眼看到这台 CPU 在跑我们的任务 */
  seenBusy: boolean;
  /** 连续找不到 CPU 的帧数 */
  misses: number;
  /** 连续看到目标 CPU 空闲的帧数（任务可能在第一帧之前就做完了） */
  idleFrames?: number;
}

/** CPU 列表里与我们相关的那几个字段 */
export interface CpuProbe {
  item: string | null;
  meta: number;
  remainingCount: number;
}

/**
 * 推进一条订单的判定。
 *
 * 判据来自 AE2 的 CPU 状态，不需要服务端额外配合：
 * - 看到 CPU 在做同一种物品并计数归零 → 完成；
 * - 跑过之后 CPU 转空闲、或换成了别的任务 → 完成（我们的任务已经不在这台 CPU 上）；
 * - 提交后一直没见过任务、CPU 连续多帧消失 → 失败。
 *
 * `seenBusy` 是关键：刚提交的一两帧里 CPU 可能还没接上任务，不能把「空转」误判成完成。
 */
export function advanceTrack(
  progress: TrackProgress,
  cpu: CpuProbe | null,
): { state: TrackState; seenBusy: boolean; misses: number; idleFrames: number } {
  const idleFrames = progress.idleFrames ?? 0;
  if (progress.state !== 'running') {
    return { state: progress.state, seenBusy: progress.seenBusy, misses: progress.misses, idleFrames };
  }
  if (cpu == null) {
    const misses = progress.misses + 1;
    return {
      state: misses >= TRACK_MISS_LIMIT ? 'failed' : 'running',
      seenBusy: progress.seenBusy,
      misses,
      idleFrames: 0,
    };
  }
  // 目标 CPU 没有任务：跑过就是完成；没跑过则连续 TRACK_IDLE_LIMIT 帧后也判完成，
  // 因为 start 已返回成功，任务要么做完了，要么被游戏内取消，两种情况都不应继续显示进行中
  if (cpu.item == null) {
    if (progress.seenBusy) {
      return { state: 'done', seenBusy: true, misses: 0, idleFrames: 0 };
    }
    const frames = idleFrames + 1;
    return {
      state: frames >= TRACK_IDLE_LIMIT ? 'done' : 'running',
      seenBusy: false,
      misses: 0,
      idleFrames: frames,
    };
  }
  const same = cpu.item === progress.item && cpu.meta === progress.meta;
  if (same) {
    const done = cpu.remainingCount <= 0;
    return { state: done ? 'done' : 'running', seenBusy: true, misses: 0, idleFrames: 0 };
  }
  // 换成了别的任务：跑过就是完成，没跑过就是被别的订单占了 CPU
  if (progress.seenBusy) {
    return { state: 'done', seenBusy: true, misses: 0, idleFrames: 0 };
  }
  const misses = progress.misses + 1;
  return {
    state: misses >= TRACK_MISS_LIMIT ? 'failed' : 'running',
    seenBusy: false,
    misses,
    idleFrames: 0,
  };
}
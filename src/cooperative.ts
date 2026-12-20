// 合作式分片调度：把同步 CPU 工作切成约 8 ms 的小片，预算用完就让出事件循环。
// React Native 的 JS 运行在单线程，这里只解决「不长时间占住线程」，不创建新线程。

export interface CooperativeOptions {
  /** 单个执行片的时间预算（毫秒） */
  budgetMs?: number;
  /** 高精度时钟（毫秒），测试可注入 */
  now?: () => number;
  /** 让出事件循环；默认 setTimeout(0)，让触摸、输入与渲染得以执行 */
  yieldToMain?: () => Promise<void>;
  /** 返回 false 表示任务已被取消，调度器立即停止 */
  shouldContinue?: () => boolean;
  /** 每片结束以及全部完成时调用，参数为已处理项数；调用后可安全地把中间结果交给界面 */
  onSlice?: (processed: number) => void;
}

const defaultYield = () => new Promise<void>((resolve) => setTimeout(resolve, 0));

/** 顺序处理列表，超过单片预算就让出；全部完成返回 true，中途取消返回 false。 */
export async function runCooperative<T>(
  items: readonly T[],
  worker: (item: T, index: number) => void | Promise<void>,
  options: CooperativeOptions = {},
): Promise<boolean> {
  const budget = Math.max(1, options.budgetMs ?? 8);
  const now = options.now ?? (() => Date.now());
  const yieldToMain = options.yieldToMain ?? defaultYield;
  const alive = options.shouldContinue ?? (() => true);
  let sliceStart = now();
  for (let i = 0; i < items.length; i++) {
    if (!alive()) return false;
    await worker(items[i], i);
    if (!alive()) return false;
    if (i === items.length - 1) {
      options.onSlice?.(i + 1);
    } else if (now() - sliceStart >= budget) {
      options.onSlice?.(i + 1);
      await yieldToMain();
      if (!alive()) return false;
      sliceStart = now();
    }
  }
  return true;
}

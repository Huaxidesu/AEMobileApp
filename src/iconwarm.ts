// 图标预热队列：按 ResolvedItem 实例去重，而非按逻辑键。
// 列表重新解析会得到新实例；旧实例的在途标记不能阻止新实例排队，否则新列表可能一直显示占位。
export class IconWarmQueue<T extends object> {
  private readonly inFlight = new WeakSet<T>();

  /** 返回本批新增的待预热实例；同一实例在释放前不会重复入队。 */
  take(candidates: readonly T[]): T[] {
    const pending: T[] = [];
    for (const item of candidates) {
      if (this.inFlight.has(item)) continue;
      this.inFlight.add(item);
      pending.push(item);
    }
    return pending;
  }

  /** 一批处理完成（成功或失败）后释放，失败时允许后续可见事件再次尝试。 */
  release(items: readonly T[]): void {
    for (const item of items) this.inFlight.delete(item);
  }
}

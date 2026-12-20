// 通用按条数与总权重限制的 LRU 缓存：用于 <Image source> 对象，避免达到上限时整表清空。
export class SourceLru<V> {
  private map = new Map<string, V>();
  private total = 0;
  private readonly maxEntries: number;
  private readonly maxWeight: number;

  constructor(maxEntries: number, maxWeight: number) {
    this.maxEntries = Math.max(1, maxEntries);
    this.maxWeight = Math.max(1, maxWeight);
  }

  get size(): number {
    return this.map.size;
  }

  /** 当前所有缓存项的总权重（默认按 key 长度计） */
  get chars(): number {
    return this.total;
  }

  private weightOf(key: string, value: V, weight?: number | ((key: string, value: V) => number)): number {
    if (typeof weight === 'function') return weight(key, value);
    if (typeof weight === 'number') return weight;
    return key.length;
  }

  /** 命中返回值并移到最近使用；未命中返回 undefined。 */
  get(key: string): V | undefined {
    const hit = this.map.get(key);
    if (hit === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, hit);
    return hit;
  }

  /** 取已有对象，否则创建并按 LRU 加入；单项超过总权重上限时只返回、不缓存。 */
  getOrCreate(
    key: string,
    create: (key: string) => V,
    weight?: number | ((key: string, value: V) => number),
  ): V {
    const hit = this.get(key);
    if (hit !== undefined) return hit;
    const value = create(key);
    const w = this.weightOf(key, value, weight);
    if (w > this.maxWeight) return value;
    this.map.set(key, value);
    this.total += w;
    while (this.total > this.maxWeight || this.map.size > this.maxEntries) {
      const first = this.map.keys().next();
      if (first.done) break;
      const victim = this.map.get(first.value)!;
      this.map.delete(first.value);
      this.total -= this.weightOf(first.value, victim, weight);
    }
    return value;
  }
}

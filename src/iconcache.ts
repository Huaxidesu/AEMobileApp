// 图标字节缓存与同步读取：已缓存的图标在 ResolvedItem 构造时直接恢复，避免列表重建先画占位。
// 这里不依赖 React Native / expo-sqlite，可直接用 Node 单元测试验证缓存命中、哨兵与着色规则。
export interface CachedIcon {
  icon: string | null;
  tint: string | null;
}

/**
 * 按字节计容的 LRU。
 *
 * Map 保持插入顺序：命中时删除再写入，相当于移到队尾（最近使用）。
 * 空串是「查过但没有图标」的哨兵，不等同于未缓存（undefined）。
 */
export class ByteLru {
  private map = new Map<string, string>();
  private bytes = 0;
  private readonly limit: number;

  constructor(limit: number) {
    this.limit = limit;
  }

  /** 命中返回值；没查过返回 undefined。 */
  get(key: string): string | undefined {
    const v = this.map.get(key);
    if (v === undefined) return undefined;
    this.map.delete(key);
    this.map.set(key, v);
    return v;
  }

  set(key: string, value: string): void {
    const old = this.map.get(key);
    if (old !== undefined) {
      this.bytes -= old.length * 2;
      this.map.delete(key);
    }
    this.map.set(key, value);
    this.bytes += value.length * 2;
    while (this.bytes > this.limit) {
      const first = this.map.keys().next();
      if (first.done) break;
      const victim = this.map.get(first.value);
      this.map.delete(first.value);
      if (victim) this.bytes -= victim.length * 2;
    }
  }

  clear(): void {
    this.map.clear();
    this.bytes = 0;
  }

  get size(): number {
    return this.map.size;
  }
}

/** 物品图标缓存直读：未命中返回 undefined；命中空串表示该物品没有图标。 */
export function cachedItemIcon(lru: ByteLru, name: string, meta: number): CachedIcon | undefined {
  const hit = lru.get(`${name}:${meta}`);
  if (hit === undefined) return undefined;
  return { icon: hit === '' ? null : hit, tint: null };
}

/** 流体图标缓存直读：命中后按灰度标记决定是否用服务端颜色现染。 */
export function cachedFluidIcon(lru: ByteLru, name: string, tintColor: string | null): CachedIcon | undefined {
  const hit = lru.get(name.toLowerCase());
  if (hit === undefined) return undefined;
  if (hit === '') return { icon: null, tint: null };
  return { icon: hit.slice(1), tint: hit[0] === '1' ? tintColor : null };
}

// 物品名称搜索：中文显示名、模组注册名、完整拼音与拼音首字母。
// 拼音索引按显示名缓存，过滤时每条物品只生成一次；查询会忽略大小写、空白和常见分隔符。
import { pinyin } from 'pinyin-pro';

const SEARCH_SEPARATORS = /[\s_\-:：·,，.。;；/\\|()\[\]{}（）【】<>《》"'“”‘’!！?？+~#@&*]+/g;

function compact(text: string): string {
  const normalized = typeof text.normalize === 'function' ? text.normalize('NFKC') : text;
  return normalized.toLowerCase().replace(SEARCH_SEPARATORS, '');
}

/** 归一化搜索词。纯空白或分隔符返回空串，调用方按空查询处理。 */
export function normalizeSearchQuery(raw: string): string {
  return compact(raw);
}

interface NameIndex {
  /** 归一化后的显示名，支持中文子串与英文数字混排查询 */
  text: string;
  /** 完整拼音连写，例如「强化铁锭」→ qianghuatieding */
  full: string;
  /** 每个汉字的拼音首字母与非中文片段，例如「AE2 合成存储器」→ ae2hcccq */
  initials: string;
}

const MAX_CACHE = 20000;
const nameIndexCache = new Map<string, NameIndex>();
const registrationCache = new Map<string, string>();

function cacheSet<T>(cache: Map<string, T>, key: string, value: T): void {
  if (cache.size >= MAX_CACHE) cache.delete(cache.keys().next().value as string);
  cache.set(key, value);
}

/** 拼音转换失败（例如异常代理字符）时退回显示名本身，搜索仍可用。 */
function buildNameIndex(displayName: string): NameIndex {
  const text = compact(displayName);
  try {
    const full = pinyin(displayName, { toneType: 'none', type: 'array', nonZh: 'consecutive' }).join('');
    const initials = pinyin(displayName, {
      pattern: 'first',
      toneType: 'none',
      type: 'array',
      nonZh: 'consecutive',
    }).join('');
    return { text, full: compact(full), initials: compact(initials) };
  } catch {
    return { text, full: text, initials: text };
  }
}

function nameIndex(displayName: string): NameIndex {
  let index = nameIndexCache.get(displayName);
  if (!index) {
    index = buildNameIndex(displayName);
    cacheSet(nameIndexCache, displayName, index);
  }
  return index;
}

/** 拼音索引是否已经建立；用于把 CPU 密集的拼音计算移出搜索回调。 */
export function hasNameIndex(displayName: string): boolean {
  return nameIndexCache.has(displayName);
}

/** 建立一个显示名的全拼/首字母索引；已存在返回 false。调用方负责分片与让出。 */
export function warmNameIndex(displayName: string): boolean {
  if (nameIndexCache.has(displayName)) return false;
  cacheSet(nameIndexCache, displayName, buildNameIndex(displayName));
  return true;
}

/** 收集尚未建立索引的显示名（保持首次出现顺序、去重、跳过空白名）。 */
export function collectUnindexedNames(displayNames: Iterable<string>): string[] {
  const seen = new Set<string>();
  const pending: string[] = [];
  for (const raw of displayNames) {
    if (!raw || !raw.trim() || nameIndexCache.has(raw) || seen.has(raw)) continue;
    seen.add(raw);
    pending.push(raw);
  }
  return pending;
}

/**
 * 仅使用已预热的拼音索引进行匹配：索引未就绪时返回 undefined，由调用方等待预热，
 * 不能把「还没算」误当成「不匹配」，也不能在搜索回调里现场构建整个索引。
 */
export function matchesPreparedItemSearch(
  displayName: string,
  registrationName: string,
  rawQuery: string,
): boolean | undefined {
  const query = normalizeSearchQuery(rawQuery);
  if (!query) return true;
  const index = nameIndexCache.get(displayName);
  if (!index) return undefined;
  if (index.text.includes(query) || index.full.includes(query) || index.initials.includes(query)) return true;
  let registration = registrationCache.get(registrationName);
  if (registration === undefined) {
    registration = compact(registrationName);
    cacheSet(registrationCache, registrationName, registration);
  }
  return registration.includes(query);
}

/**
 * 判断一条物品是否匹配搜索词。
 * @param displayName 中文显示名（缺翻译时传注册名）
 * @param registrationName 模组注册名，例如 minecraft:iron_ingot
 */
export function matchesItemSearch(displayName: string, registrationName: string, rawQuery: string): boolean {
  const query = normalizeSearchQuery(rawQuery);
  if (!query) return true;
  const index = nameIndex(displayName);
  if (index.text.includes(query) || index.full.includes(query) || index.initials.includes(query)) return true;
  let registration = registrationCache.get(registrationName);
  if (registration === undefined) {
    registration = compact(registrationName);
    cacheSet(registrationCache, registrationName, registration);
  }
  return registration.includes(query);
}

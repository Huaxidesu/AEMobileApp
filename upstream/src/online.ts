// 聊天页「在线玩家」面板的数据处理：清洗、去重、排序、关键词过滤。
// 纯函数，单测见 test/online.test.ts。

/** 服务端 players op 的两组人：游戏内在线（mc）与连着 App 的（app） */
export interface OnlineLists {
  mc: string[];
  app: string[];
}

const collator = (() => {
  try {
    return new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  } catch {
    return null;
  }
})();

function compareName(a: string, b: string): number {
  return collator ? collator.compare(a, b) : a.localeCompare(b);
}

/** 去空白、去空串、按不区分大小写去重（保留首次出现的写法）、按中文习惯排序 */
export function cleanNames(list: unknown): string[] {
  if (!Array.isArray(list)) return [];
  const seen = new Set<string>();
  const out: string[] = [];
  for (const raw of list) {
    if (typeof raw !== 'string') continue;
    const name = raw.trim();
    if (!name) continue;
    const key = name.toLowerCase();
    if (seen.has(key)) continue;
    seen.add(key);
    out.push(name);
  }
  return out.sort(compareName);
}

export function normalizeOnline(mc: unknown, app: unknown): OnlineLists {
  return { mc: cleanNames(mc), app: cleanNames(app) };
}

export function onlineTotal(lists: OnlineLists): number {
  return lists.mc.length + lists.app.length;
}

/** 面板里的搜索：按名字包含关键字过滤（不区分大小写） */
export function filterOnline(lists: OnlineLists, keyword: string): OnlineLists {
  const kw = keyword.trim().toLowerCase();
  if (!kw) return lists;
  return {
    mc: lists.mc.filter((n) => n.toLowerCase().includes(kw)),
    app: lists.app.filter((n) => n.toLowerCase().includes(kw)),
  };
}

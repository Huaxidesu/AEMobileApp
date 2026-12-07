// 构建期注入参数的解析：与 expo 无关的纯函数，便于单测。
//
// 定制包（深空矩阵版）在打包时注入 EXPO_PUBLIC_DEFAULT_SERVER_* 与
// EXPO_PUBLIC_ICON_MANIFEST_*，把「预置线路」与「图标源」编进包里。
// 解析逻辑放在这里而不是各自模块内，是因为 serverlist / iconpack 都依赖 expo，
// 在 Node 里加载不起来，逻辑留在原处就无法测试。

/** 一条预置线路（与 serverlist.ts 的 ServerEntry 同形，但不依赖它） */
export interface DefaultLine {
  host: string;
  port: string;
  name: string;
  tag?: string;
}

/** 逗号分隔串 → 去空白数组；缺省与空串都得到空数组 */
export function splitList(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw.split(',').map((s) => s.trim());
}

/**
 * 解析多条预置线路。
 *
 * 各数组按位置一一对应：主机决定条数，名称 / 端口 / 说明缺项时回退。
 * 主机为空串的位置直接丢弃，避免出现「有名字没地址」的空白行。
 */
export function parseDefaultLines(
  hosts: string[],
  names: string[],
  ports: string[],
  tags: string[],
  fallbackPort: string,
): DefaultLine[] {
  const out: DefaultLine[] = [];
  for (let i = 0; i < hosts.length; i++) {
    const host = hosts[i];
    if (!host) continue;
    const name = names[i] || host;
    const port = ports[i] || fallbackPort;
    const ownTag = tags[i];
    // 缺说明时按 IP 形态给一句：含冒号的是 IPv6 字面量
    const tag = ownTag || (host.includes(':') ? 'IPv6 线' : undefined);
    out.push({ host, port, name, ...(tag ? { tag } : {}) });
  }
  return out;
}

/**
 * 默认图标源 + 备用源，去重保序。
 *
 * 主源为空（公开版）时不返回任何地址——没有预置源，玩家自己填。
 * 备用源与主源相同的项被剔除，避免同一地址请求两次。
 */
export function parseManifestUrls(primary: string, fallbacks: string): string[] {
  if (!primary) return [];
  const seen = new Set<string>([primary]);
  const out = [primary];
  for (const u of splitList(fallbacks)) {
    if (!u || seen.has(u)) continue;
    seen.add(u);
    out.push(u);
  }
  return out;
}

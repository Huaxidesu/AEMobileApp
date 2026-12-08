// 聊天昵称：清洗规则与取值规则。
//
// 昵称按设计跟着账号走（换服换身份），但账号记录会被多处以整份覆盖的方式重写
// （改服务器设置、导入配置包、新建账号），只要有一条路径漏带 `chatName`，
// 玩家看到的就是「设了名字，重进又让我起名」。所以除账号里那份，另存一个
// 最近使用的昵称作为兜底：新账号没有名字时沿用它。

/** 服务端昵称上限（与服务端 `ChatHub.sanitize` 对齐） */
export const MAX_CHAT_NAME = 16;

/**
 * 清洗昵称：去掉格式码与控制符、去方括号、压缩空白，按码点截到 16。
 * 返回空串表示没有可用名字。
 */
export function cleanChatName(raw: unknown): string {
  const s = typeof raw === 'string' ? raw : '';
  const stripped = s
    .replace(/§./g, '')
    .replace(/[\u0000-\u001F\u007F-\u009F]/g, ' ')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '')
    .replace(/[[\]【】]/g, '');
  return Array.from(stripped).slice(0, MAX_CHAT_NAME).join('').replace(/\s+/g, ' ').trim();
}

/**
 * 决定当前用哪个昵称：账号自己那份优先，没有就沿用上次用过的。
 *
 * @param accountName 当前账号记录里的 chatName
 * @param lastName 最近一次用过的昵称（跨账号兜底）
 */
export function pickChatName(accountName: unknown, lastName: unknown): string {
  const own = cleanChatName(accountName);
  if (own) return own;
  return cleanChatName(lastName);
}

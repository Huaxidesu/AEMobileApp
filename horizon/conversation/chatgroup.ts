// 从 AEMobileApp 3.6.4 派生，修改 derive.cjs 后重新生成。
import type { ChatMessage } from '../../src/net/chat-merge';
type ChatLike = ChatMessage & { name: string; ts: number; srv?: string; teamColor?: string };
export type ChatRow =
  | { type: 'day'; key: string; ts: number; label: string }
  | {
      type: 'group';
      key: string;
      name: string;
      mine: boolean;
      /** 来源服务器显示名，本服为空（设置页预览这类手工构造的行可以不填） */
      srv?: string;
      /** 队伍名，没有队伍为空 */
      team?: string;
      /** 队伍颜色码（MC 的 `d` / `b` …），名字用它上色；空表示没有队伍 */
      teamColor?: string;
      /** 玩家所在世界显示名；空表示不知道 */
      world?: string;
      msgs: ChatLike[];
    };

/** 同一发送者间隔不超过 5 分钟才并组（已批准的规则） */
export const MERGE_MS = 5 * 60 * 1000;

function pad(n: number): string {
  return n < 10 ? `0${n}` : String(n);
}

/** 本地日期键：YYYY-MM-DD（不参与显示，只用来判断跨天） */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

/** 日期分隔的文案：今天 / 昨天 / 9月1日 / 2025年12月24日 */
export function dayLabel(ts: number, now: number): string {
  const key = dayKey(ts);
  if (key === dayKey(now)) return '今天';
  const y = new Date(now);
  y.setDate(y.getDate() - 1);
  if (key === dayKey(y.getTime())) return '昨天';
  const d = new Date(ts);
  const sameYear = d.getFullYear() === new Date(now).getFullYear();
  return sameYear
    ? `${d.getMonth() + 1}月${d.getDate()}日`
    : `${d.getFullYear()}年${d.getMonth() + 1}月${d.getDate()}日`;
}

type GroupRow = Extract<ChatRow, { type: 'group' }> & {
  ident: string;
  /** 组内最后一条的时间，用来判断 5 分钟窗口 */
  lastTs: number;
};

export function conversationRows(messages: ChatMessage[], uuid: string) {
  const msgs: ChatLike[] = [];
  for (const m of messages) {
    if (!m.ts) continue;
    msgs.push({ ...m, ts: m.ts < 1e12 ? m.ts * 1000 : m.ts, name: m.name || m.from, srv: m.server });
  }
  return buildRows(msgs, uuid);
}

function buildRows(msgs: ChatLike[], uuid: string): ChatRow[] {
  const now = Date.now();
  const out: ChatRow[] = [];
  let currentDay = '';
  let group: GroupRow | null = null;

  for (const m of msgs) {
    const key = dayKey(m.ts);
    if (key !== currentDay) {
      currentDay = key;
      out.push({ type: 'day', key: `day:${key}`, ts: m.ts, label: dayLabel(m.ts, now) });
      group = null;
    }

    const srv = m.srv ?? '';
    const world = m.world ?? '';
    const ident = JSON.stringify([m.from, srv, world, m.team, m.name, m.teamColor, m.teamSource]);
    if (group && group.ident === ident && m.ts - group.lastTs <= MERGE_MS) {
      group.msgs.push(m);
      group.lastTs = m.ts;
      continue;
    }

    group = {
      type: 'group',
      key: m.key,
      name: m.name,
      mine: m.from === uuid,
      srv,
      team: m.team ?? '',
      teamColor: m.teamColor ?? '',
      world,
      msgs: [m],
      ident,
      lastTs: m.ts,
    };
    out.push(group);
  }

  return out;
}

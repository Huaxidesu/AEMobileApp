import {
  fromEvent, fromHistory, isRelevant, mergeHistory, type ChatEventLike, type ChatMessage,
} from '../../src/net/chat-merge';

interface Connection {
  readonly isConnected: boolean;
  subscribeStream(op: string, params: { uuid: string }): {
    addEventListener(cb: (e: ChatEventLike) => void): void;
    close(): void;
  };
  req(op: string, params: object): Promise<{ ok: boolean; m?: string; b?: { messages?: ChatEventLike[] } }>;
}

type Message = ChatMessage & { teamColor?: string };
type Payload = ChatEventLike & { teamColor?: string };
const empty = {
  messages: [] as Message[], draft: '', unread: 0, loading: false, sending: false,
  error: '', request: 0,
};

function valid(e: Payload): boolean {
  return !!e && (!e.k || e.k === 'msg') && typeof e.from === 'string' && !!e.from.trim()
    && typeof e.text === 'string' && !!e.text && typeof e.ts === 'number' && Number.isFinite(e.ts) && e.ts > 0
    && [e.fromName, e.world, e.team, e.teamColor, e.srv, e.to].every(v => v == null || typeof v === 'string');
}

function relevant(e: Payload, uuid: string, peer: string, history: boolean): boolean {
  if (!peer) return e.to == null && (e.private == null || e.private === false) && isRelevant(e, 'public', '', uuid);
  // 私聊历史不带 private，实时缺收件人时不能确定所属身份。
  return !!e.to && (e.private === true || (history && e.private === undefined))
    && isRelevant({ ...e, private: true }, 'private', peer, uuid);
}

function message(e: Payload, history: boolean): Message {
  const id = [e.id, e.mid, history ? e.seq : undefined].find(v =>
    typeof v === 'number' ? Number.isSafeInteger(v) && v > 0 : typeof v === 'string' && !!v.trim() && v !== '0');
  const teamColor = e.teamColor;
  if (id != null) return { ...fromHistory({ ...e, id }), teamColor };
  // 1.6.7 的实时事件通常没有 mid，外层 seq 为 0。载荷键仅用于本地配对。
  const key = JSON.stringify([e.ts, e.from, e.to, e.text, e.srv || '']);
  return { ...fromEvent({ ...e, mid: key }, 0), teamColor };
}

function same(a: Message, b: Message) {
  if (a.key.startsWith('history-') && b.key.startsWith('history-')) return a.key === b.key;
  return a.ts === b.ts && a.from === b.from && a.to === b.to && a.server === b.server && a.text === b.text;
}

function combine(messages: Message[], next: Message, live: boolean) {
  const prior = messages.find(m => same(m, next));
  if (!prior) return { fresh: true, messages: mergeHistory([], [...messages, next]) };
  const [event, history] = live ? [next, prior] : [prior, next];
  const base = next.key.startsWith('history-') ? next : prior;
  const merged: Message = { ...base, name: event.name || history.name, team: event.team || history.team,
    teamColor: event.teamColor || history.teamColor, teamSource: event.teamSource || history.teamSource,
    world: event.world || history.world };
  return { fresh: false, messages: messages.map(m => m === prior ? merged : m) };
}

export type ChatMemory = Map<string, Map<string, Pick<typeof empty, 'draft' | 'unread'>>>;

/** 一个连接与一个绑定身份共用一条订阅。空字符串只表示公聊，未选择私聊对象时不建立会话。 */
export class ChatSession {
  private static nextKey = 0;
  readonly key = ++ChatSession.nextKey;
  private channels = new Map<string, typeof empty>();
  private listeners = new Set<() => void>();
  private visible = new Set<string>();
  private generation = 0;
  private active = false;

  constructor(private conn: Connection | null, readonly uuid: string, private memory?: ChatMemory) {
    memory?.get(uuid)?.forEach((saved, peer) => this.channels.set(peer, { ...empty, ...saved }));
  }

  start() {
    if (!this.conn || !this.uuid || this.active) return () => {};
    this.active = true;
    const generation = ++this.generation;
    const stream = this.conn.subscribeStream('chat', { uuid: this.uuid });
    stream.addEventListener(e => {
      if (generation !== this.generation || !valid(e) || e.k !== 'msg') return;
      const peer = e.private ? (e.from === this.uuid ? e.to : e.from) : '';
      if (peer == null || !relevant(e, this.uuid, peer, false)) return;
      const state = this.channel(peer);
      const { messages, fresh } = combine(state.messages, message(e, false), true);
      const unread = fresh && e.from !== this.uuid && !this.visible.has(peer) ? state.unread + 1 : state.unread;
      this.patch(peer, { messages, unread });
    });
    return () => {
      if (generation !== this.generation) return;
      this.active = false;
      ++this.generation;
      stream.close();
      this.visible.clear();
      if (this.memory) {
        const saved = new Map<string, Pick<typeof empty, 'draft' | 'unread'>>();
        this.channels.forEach(({ draft, unread }, peer) => {
          if (draft || unread) saved.set(peer, { draft, unread });
        });
        this.memory.set(this.uuid, saved);
      }
      this.channels.clear();
    };
  }

  subscribe = (notify: () => void) => {
    this.listeners.add(notify);
    return () => { this.listeners.delete(notify); };
  };

  private patch(peer: string, delta: Partial<typeof empty>) {
    if (!this.active) return;
    this.channels.set(peer, { ...this.channel(peer), ...delta });
    this.listeners.forEach(notify => notify());
  }

  channel(peer: string) { return this.channels.get(peer) ?? empty; }
  draft(peer: string, draft: string) { this.patch(peer, { draft }); }
  unread = () => Array.from(this.channels.values()).reduce((sum, c) => sum + c.unread, 0);
  unreadPeers() { return Array.from(this.channels.keys()).filter(p => p && this.channel(p).unread > 0); }

  view(peer: string) {
    this.visible.add(peer);
    if (this.channel(peer).unread) this.patch(peer, { unread: 0 });
    return () => { this.visible.delete(peer); };
  }

  clearPublic() {
    this.patch('', { messages: [], request: this.channel('').request + 1, loading: false, unread: 0 });
  }

  async reload(peer: string) {
    if (!this.active || !this.conn?.isConnected) return;
    const generation = this.generation;
    const request = this.channel(peer).request + 1;
    const current = () => this.generation === generation && this.channel(peer).request === request;
    this.patch(peer, { request, loading: true, error: '' });
    try {
      const scope = peer ? { scope: 'private', peer } : { scope: 'public' };
      const res = await this.conn.req('chat.history', { uuid: this.uuid, ...scope, limit: 50 });
      if (!current()) return;
      if (!res.ok || !Array.isArray(res.b?.messages)) throw new Error(res.m || '读取聊天历史失败');
      let messages = this.channel(peer).messages;
      for (const e of res.b.messages.slice().reverse()) {
        if (!valid(e) || !relevant(e, this.uuid, peer, true)) continue;
        messages = combine(messages, message(e, true), false).messages;
      }
      this.patch(peer, { messages, loading: false });
    } catch (cause) {
      if (current()) this.patch(peer, { loading: false, error: String((cause as Error).message || cause) });
    }
  }

  async send(peer: string) {
    const { draft, sending } = this.channel(peer);
    const text = draft.trim();
    if (!this.active || !this.conn?.isConnected || !text || sending) return false;
    if (!peer && (text.startsWith('/') || /^@allmusic(?:\s|$)/i.test(text))) {
      this.patch(peer, { error: '暂不支持游戏或点歌命令，私聊请打开联系人。' });
      return false;
    }
    const generation = this.generation;
    this.patch(peer, { sending: true, error: '' });
    try {
      const uuid = this.uuid;
      const res = await (peer ? this.conn.req('chat.private.send', { uuid, to: peer, text })
        : this.conn.req('chat.public.send', { uuid, text }));
      if (generation !== this.generation) return false;
      if (!res.ok) throw new Error(res.m || '发送失败');
      this.patch(peer, { sending: false, ...(this.channel(peer).draft === draft ? { draft: '' } : {}) });
      return true;
    } catch (cause) {
      if (generation === this.generation) this.patch(peer, { sending: false, error: String((cause as Error).message || cause) });
      return false;
    }
  }
}

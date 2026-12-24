import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { ChatSession, type ChatMemory } from './chat-session';
import { conversationRows } from './chatgroup';
import type { ChatEventLike } from '../../src/net/chat-merge';

test('分组按 UUID 判断自己，保留来源服以及秒级日期，不构造缺失序号', () => {
  const { chat, push } = setup();
  push({ ...msg, fromName: 'A', srv: 's' });
  push({ ...msg, fromName: 'A', srv: 's', text: '2' });
  push({ ...msg, fromName: 'A', srv: 's', from: 'me' });
  const rows = conversationRows(chat.channel('').messages, 'me');
  assert.equal(rows.length, 3);
  assert.equal(rows[0].type === 'day' && rows[0].ts, 1730000000000);
  assert.equal(rows[1].type === 'group' && rows[1].msgs.length, 2);
  assert.equal(rows[1].type === 'group' && rows[1].mine, false);
  assert.equal(rows[2].type === 'group' && rows[2].mine, true);
  assert.equal(rows[2].type === 'group' && rows[2].srv, 's');
  assert.equal(rows[2].type === 'group' && 'seq' in rows[2].msgs[0], false);
});

const msg = { k: 'msg', ts: 1730000000, text: 'hello', from: 'alice' };
const dm = { ...msg, private: true, to: 'me' };
test('切换身份保留各频道草稿和未读，退出后清空且仅有一个订阅', async () => {
  const memory = new Map();
  const { chat, close, conn, push, count } = setup(memory);
  chat.draft('', 'public A');
  chat.draft('alice', 'private A');
  push(dm);
  const pending = chat.send('alice');
  close();
  const other = new ChatSession(conn, 'other', memory);
  const stop = other.start();
  assert.equal(count(), 1);
  assert.equal(other.unread(), 0);
  assert.equal(other.channel('alice').draft, '');
  other.draft('', 'public B');
  stop();
  const back = new ChatSession(conn, 'me', memory);
  const logout = back.start();
  await pending;
  push({ ...dm, text: 'late' });
  assert.equal(count(), 1);
  assert.equal(back.channel('').draft, 'public A');
  assert.equal(back.channel('alice').draft, 'private A');
  assert.equal(back.channel('alice').sending, false);
  assert.equal(back.unread(), 1);
  logout();
  memory.clear();
  const next = new ChatSession(conn, 'me', memory);
  assert.equal(next.channel('alice').draft, '');
  assert.equal(next.unread(), 0);
  assert.equal(count(), 0);
});

function setup(memory?: ChatMemory) {
  let push: (e: ChatEventLike) => void = () => {};
  let count = 0;
  const calls: [string, unknown][] = [];
  let history: ChatEventLike[] = [];
  const conn = {
    isConnected: true,
    subscribeStream() {
      count++;
      return {
        addEventListener(cb: typeof push) { push = cb; },
        close() { count--; },
      };
    },
    async req(op: string, params: unknown) {
      calls.push([op, params]);
      return { ok: true, b: { messages: history } };
    },
  };
  const chat = new ChatSession(conn, 'me', memory);
  const close = chat.start();
  return { conn, chat, calls, close, push, count: () => count,
    history: (messages: ChatEventLike[]) => { history = messages; } };
}

test('先拦截错误收件人和缺字段私聊，阅读仅清除当前会话', () => {
  const { push, chat } = setup();
  push({ ...dm, to: 'other' });
  push({ ...dm, to: undefined });
  push({ ...dm, private: undefined });
  push({ ...msg, k: 'friend' });
  assert.equal(chat.unread(), 0);
  assert.deepEqual(chat.channel('').messages, []);
  push(dm);
  push(msg);
  push({ ...msg, from: 'me' });
  assert.equal(chat.unread(), 2);
  const blur = chat.view('');
  push({ ...msg, text: 'new' });
  assert.equal(chat.unread(), 1);
  assert.deepEqual(chat.unreadPeers(), ['alice']);
  blur();
  chat.view('alice');
  assert.equal(chat.unread(), 0);
});

test('重连重放、有效消息 ID 和历史配对，实时字段不丢失', async () => {
  const { push, chat, history, count } = setup();
  const live = { ...msg, team: 'T', teamSource: 'official', world: 'w', srv: 's' };
  push(live);
  history([{ ...msg, id: 13, srv: 's', fromName: 'A' }]);
  await chat.reload('');
  push(live);
  push({ ...live, mid: '13' });
  assert.equal(count(), 1);
  assert.equal(chat.unread(), 1);
  const [first] = chat.channel('').messages;
  assert.equal(first.teamSource, 'official');
  assert.equal(first.world, 'w');
  assert.equal(first.name, 'A');
  push({ ...live, mid: 14 });
  push({ ...live, mid: 14 });
  assert.equal(chat.channel('').messages.length, 2);
  assert.equal(chat.unread(), 2);
});

test('先到历史不能把后到实时重复计未读，零序号不合并同秒不同文本', async () => {
  const { history, chat, push } = setup();
  history([{ ...msg, id: 1 }, { ...dm, id: 2 }]);
  await chat.reload('');
  push({ ...msg, seq: 0 });
  push({ ...msg, seq: 0, text: 'second' });
  push({ ...msg, seq: 0, text: 'third' });
  assert.equal(chat.unread(), 2);
  assert.deepEqual(chat.channel('').messages.map(m => m.text), ['hello', 'second', 'third']);
});

test('私聊历史检查双方，旧回调与未完成请求在关闭后失效', async () => {
  const { chat, history, close, count, push } = setup();
  history([{ ...msg, id: 1, to: 'me' }, { ...msg, id: 2, to: 'other' }, { ...msg, id: 3 }]);
  await chat.reload('alice');
  assert.deepEqual(chat.channel('alice').messages.map(m => m.mid), [1]);
  const pending = chat.reload('alice');
  close();
  assert.equal(count(), 0);
  push(dm);
  await pending;
  assert.equal(chat.unread(), 0);
  assert.deepEqual(chat.channel('alice').messages, []);
});

test('命令不作为普通消息发往公屏，保留原始输入', async () => {
  const { chat, calls } = setup();
  for (const command of ['/msg A hi', '@allmusic help']) {
    chat.draft('', command);
    assert.equal(await chat.send(''), false);
    assert.equal(chat.channel('').draft, command);
  }
  assert.deepEqual(calls, []);
});

test('公私聊草稿和发送互不干扰，回包不覆盖新草稿', async () => {
  const { chat, conn, calls } = setup();
  chat.draft('', 'public');
  chat.draft('alice', ' private ');
  assert.equal(chat.channel('bob').draft, '');
  const sent = chat.send('alice');
  void chat.send('alice');
  chat.draft('alice', 'next');
  await sent;
  assert.equal(chat.channel('alice').draft, 'next');
  conn.isConnected = false;
  await chat.send('');
  assert.equal(chat.channel('').draft, 'public');
  conn.isConnected = true;
  await chat.send('');
  assert.equal(chat.channel('').draft, '');
  assert.deepEqual(calls, [
    ['chat.private.send', { uuid: 'me', to: 'alice', text: 'private' }],
    ['chat.public.send', { uuid: 'me', text: 'public' }],
  ]);
});

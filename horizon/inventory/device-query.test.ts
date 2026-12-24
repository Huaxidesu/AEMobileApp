import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { inventorySession, type Snapshot, type Response, selectionKey } from './inventory';

const tick = () => new Promise<void>((done) => setImmediate(done));
const devices = [{ deviceId: 'A' }, { deviceId: 'B' }];
const result = (count: number) => ({ ok: true, b: { items: [{ item: 'gt:ore', count }] } });

function setup() {
  const calls: [string, object][] = [];
  const replies: ((res: Response) => void)[] = [];
  const states: Snapshot[] = [];
  const alarms = new Map<number, () => void>();
  const session = inventorySession('uuid', (op, payload) => {
    calls.push([op, payload]);
    return new Promise((resolve) => replies.push(resolve));
  }, (state) => states.push(state), (fn, delay) => {
    alarms.set(delay, fn);
    return () => alarms.delete(delay);
  });
  function fire(ms: number) {
    const fn = alarms.get(ms);
    assert.ok(fn);
    alarms.delete(ms);
    fn();
  }
  const state = () => states[states.length - 1];
  async function list(saved: string | null = null, available = devices) {
    session.load(Promise.resolve(saved));
    replies[replies.length - 1]({ ok: true, b: { devices: available } });
    await tick();
  }
  return { calls, replies, session, alarms, fire, states, state, list };
}

test('A → B → A：只提交第二次 A，丢弃晚到的成功和错误', async () => {
  const { calls, replies, state, session, list } = setup();
  await list('A');
  session.select('B');
  session.select('A');
  assert.deepEqual(calls, [
    ['me.list', { uuid: 'uuid' }],
    ['me.query', { uuid: 'uuid', deviceId: 'A' }],
    ['me.query', { uuid: 'uuid', deviceId: 'B' }],
    ['me.query', { uuid: 'uuid', deviceId: 'A' }],
  ]);
  replies[3](result(3));
  replies[2]({ ok: false, m: 'FORBIDDEN' });
  replies[1](result(1));
  await tick();
  assert.equal(state().rows[0].count, 3);
  assert.equal(state().error, undefined);
});

test('选择按账号与身份区分，设备失效后不自动选择多台中的第一台', async () => {
  assert.notEqual(selectionKey('a', 'u'), selectionKey('b', 'u'));
  assert.notEqual(selectionKey('a', 'u'), selectionKey('a', 'v'));
  const { calls, state, list } = setup();
  await list('X');
  assert.equal(calls.length, 1);
  assert.equal(state().devices.length, 2);
  await list('X', [devices[1]]);
  assert.equal(state().deviceId, 'B');
  await list('B', []);
  assert.equal(state().rows.length, 0);
  assert.equal(state().devices.length, 0);
  assert.equal(calls.length, 4);
});

test('轮询仅携带 queryId，等待响应时不并发，过期后拒绝旧结果', async () => {
  const { replies, calls, state, list, alarms, fire } = setup();
  await list('B');
  replies[1]({ ok: true, b: { pending: true, queryId: 'q' } });
  await tick();
  fire(1000);
  assert.deepEqual(calls[2], ['me.query', { queryId: 'q' }]);
  assert.ok(!alarms.has(1000));
  fire(30000);
  replies[2](result(2));
  await tick();
  assert.match(state().error!, /过期/);
  assert.equal(state().rows.length, 0);
  assert.equal(alarms.size, 0);
});

test('失焦停止轮询，新会话不接收旧设备列表', async () => {
  const { session, replies, states, calls, list, alarms } = setup();
  session.load(Promise.resolve('A'));
  await list('B');
  replies[2]({ ok: true, b: { pending: true, queryId: 'q' } });
  await tick();
  assert.ok(alarms.has(1000));
  session.stop();
  const n = states.length;
  replies[0]({ ok: true, b: { devices } });
  await tick();
  assert.equal(alarms.size, 0);
  assert.equal(states.length, n);
  assert.equal(calls.length, 3);
});

test('保留无标识行及真实元数据，重复注册名的行键不同', async () => {
  const { list, replies, state } = setup();
  await list('A');
  replies[1]({ ok: true, b: { items: [
    { displayName: '铁板', count: 10000000 },
    { item: 'ae2fc:fluid_drop', meta: 4, count: 12, craftable: true },
    { item: 'ae2fc:fluid_drop', meta: 4, count: 30 },
    { item: 'thaumicenergistics:essentia', count: 0 },
  ] } });
  await tick();
  const rows = state().rows;
  assert.equal(rows[0].res.dname, '铁板');
  assert.equal(rows[0].count, 10000000);
  assert.equal(rows[0].res.craftable, undefined);
  assert.equal(rows[1].meta, 4);
  assert.ok(rows[1].res.isFluid && rows[1].craftable);
  assert.notEqual(rows[1].key, rows[2].key);
  assert.ok(rows[3].res.isEssentia);
});

test('连续 pending 复用句柄，空库存成功后不再轮询', async () => {
  const { list, replies, state, fire, calls, alarms } = setup();
  await list('A');
  replies[1]({ ok: true, b: { pending: true, queryId: 'first' } });
  await tick();
  fire(1000);
  replies[2]({ ok: true, b: { pending: true } });
  await tick();
  fire(1000);
  assert.deepEqual(calls[3], ['me.query', { queryId: 'first' }]);
  replies[3]({ ok: true, b: { items: [] } });
  await tick();
  assert.equal(alarms.size, 0);
  assert.equal(state().error, undefined);
  assert.equal(state().loading, false);
  assert.equal(state().rows.length, 0);
});

test('重新加载立即清空库存，撤权后不能用旧列表重选', async () => {
  const { list, replies, state, session, calls } = setup();
  await list('A');
  replies[1](result(4));
  await tick();
  assert.equal(state().rows.length, 1);
  session.select('B');
  assert.equal(state().rows.length, 0);
  replies[2]({ ok: false, m: 'FORBIDDEN' });
  await tick();
  session.select('B');
  assert.equal(calls.length, 3);
});

test('拒绝、离线和过期不是空库存', async () => {
  for (const [m, pattern] of [['FORBIDDEN', /权限/], ['NODE_OFFLINE', /离线/], ['BAD_PARAMS:queryId', /过期/]] as const) {
    const { list, replies, state } = setup();
    await list('A');
    replies[1]({ ok: false, m });
    await tick();
    assert.match(state().error!, pattern);
    assert.equal(state().loading, false);
  }
});

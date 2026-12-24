import { strict as assert } from 'node:assert';
import { test } from 'node:test';
import { applyNetwork, chartSeries, pollMetrics, updateMonitor, type NetworkNode } from './metrics';

const at = 1700000000;
function report(nodeId: number, offset: number, mspt: number) {
  return {
    nodeId, name: '同名',
    frame: { at: at + offset, mspt, tps: 18.56, max: 80, players: 0,
      dims: [{ id: -1, name: '', mspt: mspt / 2, players: 0 }] },
  };
}
const series = (node: NetworkNode, dim: number | null = null) =>
  chartSeries(node, dim, 'mspt', '5m', (at + 60) * 1000);

test('多节点按真实 ID 分离，同名、重排、相同维度均不串线', () => {
  const first = applyNetwork([], [report(7, 0, 12), report(41, 0, 26)]);
  const [b, a] = applyNetwork(first, [report(41, 5, 28), report(7, 5, 14)]);
  assert.deepEqual(series(b).map(p => p?.v), [26, 28]);
  assert.deepEqual(series(a, -1), [
    { t: 1700000000000, v: 6 }, { t: 1700000005000, v: 7 },
  ]);
  assert.equal(a.frame?.dims[0].d, 'DIM-1');
  assert.equal(a.frame?.players, 0);
  assert.deepEqual(applyNetwork(first, []), []);
});

test('默认选择在列表重排后保持不变，节点移除后才切换', () => {
  const a = report(41, 0, 13);
  const b = report(7, 0, 9);
  let state = updateMonitor({ nodes: [] }, { nodes: [a, b] });
  assert.equal(state.selection, 41);
  state = updateMonitor(state, { nodes: [b, a] });
  assert.equal(state.selection, 41);
  state = updateMonitor(state, { nodes: [b] });
  assert.equal(state.selection, 7);
  assert.equal(updateMonitor(state, { nodes: [] }).selection, undefined);
});

test('请求错误保留缓存，权限拒绝后清除缓存和节点选择', () => {
  const live = updateMonitor({ nodes: [] }, { nodes: [report(7, 0, 15)] });
  const cached = updateMonitor(live, { error: '超时' });
  assert.equal(cached.nodes[0].frame?.mspt, 15);
  assert.equal(cached.error, '超时');
  const denied = updateMonitor(cached, { error: 'FORBIDDEN' });
  assert.deepEqual(denied.nodes, []);
  assert.equal(denied.selection, undefined);
  assert.equal(denied.error, 'FORBIDDEN');
});

test('秒转毫秒，TPS 使用实测值，峰值按单 tick 毫秒折算', () => {
  const first = applyNetwork([], [report(7, 0, 15)]);
  assert.deepEqual(series(first[0]), []);
  const [a] = applyNetwork(first, [report(7, 5, 16)]);
  assert.deepEqual(chartSeries(a, null, 'tps', '15m', 1700000005000)[1],
    { t: 1700000005000, v: 18.56, max: 12.5 });
  assert.deepEqual(series(a)[0], { t: 1700000000000, v: 15, max: 80 });
  assert.deepEqual(chartSeries(a, null, 'mspt', '5m', 1700000310000), []);
});

test('同一帧超过 30 秒仍未更新则转为离线缓存，只有新帧能恢复', () => {
  const start = at * 1000;
  const nodes = [report(7, 0, 12)];
  let state = updateMonitor({ nodes: [] }, { nodes }, start);
  state = updateMonitor(state, { nodes }, start + 30000);
  assert.equal(state.nodes[0].offline, false);
  state = updateMonitor(state, { nodes }, start + 31000);
  assert.equal(state.nodes[0].offline, true);
  assert.equal(state.nodes[0].frame?.mspt, 12);
  assert.equal(state.nodes[0].samples.length, 1);
  state = updateMonitor(state, { nodes: [report(7, -5, 77)] }, start + 35000);
  assert.equal(state.nodes[0].offline, true);
  state = updateMonitor(state, { nodes: [report(7, 40, 11)] }, start + 40000);
  assert.equal(state.nodes[0].offline, false);
  assert.equal(state.nodes[0].frame?.mspt, 11);
});

test('旧帧与重复帧不能改写最新值，离线保留上次读数并断线', () => {
  let net = applyNetwork([], [report(3, 0, 12)]);
  for (const t of [5, 0, 5]) net = applyNetwork(net, [report(3, t, t === 5 ? 14 : 99)]);
  net = applyNetwork(net, [report(3, 5, 72)]);
  assert.equal(net[0].frame?.mspt, 14);
  net = applyNetwork(net, [{ nodeId: 3, offline: true }, { nodeId: 8, offline: true }]);
  assert.equal(net[0].offline, true);
  assert.equal(net[0].frame?.t, 1700000005000);
  assert.deepEqual(series(net[1]), []);
  net = applyNetwork(net, [report(3, 10, 8), { nodeId: 8, offline: true }]);
  assert.deepEqual(series(net[0]).map(p => p?.v), [12, 14, undefined, 8]);
});

test('缺失指标、离线汇总和无效时间不补零，无效节点不参与选择', () => {
  const net = applyNetwork([], [null, {}, { nodeId: 6, offline: true, history: { samples: 180 } },
    { nodeId: 7, frame: { at, tps: 0, mspt: NaN, players: -1, dims: [null] } },
    { nodeId: 8, frame: { mspt: 23 } }]);
  assert.equal(net.length, 3);
  assert.equal(net[1].frame?.mspt, undefined);
  assert.equal(net[1].frame?.players, undefined);
  assert.equal(net[1].frame?.tps, 0);
  assert.equal(net[2].frame?.t, undefined);
  for (const n of net) assert.deepEqual(series(n), []);
});

test('超过 15 秒断档，缺失维度不连线，历史限制 180 帧', () => {
  let net: NetworkNode[] = [];
  for (const t of [0, 5, 25, 30, 35]) {
    const n = report(7, t, t + 1);
    if (t === 25) n.frame.dims = [];
    net = applyNetwork(net, [n]);
  }
  assert.deepEqual(series(net[0]).map(p => p?.v), [1, 6, undefined, 26, 31, 36]);
  assert.deepEqual(series(net[0], -1).map(p => p?.v), [0.5, 3, undefined, 15.5, 18]);
  for (let i = 40; i < 1000; i += 5) net = applyNetwork(net, [report(7, i, 10)]);
  assert.equal(chartSeries(net[0], null, 'mspt', '15m', 1700000995000).length, 180);
});

test('失焦或切换身份后，旧查询的成功与失败均不能提交', async () => {
  const writes: unknown[] = [];
  for (const ok of [true, false]) {
    let current = true;
    const pending = pollMetrics(async () => ({ ok, b: { nodes: [report(7, 0, 9)] }, m: 'FORBIDDEN' }),
      () => current, result => writes.push(result));
    current = false;
    await pending;
  }
  assert.deepEqual(writes, []);
});

test('读取空网络、权限拒绝、请求异常分别处理', async () => {
  const writes: unknown[] = [];
  for (const request of [async () => ({ ok: true, b: { nodes: [] } }),
    async () => ({ ok: false, m: 'FORBIDDEN' }), async () => { throw new Error('超时'); }]) {
    await pollMetrics(request, () => true, result => writes.push(result));
  }
  assert.deepEqual(writes, [{ nodes: [] }, { error: 'FORBIDDEN' }, { error: '超时' }]);
});

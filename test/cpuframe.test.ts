import { test } from 'node:test';
import assert from 'node:assert/strict';
import { CpuAccumulator } from '../src/cpulogic.ts';

test('CPU 全量帧第 9 位读取自动化模式，旧帧缺省为 null', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'f', seq: 1, d: [
    [0, '玩家专用', 1024, 2, null, 0, 0, 0, 'ONLY_PLAYER'],
    [1, '旧服务端', 1024, 2, null, 0, 0, 0],
  ] });
  const list = acc.list();
  assert.equal(list[0].allowMode, 'ONLY_PLAYER');
  assert.equal(list[1].allowMode, null);
});

test('CPU 增量帧第 7 位更新自动化模式且不覆盖同帧的名称与容量', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'f', seq: 1, d: [[0, '主 CPU', 2048, 4, null, 0, 0, 0, 'ALLOW_ALL']] });
  acc.apply({ t: 'd', seq: 2, c: [[0, 0, null, 0, 0, null, 'ONLY_NONPLAYER']] });
  const c = acc.list()[0];
  assert.equal(c.allowMode, 'ONLY_NONPLAYER');
  assert.equal(c.cpuName, '主 CPU');
  assert.equal(c.storage, 2048);
  assert.equal(c.parallelism, 4);
});

test('旧格式增量帧不清空已有的自动化模式', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'f', seq: 1, d: [[0, '主 CPU', 2048, 4, null, 0, 0, 0, 'ONLY_PLAYER']] });
  acc.apply({ t: 'd', seq: 2, c: [[0, 1, null, 0, 0, null]] });
  assert.equal(acc.list()[0].allowMode, 'ONLY_PLAYER');
});

test('cpusOnce 回填旧增量帧时补齐自动化模式', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'd', seq: 1, c: [[0, 12, 'minecraft:stone', 0, 100, null]] });
  acc.hydrate([{ idx: 0, cpuName: '主 CPU', storage: 2048, parallelism: 4, item: 'minecraft:stone', meta: 0,
    remainingCount: 12, startCount: 100, allowMode: 'ONLY_NONPLAYER' }]);
  const c = acc.list()[0];
  assert.equal(c.allowMode, 'ONLY_NONPLAYER');
  assert.equal(c.storage, 2048);
  assert.equal(c.parallelism, 4);
});

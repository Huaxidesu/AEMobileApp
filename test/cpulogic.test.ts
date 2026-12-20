// 合成监控帧与进度：CPU 进度必须来自服务端的 startCount/remainingCount；
// 流体滴/源质/改名物品在增量帧里必须带 NBT，旧服务端的增量帧只触发一次回填刷新。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpuProgress, CpuAccumulator, TaskAccumulatorCore } from '../src/cpulogic.ts';
import { itemKeyOf } from '../src/itementity.ts';

/** 造一份带 display.Name 的 1.7.10 NBT（base64），改名物品的键靠它区分 */
function nbtBase64(text: string): string {
  const nameBytes = Array.from(new TextEncoder().encode(text));
  const bytes = [
    0x0a, 0x00, 0x00,
    0x0a, 0x00, 0x07, 0x64, 0x69, 0x73, 0x70, 0x6c, 0x61, 0x79,
    0x08, 0x00, 0x04, 0x4e, 0x61, 0x6d, 0x65,
    0x00, nameBytes.length, ...nameBytes,
    0x00,
    0x00,
  ];
  return Buffer.from(bytes).toString('base64');
}
const RENAMED_A = nbtBase64('机器A');
const RENAMED_B = nbtBase64('机器B');

test('CPU 进度按总量与剩余量计算，未知时返回 null', () => {
  assert.equal(cpuProgress({ item: 'minecraft:iron_ingot', remainingCount: 250, startCount: 1000 }), 0.75);
  assert.equal(cpuProgress({ item: null, remainingCount: 0, startCount: 1000 }), null);
  assert.equal(cpuProgress({ item: 'minecraft:iron_ingot', remainingCount: 5, startCount: null }), null);
  assert.equal(cpuProgress({ item: 'minecraft:iron_ingot', remainingCount: 5, startCount: undefined }), null);
  assert.equal(cpuProgress({ item: 'minecraft:iron_ingot', remainingCount: 5, startCount: 0 }), null);
  assert.equal(cpuProgress({ item: 'minecraft:iron_ingot', remainingCount: 1200, startCount: 1000 }), 0);
  assert.equal(cpuProgress({ item: 'minecraft:iron_ingot', remainingCount: -5, startCount: 1000 }), 1);
});

test('全量帧解析 startCount 与 NBT，进度随后可算', () => {
  const acc = new CpuAccumulator();
  acc.apply({
    t: 'f', sid: 's1', seq: 1,
    d: [[0, 'CPU A', 2048, 4, 'ae2fc:fluid_drop', 0, 600, 1000]],
    n: { '0': 'FLUID-A' },
  });
  const c = acc.list()[0];
  assert.equal(c.startCount, 1000);
  assert.equal(c.nbt, 'FLUID-A');
  assert.equal(cpuProgress(c), 0.4);
  assert.deepEqual(acc.takeHydration(), []);
});

test('新服务端增量帧更新进度与 NBT，换任务不再沿用旧液滴', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'f', sid: 's1', seq: 1, d: [[0, 'CPU A', 2048, 4, 'ae2fc:fluid_drop', 0, 600, 1000]], n: { '0': 'FLUID-A' } });
  acc.apply({ t: 'd', sid: 's1', seq: 2, c: [[0, 300, 'ae2fc:fluid_drop', 0, 1000, 'FLUID-B']] });
  let c = acc.list()[0];
  assert.equal(c.nbt, 'FLUID-B');
  assert.equal(c.remainingCount, 300);
  assert.equal(c.startCount, 1000);
  assert.equal(cpuProgress(c), 0.7);
  // 普通物品的增量行不带 NBT：必须清掉上一条任务的 NBT，否则仍按旧流体/旧改名显示
  acc.apply({ t: 'd', sid: 's1', seq: 3, c: [[0, 250, 'minecraft:paper', 0, 1000, null]] });
  c = acc.list()[0];
  assert.equal(c.nbt, null);
  assert.equal(c.startCount, 1000);
  assert.equal(c.remainingCount, 250);
  assert.deepEqual(acc.takeHydration(), []);
});

test('新服务端增量帧缺 CPU 记录时占位也带齐进度与 NBT', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'd', sid: 's1', seq: 2, c: [[1, 500, 'ae2fc:fluid_drop', 0, 1000, 'FLUID-C']] });
  const c = acc.list()[0];
  assert.equal(c.idx, 1);
  assert.equal(c.nbt, 'FLUID-C');
  assert.equal(c.startCount, 1000);
  assert.equal(cpuProgress(c), 0.5);
});

test('旧服务端增量帧（无 startCount/NBT）换物品时清空旧值并请求回填', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'f', sid: 's1', seq: 1, d: [[0, 'CPU A', 2048, 4, 'minecraft:iron_ingot', 0, 500]] });
  assert.equal(acc.list()[0].startCount, null);
  assert.equal(cpuProgress(acc.list()[0]), null);
  assert.deepEqual(acc.takeHydration(), []);
  acc.apply({ t: 'd', sid: 's1', seq: 2, c: [[0, 400, 'ae2fc:fluid_drop', 0]] });
  let c = acc.list()[0];
  assert.equal(c.nbt, null);
  assert.equal(cpuProgress(c), null);
  assert.deepEqual(acc.takeHydration(), [0]);
  // 回填快照与当前任务一致才合并 NBT
  assert.equal(acc.hydrate([{ idx: 0, item: 'minecraft:iron_ingot', meta: 0, nbt: 'WRONG', startCount: 0 }]), false);
  assert.equal(acc.list()[0].nbt, null);
  assert.equal(acc.hydrate([{ idx: 0, item: 'ae2fc:fluid_drop', meta: 0, nbt: 'FLUID-A', startCount: null, cpuName: 'CPU A', storage: 2048, parallelism: 4, remainingCount: 400 }]), true);
  c = acc.list()[0];
  assert.equal(c.nbt, 'FLUID-A');
  assert.equal(c.remainingCount, 400);
});

test('旧服务端下流体增量每次都要回填，才能识别同名下换了液体', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'f', sid: 's1', seq: 1, d: [[0, 'CPU A', 2048, 4, 'ae2fc:fluid_drop', 0, 600]], n: { '0': 'FLUID-A' } });
  assert.deepEqual(acc.takeHydration(), []);
  acc.apply({ t: 'd', sid: 's1', seq: 2, c: [[0, 500, 'ae2fc:fluid_drop', 0]] });
  assert.equal(acc.list()[0].nbt, 'FLUID-A');
  assert.deepEqual(acc.takeHydration(), [0]);
  assert.equal(acc.hydrate([{ idx: 0, item: 'ae2fc:fluid_drop', meta: 0, nbt: 'FLUID-B', startCount: null }]), true);
  assert.equal(acc.list()[0].nbt, 'FLUID-B');
  assert.equal(acc.list()[0].remainingCount, 500);
});

test('旧服务端回填失败后待回填集合保留，CPU 变空闲则清除', () => {
  const acc = new CpuAccumulator();
  acc.apply({ t: 'f', sid: 's1', seq: 1, d: [[0, 'CPU A', 2048, 4, 'minecraft:iron_ingot', 0, 500]] });
  acc.apply({ t: 'd', sid: 's1', seq: 2, c: [[0, 400, 'minecraft:paper', 0]] });
  const ids = acc.takeHydration();
  assert.deepEqual(ids, [0]);
  acc.markHydration(ids);
  assert.deepEqual(acc.takeHydration(), [0]);
  acc.apply({ t: 'd', sid: 's1', seq: 3, c: [[0, 0, null, 0]] });
  assert.deepEqual(acc.takeHydration(), []);
  assert.equal(cpuProgress(acc.list()[0]), null);
  assert.equal(acc.list()[0].nbt, null);
});

test('task 全量帧与 v2 增量帧按带 NBT 的键更新流体滴/改名物品', () => {
  const acc = new TaskAccumulatorCore(itemKeyOf);
  acc.apply({
    t: 'f', sid: 's1', seq: 1,
    d: [['ae2fc:fluid_drop', 0, 10, 20, 65, true, 1], ['minecraft:paper', 0, 0, 0, 100, true, 0]],
    n: { '0': 'FLUID-A', '1': RENAMED_A },
  });
  assert.equal(acc.list().length, 2);
  acc.apply({ t: 'd', sid: 's1', seq: 2, c: [['ae2fc:fluid_drop', 0, 35, 50, 'FLUID-A']] });
  assert.equal(acc.takeRefreshNeeded(), false);
  let fluid = acc.list().find((t) => t.name === 'ae2fc:fluid_drop')!;
  assert.equal(fluid.numberSent, 35);
  assert.equal(fluid.numberRemainingToCraft, 50);
  assert.equal(fluid.nbt, 'FLUID-A');
  assert.equal(acc.list().length, 2);
  // 新增第二条改名纸（不同的改名值）不能覆盖第一条
  acc.apply({ t: 'd', sid: 's1', seq: 3, c: [['minecraft:paper', 0, 0, 10, RENAMED_B]] });
  assert.equal(acc.list().filter((t) => t.name === 'minecraft:paper').length, 2);
  assert.deepEqual(acc.list().map((t) => t.nbt).sort(), ['FLUID-A', RENAMED_A, RENAMED_B].sort());
  // 移除按完整 key 字符串，只删对应那一条
  acc.apply({ t: 'd', sid: 's1', seq: 4, x: [itemKeyOf('minecraft:paper', 0, RENAMED_B)] });
  assert.equal(acc.list().filter((t) => t.name === 'minecraft:paper').length, 1);
  assert.equal(acc.list().find((t) => t.name === 'minecraft:paper')!.nbt, RENAMED_A);
});

test('旧服务端 task 增量帧不直接改表，标记需要 detailsOnce 回填', () => {
  const acc = new TaskAccumulatorCore(itemKeyOf);
  acc.apply({ t: 'f', sid: 's1', seq: 1, d: [['ae2fc:fluid_drop', 0, 10, 20, 65, true, 1]], n: { '0': 'FLUID-A' } });
  acc.apply({ t: 'd', sid: 's1', seq: 2, c: [['ae2fc:fluid_drop', 0, 35, 50]] });
  assert.equal(acc.takeRefreshNeeded(), true);
  assert.equal(acc.takeRefreshNeeded(), false);
  assert.equal(acc.list().length, 1);
  assert.equal(acc.list()[0].nbt, 'FLUID-A');
  assert.equal(acc.list()[0].numberRemainingToCraft, 65);
  acc.apply({ t: 'd', sid: 's1', seq: 3, x: [['ae2fc:fluid_drop', 0]] });
  assert.equal(acc.takeRefreshNeeded(), true);
  assert.equal(acc.list().length, 1);
});

test('旧服务端回填后 seed 用 detailsOnce 的完整明细替换列表', () => {
  const acc = new TaskAccumulatorCore(itemKeyOf);
  acc.apply({ t: 'f', sid: 's1', seq: 1, d: [], n: {} });
  acc.seed([{ name: 'ae2fc:fluid_drop', meta: 0, nbt: 'FLUID-C', crafting: true, numberPresent: 0, numberSent: 5, numberRemainingToCraft: 6, missing: 0 }]);
  assert.equal(acc.list().length, 1);
  assert.equal(acc.list()[0].nbt, 'FLUID-C');
});
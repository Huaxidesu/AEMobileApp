import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  SECTION_ORDER,
  groupHomeItems,
  isRunning,
  runningInfoOf,
  runningKeysOf,
  sectionOf,
  type SectionItem,
} from '../src/homegroups.ts';

const item = (name: string, meta: number, count: number, craftable: boolean): SectionItem => ({
  key: `${name}|${meta}`,
  name,
  meta,
  count,
  craftable,
});

/** 共用注册名的物品：key 里带 NBT，只能精确比对 */
const fluid = (nbt: string, count: number): SectionItem => ({
  key: `ae2fc:fluid_drop|0|${nbt}`,
  name: 'ae2fc:fluid_drop',
  meta: 0,
  count,
  craftable: true,
  shared: true,
});

const stick = item('minecraft:stick', 0, 961, true);
const plank = item('minecraft:planks', 0, 0, true);
const dirt = item('minecraft:dirt', 0, 64, false);
const scrap = item('minecraft:sapling', 0, 0, false);

test('CPU 正在做的物品优先判为正在合成', () => {
  const running = runningKeysOf([{ item: 'minecraft:stick', meta: 0, remainingCount: 500, cpuName: '#3' }]);
  assert.equal(sectionOf(stick, running), 'crafting');
});

test('可合成且没有存量归到计划合成', () => {
  assert.equal(sectionOf(plank, runningKeysOf([])), 'planned');
});

test('有存量归到已存储', () => {
  assert.equal(sectionOf(dirt, runningKeysOf([])), 'stored');
});

test('不可合成又没有存量归到其它', () => {
  assert.equal(sectionOf(scrap, runningKeysOf([])), 'other');
});

test('meta 不同不算同一种物品', () => {
  const running = runningKeysOf([{ item: 'minecraft:planks', meta: 1, remainingCount: 10 }]);
  assert.equal(sectionOf(item('minecraft:planks', 0, 0, true), running), 'planned');
});

test('共用注册名的物品只认 NBT 精确匹配（流体不会整批算进行中）', () => {
  const running = runningKeysOf([
    { item: 'ae2fc:fluid_drop', meta: 0, nbt: 'AAAA', remainingCount: 3000, cpuName: '#5' },
  ]);
  assert.equal(isRunning(fluid('AAAA', 500), running), true);
  assert.equal(isRunning(fluid('BBBB', 800), running), false);
  // 没有 NBT 的普通流体条目也不该被松 key 命中
  assert.equal(sectionOf(fluid('BBBB', 800), running), 'stored');
});

test('普通物品即使 CPU 带 NBT 也按注册名 + meta 命中', () => {
  const running = runningKeysOf([
    { item: 'minecraft:paper', meta: 0, nbt: 'CCCC', remainingCount: 3, cpuName: '#2' },
  ]);
  assert.equal(isRunning(item('minecraft:paper', 0, 0, true), running), true);
});

test('空闲 CPU 不产生正在合成', () => {
  const running = runningKeysOf([{ item: null, meta: 0, remainingCount: 0 }]);
  assert.equal(running.loose.size, 0);
  assert.equal(running.exact.size, 0);
});

test('分段顺序固定为 正在合成 / 计划合成 / 已存储 / 其它', () => {
  const groups = groupHomeItems([dirt, scrap, stick, plank], runningKeysOf([{ item: 'minecraft:stick', meta: 0, remainingCount: 1 }]));
  assert.deepEqual(
    groups.map((g) => g.section),
    SECTION_ORDER,
  );
  assert.deepEqual(
    groups.map((g) => g.title),
    ['正在合成', '计划合成', '已存储', '其它'],
  );
});

test('隐藏已存时整段消失，其它段不受影响', () => {
  const groups = groupHomeItems([dirt, stick, plank], runningKeysOf([{ item: 'minecraft:stick', meta: 0, remainingCount: 1 }]), {
    hideStored: true,
  });
  assert.deepEqual(
    groups.map((g) => g.section),
    ['crafting', 'planned'],
  );
});

test('空分段默认不返回，且一条物品只进一段', () => {
  const groups = groupHomeItems([stick], runningKeysOf([{ item: 'minecraft:stick', meta: 0, remainingCount: 1 }]));
  assert.equal(groups.length, 1);
  assert.equal(groups[0].section, 'crafting');
  assert.equal(groups[0].items.length, 1);
});

test('段内保持传入顺序', () => {
  const a = item('minecraft:a', 0, 10, false);
  const b = item('minecraft:b', 0, 20, false);
  const groups = groupHomeItems([b, a], runningKeysOf([]));
  assert.deepEqual(
    groups[0].items.map((i) => i.name),
    ['minecraft:b', 'minecraft:a'],
  );
});

test('同一物品多台 CPU 在跑时剩余量相加', () => {
  const info = runningInfoOf([
    { item: 'minecraft:stick', meta: 0, remainingCount: 300, cpuName: '#3' },
    { item: 'minecraft:stick', meta: 0, remainingCount: 200, cpuName: '#5' },
  ]);
  const hit = info.get('minecraft:stick|0');
  assert.equal(hit?.remaining, 500);
  assert.equal(hit?.cpuName, '#3');
});

import { test } from 'node:test';
import assert from 'node:assert/strict';
import { advanceTrack, TRACK_IDLE_LIMIT, TRACK_MISS_LIMIT } from '../src/crafttracklogic.ts';

const base = { state: 'running' as const, seenBusy: false, misses: 0, item: 'minecraft:stick', meta: 0 };
const cpuOf = (item: string | null, meta = 0, remainingCount = 100) => ({ item, meta, remainingCount });

test('提交后 CPU 还没接过任务时继续等', () => {
  const r = advanceTrack(base, cpuOf(null));
  assert.equal(r.state, 'running');
  assert.equal(r.seenBusy, false);
});

test('极快订单在第一帧之前就做完：连续两帧空闲判完成', () => {
  let r = advanceTrack(base, cpuOf(null));
  for (let i = 1; i < TRACK_IDLE_LIMIT; i++) r = advanceTrack(r, cpuOf(null));
  assert.equal(r.state, 'done');
  assert.equal(r.idleFrames, TRACK_IDLE_LIMIT);
});

test('空闲一帧后又看到任务在跑：不误判完成', () => {
  const idle = advanceTrack(base, cpuOf(null));
  assert.equal(idle.state, 'running');
  // 返回值只带判定状态，调用方（crafttrack.tsx）用展开合并；这里同样补回订单目标
  const busy = advanceTrack({ ...base, ...idle }, cpuOf('minecraft:stick'));
  assert.equal(busy.state, 'running');
  assert.equal(busy.seenBusy, true);
  assert.equal(busy.idleFrames, 0);
});

test('看到任务在跑之后记录 seenBusy', () => {
  const r = advanceTrack(base, cpuOf('minecraft:stick'));
  assert.equal(r.state, 'running');
  assert.equal(r.seenBusy, true);
});

test('任务清零判完成', () => {
  const r = advanceTrack({ ...base, seenBusy: true }, cpuOf('minecraft:stick', 0, 0));
  assert.equal(r.state, 'done');
});

test('跑过之后 CPU 转空闲判完成', () => {
  const r = advanceTrack({ ...base, seenBusy: true }, cpuOf(null));
  assert.equal(r.state, 'done');
});

test('跑过之后 CPU 换成别的任务判完成', () => {
  const r = advanceTrack({ ...base, seenBusy: true }, cpuOf('minecraft:diamond'));
  assert.equal(r.state, 'done');
});

test('没跑过就换了别的任务算失败', () => {
  let r = advanceTrack(base, cpuOf('minecraft:diamond'));
  for (let i = 1; i < TRACK_MISS_LIMIT; i++) r = advanceTrack(r, cpuOf('minecraft:diamond'));
  assert.equal(r.state, 'failed');
});

test('CPU 暂时不在列表里先不计失败', () => {
  const r = advanceTrack(base, null);
  assert.equal(r.state, 'running');
  assert.equal(r.misses, 1);
});

test('连续多帧找不到 CPU 才判失败', () => {
  let r = advanceTrack(base, null);
  for (let i = 1; i < TRACK_MISS_LIMIT; i++) r = advanceTrack(r, null);
  assert.equal(r.state, 'failed');
});

test('已经结束的记录不再变化', () => {
  const r = advanceTrack({ ...base, state: 'done' }, cpuOf(null));
  assert.equal(r.state, 'done');
});

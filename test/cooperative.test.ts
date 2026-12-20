// 合作式分片调度：把同步 CPU 工作切成小片，单片预算用完就让出事件循环。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { runCooperative } from '../src/cooperative.ts';

test('按时间预算让出并保持原顺序，最后一片不再额外让出', async () => {
  let clock = 0;
  const visited: number[] = [];
  let yields = 0;
  const done = await runCooperative([0, 1, 2, 3, 4], (n) => { visited.push(n); clock += 3; }, {
    budgetMs: 5,
    now: () => clock,
    yieldToMain: async () => { yields++; },
  });
  assert.equal(done, true);
  assert.deepEqual(visited, [0, 1, 2, 3, 4]);
  // 切片为 [0,1]、[2,3]、[4]；最后一片结束不需要再让出。
  assert.equal(yields, 2);
});

test('空列表立即完成且不让出', async () => {
  let yields = 0;
  const done = await runCooperative([], () => {}, { yieldToMain: async () => { yields++; } });
  assert.equal(done, true);
  assert.equal(yields, 0);
});

test('等待异步工作完成后才处理下一项', async () => {
  const log: string[] = [];
  const done = await runCooperative([1, 2], async (n) => {
    log.push('start' + n);
    await Promise.resolve();
    log.push('end' + n);
  });
  assert.equal(done, true);
  assert.deepEqual(log, ['start1', 'end1', 'start2', 'end2']);
});

test('取消后立即停止，不再处理剩余项', async () => {
  let alive = true;
  let clock = 0;
  const visited: number[] = [];
  const done = await runCooperative([1, 2, 3, 4], (n) => {
    visited.push(n);
    clock += 4;
    if (n === 1) alive = false;
  }, { budgetMs: 2, now: () => clock, yieldToMain: async () => {}, shouldContinue: () => alive });
  assert.equal(done, false);
  assert.deepEqual(visited, [1]);
});

test('让出期间被取消时恢复后不再继续', async () => {
  let alive = true;
  let clock = 0;
  const visited: number[] = [];
  const done = await runCooperative([1, 2, 3], (n) => { visited.push(n); clock += 10; }, {
    budgetMs: 5,
    now: () => clock,
    yieldToMain: async () => { alive = false; },
    shouldContinue: () => alive,
  });
  assert.equal(done, false);
  assert.deepEqual(visited, [1]);
});

test('每片结束与全部完成时回报已处理数量，便于渐进呈现结果', async () => {
  let clock = 0;
  const processed: number[] = [];
  const done = await runCooperative([0, 1, 2, 3, 4], (n) => { clock += 3; }, {
    budgetMs: 5,
    now: () => clock,
    yieldToMain: async () => {},
    onSlice: (count: number) => processed.push(count),
  });
  assert.equal(done, true);
  assert.deepEqual(processed, [2, 4, 5]);
});

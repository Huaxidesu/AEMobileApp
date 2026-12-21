import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  CPU_SORT_ORDER,
  arrangeCpuTasks,
  nextCpuSortBy,
  sanitizeCpuSortBy,
  sanitizeCpuSortDir,
  sortCpus,
  toggleCpuSortDir,
} from '../src/cpulogic.ts';

type TestCpu = {
  idx: number; cpuName: string; storage: number; parallelism: number;
  item: string | null; remainingCount: number; startCount?: number | null;
  allowMode?: 'ALLOW_ALL' | 'ONLY_PLAYER' | 'ONLY_NONPLAYER' | null;
};

function cpu(idx: number, cpuName: string, patch: Partial<TestCpu> = {}): TestCpu {
  return { idx, cpuName, storage: 0, parallelism: 0, item: null, remainingCount: 0, startCount: null, allowMode: 'ALLOW_ALL', ...patch };
}

const ids = (list: TestCpu[]) => list.map((c) => c.idx);

test('CPU 排序类型与游戏内顺序一致，方向只有升序和降序', () => {
  assert.deepEqual([...CPU_SORT_ORDER], ['name', 'crafting', 'automation', 'storage', 'coprocessors']);
  let mode = CPU_SORT_ORDER[0];
  const seen: string[] = [mode];
  for (let i = 1; i < CPU_SORT_ORDER.length + 1; i++) {
    mode = nextCpuSortBy(mode);
    seen.push(mode);
  }
  assert.deepEqual(seen, [...CPU_SORT_ORDER, 'name']);
  assert.equal(toggleCpuSortDir('asc'), 'desc');
  assert.equal(toggleCpuSortDir('desc'), 'asc');
  assert.equal(sanitizeCpuSortBy('STORAGE_MEMORY'), 'storage');
  assert.equal(sanitizeCpuSortBy('bogus'), 'name');
  assert.equal(sanitizeCpuSortDir('DESCENDING'), 'desc');
  assert.equal(sanitizeCpuSortDir(undefined), 'asc');
});

test('名称排序空名称置后，降序为完整反转', () => {
  const list = [cpu(3, 'beta'), cpu(1, ''), cpu(2, 'alpha')];
  assert.deepEqual(ids(sortCpus(list, 'name', 'asc')), [2, 3, 1]);
  assert.deepEqual(ids(sortCpus(list, 'name', 'desc')), [1, 3, 2]);
  assert.deepEqual(ids(list), [3, 1, 2], '排序不得修改传入数组');
});

test('合成进度排序：忙碌在前，同进度按名称，降序完整反转', () => {
  const list = [
    cpu(1, 'a-idle'),
    cpu(2, 'b-half', { item: 'minecraft:stone', remainingCount: 50, startCount: 100 }),
    cpu(3, 'c-fast', { item: 'minecraft:stone', remainingCount: 10, startCount: 100 }),
    cpu(4, 'd-unknown-total', { item: 'minecraft:stone', remainingCount: 10, startCount: null }),
    cpu(5, 'e-half', { item: 'minecraft:stone', remainingCount: 5, startCount: 10 }),
    cpu(6, 'f-idle2'),
  ];
  assert.deepEqual(ids(sortCpus(list, 'crafting', 'asc')), [3, 2, 5, 4, 1, 6]);
  assert.deepEqual(ids(sortCpus(list, 'crafting', 'desc')), [6, 1, 4, 5, 2, 3]);
});

test('自动化排序按仅玩家 → 全部允许/旧服务端未知 → 仅非玩家；降序反转', () => {
  const list = [
    cpu(1, 'a', { allowMode: 'ONLY_NONPLAYER' }),
    cpu(2, 'b', { allowMode: 'ALLOW_ALL' }),
    cpu(3, 'c', { allowMode: 'ONLY_PLAYER' }),
    cpu(4, 'd', { allowMode: null }),
    cpu(5, 'e', { allowMode: undefined }),
  ];
  assert.deepEqual(ids(sortCpus(list, 'automation', 'asc')), [3, 2, 4, 5, 1]);
  assert.deepEqual(ids(sortCpus(list, 'automation', 'desc')), [1, 5, 4, 2, 3]);
});

test('存储容量排序按容量降序、并行度降序、名称升序', () => {
  const list = [
    cpu(1, 'c', { storage: 100, parallelism: 2 }),
    cpu(2, 'a', { storage: 300, parallelism: 1 }),
    cpu(3, 'b', { storage: 300, parallelism: 2 }),
    cpu(4, 'a2', { storage: 100, parallelism: 3 }),
  ];
  assert.deepEqual(ids(sortCpus(list, 'storage', 'asc')), [3, 2, 4, 1]);
  assert.deepEqual(ids(sortCpus(list, 'storage', 'desc')), [1, 4, 2, 3]);
});

test('并行处理器排序按并行度降序、容量降序、名称升序', () => {
  const list = [
    cpu(1, 'c', { storage: 100, parallelism: 2 }),
    cpu(2, 'a', { storage: 300, parallelism: 1 }),
    cpu(3, 'b', { storage: 300, parallelism: 2 }),
    cpu(4, 'a2', { storage: 100, parallelism: 3 }),
  ];
  assert.deepEqual(ids(sortCpus(list, 'coprocessors', 'asc')), [4, 3, 1, 2]);
  assert.deepEqual(ids(sortCpus(list, 'coprocessors', 'desc')), [2, 1, 3, 4]);
});

test('CPU 任务：正在合成 → 计划合成 → 仅现存，隐藏已储存只移除仅现存条目', () => {
  type Task = { id: string; numberPresent: number; numberSent: number; numberRemainingToCraft: number };
  const task = (id: string, present: number, sent: number, remaining: number): Task => ({
    id, numberPresent: present, numberSent: sent, numberRemainingToCraft: remaining,
  });
  const list = [
    task('stored-only', 10, 0, 0),
    task('pending-only', 0, 0, 5),
    task('active', 4, 52, 0),
    task('active+pending', 0, 144, 112),
    task('stored+pending', 28, 0, 108),
    task('empty', 0, 0, 0),
  ];
  const ordered = arrangeCpuTasks(list, false).map((t) => t.id);
  assert.deepEqual(ordered, ['active', 'active+pending', 'pending-only', 'stored+pending', 'stored-only', 'empty']);
  const hidden = arrangeCpuTasks(list, true).map((t) => t.id);
  assert.deepEqual(hidden, ['active', 'active+pending', 'pending-only', 'stored+pending']);
  assert.deepEqual(list.map((t) => t.id), ['stored-only', 'pending-only', 'active', 'active+pending', 'stored+pending', 'empty']);
});

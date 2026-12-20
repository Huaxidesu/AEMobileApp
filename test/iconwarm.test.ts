// 图标预热队列按解析实例去重：列表重建得到的新实例必须能重新排队，不能被旧实例的在途标记挡住。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { IconWarmQueue } from '../src/iconwarm.ts';

test('同一解析实例重复进入可见区只排队一次', () => {
  const queue = new IconWarmQueue<object>();
  const item = {};
  assert.deepEqual(queue.take([item, item]), [item]);
  assert.deepEqual(queue.take([item]), []);
  queue.release([item]);
  assert.deepEqual(queue.take([item]), [item], '上一批结束后允许重试');
});

test('列表重建后的新实例不受旧实例在途标记影响', () => {
  const queue = new IconWarmQueue<object>();
  const oldItem = {};
  const newItem = {};
  assert.deepEqual(queue.take([oldItem]), [oldItem]);
  assert.deepEqual(queue.take([newItem]), [newItem], '新实例应立即排队，即使逻辑键与旧实例相同');
  queue.release([oldItem]);
  assert.deepEqual(queue.take([oldItem]), [oldItem], '旧实例释放后也可重新排队');
});

test('一批失败释放后可以再次提交', () => {
  const queue = new IconWarmQueue<object>();
  const a = {};
  const b = {};
  const first = queue.take([a, b]);
  queue.release(first);
  assert.deepEqual(queue.take([a, b]), [a, b]);
});

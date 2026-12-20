// 物品页前后台切换后的重连规则回归测试。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { shouldReconnectOnVisible } from '../src/resumePolicy.ts';

const base = { resumed: false, lastKey: 'items:A', currentKey: 'items:A', ageMs: 1000 };

test('从后台回到前台时即使数据新鲜也必须重连', () => {
  assert.equal(shouldReconnectOnVisible({ ...base, resumed: true }), true);
});

test('页面短暂失焦后切回、数据仍新鲜时沿用旧连接策略', () => {
  assert.equal(shouldReconnectOnVisible(base), false);
});

test('服务器、主网或筛选条件变化时立即重连', () => {
  assert.equal(shouldReconnectOnVisible({ ...base, currentKey: 'items:B' }), true);
});

test('数据超过新鲜时限时重连', () => {
  assert.equal(shouldReconnectOnVisible({ ...base, ageMs: 240001 }), true);
  assert.equal(shouldReconnectOnVisible({ ...base, ageMs: 240000 }), false);
});

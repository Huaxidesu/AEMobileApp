// 合成计划入口守卫：只有服务端确认可合成的条目才允许计算与提交计划。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { canGenerateCraftPlan } from '../src/craftguard.ts';

test('可合成物品允许生成计划，不可合成物品被拒绝', () => {
  assert.equal(canGenerateCraftPlan({ craftable: true }), true);
  assert.equal(canGenerateCraftPlan({ craftable: false }), false);
});

test('不可合成的流体、源质即使能打开详情页也不允许生成计划', () => {
  assert.equal(canGenerateCraftPlan({ craftable: false, kind: 'fluid' }), false);
  assert.equal(canGenerateCraftPlan({ craftable: false, kind: 'essentia' }), false);
  // 服务端标记可合成且有真实样板的流体/源质，在「可合成」与「全部」视图都允许从详情页下单。
  assert.equal(canGenerateCraftPlan({ craftable: true, kind: 'fluid' }), true);
  assert.equal(canGenerateCraftPlan({ craftable: true, kind: 'essentia' }), true);
});

test('缺少可合成标记、未知条目或空对象一律拒绝，不能默认放行', () => {
  assert.equal(canGenerateCraftPlan({}), false);
  assert.equal(canGenerateCraftPlan({ craftable: undefined }), false);
  assert.equal(canGenerateCraftPlan({ craftable: null }), false);
  assert.equal(canGenerateCraftPlan(null), false);
  assert.equal(canGenerateCraftPlan(undefined), false);
});

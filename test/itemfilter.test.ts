// 物品页筛选规则：「可合成」只展示可合成物品；全部模式按类型独立筛选三类库存。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterItemRows, itemKindsForScope } from '../src/itemfilter.ts';

const rows = [
  { id: 'craftable-item', craftable: true, res: { isFluid: false, isEssentia: false } },
  { id: 'uncraftable-item', craftable: false, res: { isFluid: false, isEssentia: false } },
  { id: 'craftable-fluid', craftable: true, res: { isFluid: true, isEssentia: false } },
  { id: 'uncraftable-fluid', craftable: false, res: { isFluid: true, isEssentia: false } },
  { id: 'craftable-essentia', craftable: true, res: { isFluid: false, isEssentia: true } },
  { id: 'uncraftable-essentia', craftable: false, res: { isFluid: false, isEssentia: true } },
];
const ALL = { item: true, fluid: true, essentia: true };
const ids = (list: { id: string }[]) => list.map((r) => r.id);

test('可合成模式只保留可合成物品，排除全部流体和源质（即使服务端标记可合成）', () => {
  assert.deepEqual(ids(filterItemRows(rows, ALL, false)), ['craftable-item']);
  // 即使类型开关仍指向流体或源质，可合成模式也不得放行这两类。
  assert.deepEqual(ids(filterItemRows(rows, { item: false, fluid: true, essentia: false }, false)), []);
  assert.deepEqual(ids(filterItemRows(rows, { item: false, fluid: false, essentia: true }, false)), []);
});

test('全部模式不限制可合成标记，三类库存均显示', () => {
  assert.deepEqual(ids(filterItemRows(rows, ALL, true)), ids(rows));
});

test('全部模式的类型开关独立生效，只保留所选类型且不修改入参', () => {
  const before = ids(rows);
  assert.deepEqual(ids(filterItemRows(rows, { item: true, fluid: false, essentia: false }, true)), [
    'craftable-item',
    'uncraftable-item',
  ]);
  assert.deepEqual(ids(filterItemRows(rows, { item: false, fluid: true, essentia: false }, true)), [
    'craftable-fluid',
    'uncraftable-fluid',
  ]);
  assert.deepEqual(ids(filterItemRows(rows, { item: false, fluid: false, essentia: true }, true)), [
    'craftable-essentia',
    'uncraftable-essentia',
  ]);
  assert.deepEqual(ids(filterItemRows(rows, { item: false, fluid: false, essentia: false }, true)), []);
  assert.deepEqual(ids(rows), before);
});

test('切换筛选范围时返回配套的类型开关：可合成仅物品，全部为三类全选', () => {
  // 防止界面保留流体/源质的选中态，导致「可合成」看起来仍包含它们。
  assert.deepEqual(itemKindsForScope(false), { item: true, fluid: false, essentia: false });
  assert.deepEqual(itemKindsForScope(true), { item: true, fluid: true, essentia: true });
});
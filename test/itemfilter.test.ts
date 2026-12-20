// 物品页「可合成」与类型筛选：三类库存统一按真实标记过滤，准备阶段也遵守同一规则。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { filterItemRows } from '../src/itemfilter.ts';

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

test('可合成筛选排除不可合成的流体与源质，保留有样板的流体与源质', () => {
  assert.deepEqual(ids(filterItemRows(rows, ALL, false)), [
    'craftable-item',
    'craftable-fluid',
    'craftable-essentia',
  ]);
});

test('全部模式不过滤可合成标记，三类库存均显示', () => {
  assert.deepEqual(ids(filterItemRows(rows, ALL, true)), ids(rows));
});

test('类型开关与可合成条件同时生效，不能漏掉流体或源质', () => {
  assert.deepEqual(ids(filterItemRows(rows, { item: true, fluid: false, essentia: false }, false)), ['craftable-item']);
  assert.deepEqual(ids(filterItemRows(rows, { item: false, fluid: true, essentia: false }, false)), ['craftable-fluid']);
  assert.deepEqual(ids(filterItemRows(rows, { item: false, fluid: false, essentia: true }, false)), ['craftable-essentia']);
  assert.deepEqual(ids(filterItemRows(rows, { item: true, fluid: true, essentia: true }, false)).length, 3);
});

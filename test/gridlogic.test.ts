// 物品网格偏好：名称默认显示；旧版本的记录没有该字段时也按显示处理，仅显式关闭才隐藏。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_GRID, parseGridPrefs, sanitizeGridPrefs } from '../src/gridlogic.ts';

test('物品名称默认显示', () => {
  assert.equal(DEFAULT_GRID.showNames, true);
});

test('旧版本记录缺少名称开关时按显示处理', () => {
  const parsed = parseGridPrefs(JSON.stringify({ columns: 6, rows: 4, mode: 'page', grouped: true, hideStored: true }));
  assert.deepEqual(parsed, { columns: 6, rows: 4, mode: 'page', grouped: true, hideStored: true, showNames: true });
});

test('仅显式关闭才隐藏名称，非法记录回退为默认显示', () => {
  assert.equal(parseGridPrefs(JSON.stringify({ ...DEFAULT_GRID, showNames: false })).showNames, false);
  assert.equal(parseGridPrefs(JSON.stringify({ showNames: 'false' })).showNames, true);
  assert.equal(parseGridPrefs(JSON.stringify({ showNames: 0 })).showNames, true);
  assert.equal(parseGridPrefs('not-json').showNames, true);
  assert.equal(parseGridPrefs(null).showNames, true);
});

test('归一化保留名称开关并限制行列范围', () => {
  assert.deepEqual(sanitizeGridPrefs({ ...DEFAULT_GRID, columns: 99, rows: -1, showNames: false }), {
    ...DEFAULT_GRID,
    columns: 8,
    rows: 2,
    showNames: false,
  });
});

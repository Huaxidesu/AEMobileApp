// 物品搜索：显示名、注册名、全拼与拼音首字母均可命中；查询忽略大小写和常见分隔符。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeSearchQuery, matchesItemSearch } from '../src/itemsearch.ts';

test('保留中文与注册名搜索，忽略大小写和常见分隔符', () => {
  assert.equal(normalizeSearchQuery(' 强化 铁锭 '), '强化铁锭');
  assert.equal(matchesItemSearch('强化铁锭', 'minecraft:iron_ingot', '强化铁锭'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'minecraft:iron_ingot', '强化铁'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'minecraft:iron_ingot', normalizeSearchQuery('MINECRAFT:IRON')), true);
  assert.equal(matchesItemSearch('强化铁锭', 'minecraft:iron_ingot', 'steel'), false);
});

test('支持全拼搜索，包括中英文与数字混排的名称', () => {
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'qianghuatieding'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'tieding'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'qianghua'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'qiangtie'), false);
  assert.equal(matchesItemSearch('AE2 合成存储器', 'appliedenergistics2:item', 'hechengcunchuqi'), true);
  assert.equal(matchesItemSearch('AE2 合成存储器', 'appliedenergistics2:item', 'ae2hecheng'), true);
});

test('支持拼音首字母搜索，可带空格', () => {
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'qhtd'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'qht'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'ht'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'qiang hua tie ding'), true);
  assert.equal(matchesItemSearch('强化铁锭', 'x', normalizeSearchQuery('q h t d')), true);
  assert.equal(matchesItemSearch('强化铁锭', 'x', 'qt'), false);
  assert.equal(matchesItemSearch('AE2 合成存储器', 'x', normalizeSearchQuery('AE2 hc')), true);
});

test('多音字按名称上下文生成拼音', () => {
  assert.equal(matchesItemSearch('重庆钢锭', 'x', 'chongqinggangding'), true);
  assert.equal(matchesItemSearch('重庆钢锭', 'x', 'cqgd'), true);
  assert.equal(matchesItemSearch('银行钢锭', 'x', 'yinhanggangding'), true);
});

test('空查询与纯分隔符查询匹配全部物品', () => {
  assert.equal(matchesItemSearch('钢锭', 'x', ''), true);
  assert.equal(matchesItemSearch('钢锭', 'x', normalizeSearchQuery(' : ')), true);
});

test('预热后的索引由就绪匹配函数使用，未预热时不现场构建也不误报', async () => {
  const { hasNameIndex, warmNameIndex, matchesPreparedItemSearch, collectUnindexedNames } = await import('../src/itemsearch.ts');
  const name = '测试用玄铁齿轮';
  assert.equal(hasNameIndex(name), false);
  assert.equal(matchesPreparedItemSearch(name, 'x:test_gear', 'ceshiyongxuantiechilun'), undefined);
  assert.equal(hasNameIndex(name), false);
  assert.equal(warmNameIndex(name), true);
  assert.equal(warmNameIndex(name), false);
  assert.equal(hasNameIndex(name), true);
  assert.equal(matchesPreparedItemSearch(name, 'x:test_gear', 'ceshiyongxuantiechilun'), true);
  assert.equal(matchesPreparedItemSearch(name, 'x:test_gear', 'csyxtcl'), true);
  assert.equal(matchesPreparedItemSearch(name, 'x:test_gear', 'x_test_gear'), true);
  assert.equal(matchesPreparedItemSearch(name, 'x:test_gear', '不存在的物品'), false);
  assert.equal(matchesPreparedItemSearch(name, 'x:test_gear', '  '), true);
});

test('待预热名单按首次出现顺序去重，并跳过已有索引与空白名称', async () => {
  const { warmNameIndex, collectUnindexedNames } = await import('../src/itemsearch.ts');
  const existing = '已有索引的测试物品';
  warmNameIndex(existing);
  assert.deepEqual(collectUnindexedNames([existing, '甲', '乙', '甲', '', '乙']), ['甲', '乙']);
  assert.deepEqual(collectUnindexedNames([existing]), []);
});
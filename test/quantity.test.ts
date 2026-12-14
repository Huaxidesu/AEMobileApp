import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  parseQuantity,
  isValidQuantity,
  applyOp,
  parseAddBase,
  formatShort,
  formatItemCount,
  QUANTITY_MAX,
  sanitizeOps,
  isLegacyAddSmall,
} from '../src/quantity.ts';

test('回显与输入用同一套倍率：写 20k 就显示 20K', () => {
  assert.equal(formatItemCount(parseQuantity('20k')), '20K');
  assert.equal(formatItemCount(parseQuantity('1.5m')), '1.5M');
  assert.equal(formatItemCount(parseQuantity('2g')), '2G');
});

test('一万以下照原数显示', () => {
  assert.equal(formatItemCount(961), '961');
  assert.equal(formatItemCount(9999), '9999');
});

test('大容量按十进制缩到三位有效数字', () => {
  assert.equal(formatItemCount(262144), '262K');
  assert.equal(formatItemCount(8580000000), '8.58G');
  assert.equal(formatItemCount(1500000), '1.5M');
});

test('空输入按 1 计', () => {
  assert.equal(parseQuantity(''), 1);
  assert.equal(parseQuantity('   '), 1);
});

test('纯数字原样返回', () => {
  assert.equal(parseQuantity('64'), 64);
  assert.equal(parseQuantity(' 4096 '), 4096);
});

test('0 与负数按 1 计', () => {
  assert.equal(parseQuantity('0'), 1);
  assert.equal(parseQuantity('-5'), 1);
});

test('后缀不区分大小写', () => {
  assert.equal(parseQuantity('100k'), 100000);
  assert.equal(parseQuantity('100K'), 100000);
  assert.equal(parseQuantity('1m'), 1000000);
  assert.equal(parseQuantity('1M'), 1000000);
  assert.equal(parseQuantity('1g'), 1000000000);
  assert.equal(parseQuantity('1G'), 1000000000);
  assert.equal(parseQuantity('1t'), 1000000000000);
  assert.equal(parseQuantity('1T'), 1000000000000);
});

test('接受中文习惯的万与亿', () => {
  assert.equal(parseQuantity('1w'), 10000);
  assert.equal(parseQuantity('1W'), 10000);
  assert.equal(parseQuantity('1e'), 100000000);
  assert.equal(parseQuantity('1E'), 100000000);
});

test('小数向下取整', () => {
  assert.equal(parseQuantity('1.5m'), 1500000);
  assert.equal(parseQuantity('1.9'), 1);
  assert.equal(parseQuantity('0.5k'), 500);
});

test('小数不足 1 时仍按 1 计', () => {
  assert.equal(parseQuantity('0.4'), 1);
});

test('非法输入按 1 计且标记为非法', () => {
  assert.equal(parseQuantity('abc'), 1);
  assert.equal(isValidQuantity('abc'), false);
  assert.equal(parseQuantity('1m2'), 1);
  assert.equal(isValidQuantity('1m2'), false);
  assert.equal(parseQuantity('1kk'), 1);
  assert.equal(isValidQuantity('1kk'), false);
});

test('空串与合法数字算合法输入', () => {
  assert.equal(isValidQuantity(''), true);
  assert.equal(isValidQuantity('1k'), true);
  assert.equal(isValidQuantity('0'), true);
});

test('乘法运算读当前值后相乘', () => {
  assert.equal(applyOp('', { kind: 'mul', value: 100 }), '100');
  assert.equal(applyOp('1k', { kind: 'mul', value: 2 }), '2000');
  assert.equal(applyOp('64', { kind: 'mul', value: 1 }), '64');
});

test('加法运算读当前值后相加', () => {
  assert.equal(applyOp('1k', { kind: 'add', value: 1 }), '1001');
  assert.equal(applyOp('64', { kind: 'add', value: 1000 }), '1064');
  assert.equal(applyOp('1', { kind: 'add', value: 5 }), '6');
});

test('输入框空着时加法从 0 起算，不含隐含的 1', () => {
  assert.equal(applyOp('', { kind: 'add', value: 1000 }), '1000');
  assert.equal(applyOp('   ', { kind: 'add', value: 64 }), '64');
  assert.equal(applyOp('', { kind: 'add', value: 1 }), '1');
});

test('加法起点函数：空与非法为 0，正常数字照原值', () => {
  assert.equal(parseAddBase(''), 0);
  assert.equal(parseAddBase('  '), 0);
  assert.equal(parseAddBase('0'), 0);
  assert.equal(parseAddBase('abc'), 0);
  assert.equal(parseAddBase('1'), 1);
  assert.equal(parseAddBase('1k'), 1000);
  assert.equal(parseAddBase('1.5m'), 1500000);
});

test('0 与看不懂的写法在加法里也按 0 起算', () => {
  assert.equal(applyOp('0', { kind: 'add', value: 5 }), '5');
  assert.equal(applyOp('0.5', { kind: 'add', value: 5 }), '5');
  assert.equal(applyOp('看不懂', { kind: 'add', value: 5 }), '5');
  // 下单该按 1 计：非法写法依旧只影响按钮起点，不影响 parseQuantity
  assert.equal(parseQuantity('看不懂'), 1);
});

test('连点叠加', () => {
  let text = '';
  for (let i = 0; i < 3; i++) text = applyOp(text, { kind: 'add', value: 1000 });
  assert.equal(text, '3000');
});

test('乘法行的空串仍按 1 参与，不受加法起点影响', () => {
  assert.equal(applyOp('', { kind: 'mul', value: 100 }), '100');
  assert.equal(applyOp('0', { kind: 'mul', value: 100 }), '100');
});

test('超出安全整数时截断到上限', () => {
  assert.equal(applyOp('1t', { kind: 'mul', value: 100000 }), String(QUANTITY_MAX));
  assert.equal(parseQuantity('999999999999999999999'), QUANTITY_MAX);
});

test('短标签把大数缩成后缀写法', () => {
  assert.equal(formatShort(64), '64');
  assert.equal(formatShort(100), '100');
  assert.equal(formatShort(1000), '1k');
  assert.equal(formatShort(1000000), '1M');
  assert.equal(formatShort(1000000000), '1G');
  assert.equal(formatShort(1000000000000), '1T');
  assert.equal(formatShort(1500), '1.5k');
  assert.equal(formatShort(10000), '10k');
});
test('快捷按钮数值的清洗', () => {
  const fallback = [1, 2, 10, 100];
  assert.deepEqual(sanitizeOps(null, fallback), fallback);
  assert.deepEqual(sanitizeOps('x', fallback), fallback);
  assert.deepEqual(sanitizeOps([5], fallback), [5, 2, 10, 100]);
  assert.deepEqual(sanitizeOps([5, 0, -1, 'a'], fallback), [5, 2, 10, 100]);
  assert.deepEqual(sanitizeOps([1, 2, 3, 4, 5], fallback), [1, 2, 3, 4]);
  assert.deepEqual(sanitizeOps([1e30, 2, 3, 4], fallback), [QUANTITY_MAX, 2, 3, 4]);
});

test('旧加法排默认值能被识别（用于一次性迁移）', () => {
  assert.equal(isLegacyAddSmall([1, 64, 100, 1000]), true);
  // 玩家调过任意一格就不算旧默认值
  assert.equal(isLegacyAddSmall([1, 10, 100, 1000]), false);
  assert.equal(isLegacyAddSmall([2, 64, 100, 1000]), false);
  assert.equal(isLegacyAddSmall(null), false);
  assert.equal(isLegacyAddSmall([1, 64]), false);
});

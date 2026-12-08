import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cleanNames, filterOnline, normalizeOnline, onlineTotal } from '../src/online.ts';

test('去空白与空串', () => {
  assert.deepEqual(cleanNames([' Huaxi', '', '  ', 'Steve ']), ['Huaxi', 'Steve']);
});

test('不区分大小写去重，保留首次出现的写法', () => {
  assert.deepEqual(cleanNames(['Steve', 'steve', 'STEVE']), ['Steve']);
});

test('非数组与非法元素按空处理', () => {
  assert.deepEqual(cleanNames(undefined), []);
  assert.deepEqual(cleanNames([1, null, {} as any, 'ok']), ['ok']);
});

test('排序稳定且不区分大小写', () => {
  const out = cleanNames(['bob', 'Alice', 'carl']);
  assert.deepEqual(out.map((n) => n.toLowerCase()), ['alice', 'bob', 'carl']);
});

test('normalizeOnline 两组各清各的', () => {
  const l = normalizeOnline([' A ', 'a'], ['B', 'C']);
  assert.deepEqual(l.mc, ['A']);
  assert.deepEqual(l.app, ['B', 'C']);
});

test('在线人数是两组之和', () => {
  assert.equal(onlineTotal({ mc: ['a', 'b'], app: ['c'] }), 3);
  assert.equal(onlineTotal({ mc: [], app: [] }), 0);
});

test('关键词过滤两组同时生效', () => {
  const l = { mc: ['Huaxi', 'Steve'], app: ['HuaxiApp'] };
  const r = filterOnline(l, 'huaxi');
  assert.deepEqual(r.mc, ['Huaxi']);
  assert.deepEqual(r.app, ['HuaxiApp']);
});

test('空关键词返回原样', () => {
  const l = { mc: ['Huaxi'], app: [] };
  assert.equal(filterOnline(l, '   '), l);
});

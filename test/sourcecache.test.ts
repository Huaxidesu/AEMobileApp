// 图片 source 缓存：按最近最少使用淘汰，达到上限不再整表清空。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { SourceLru } from '../src/sourcecache.ts';

test('达到条数上限时只淘汰最久未使用的一项', () => {
  const cache = new SourceLru(3, 1000);
  let created = 0;
  const make = (k: string) => ({ uri: 'data:image/png;base64,' + k, n: ++created });
  const a = cache.getOrCreate('aaa', make);
  cache.getOrCreate('bbb', make);
  cache.getOrCreate('ccc', make);
  assert.equal(cache.getOrCreate('aaa', make), a, '命中应返回同一个对象');
  assert.equal(cache.size, 3);
  cache.getOrCreate('ddd', make);
  assert.equal(cache.size, 3);
  assert.equal(cache.get('bbb'), undefined, 'bbb 最久未用，应被淘汰');
  assert.equal(cache.get('ccc')?.n, 3);
  assert.equal(cache.get('ddd')?.n, 4);
  assert.equal(created, 4);
});

test('按字符总量淘汰最旧项，单项超限时直接返回但不缓存', () => {
  const cache = new SourceLru(10, 12);
  const make = (k: string) => ({ uri: k });
  cache.getOrCreate('1111', make);
  cache.getOrCreate('2222', make);
  cache.getOrCreate('3333', make);
  assert.equal(cache.size, 3);
  cache.getOrCreate('44444', make);
  assert.equal(cache.size, 2, '加入 5 字符后要淘汰到总长不超过 12：2222+3333+44444=13，淘汰 1111 后还差 1，再淘汰 2222');
  assert.equal(cache.get('1111'), undefined);
  assert.equal(cache.get('2222'), undefined);
  assert.equal(cache.get('3333')?.uri, '3333');
  const huge = cache.getOrCreate('x'.repeat(20), make);
  assert.equal(huge.uri.length, 20, '仍返回可用对象');
  assert.equal(cache.get('x'.repeat(20)), undefined, '不把超大对象留在缓存里');
  assert.equal(cache.size, 2);
});

test('命中已有键时不重复占用条数、权重也不变', () => {
  const cache = new SourceLru<{ uri: string }>(2, 100);
  const first = cache.getOrCreate('same', () => ({ uri: 'first' }), 3);
  cache.getOrCreate('other', () => ({ uri: 'other' }), 3);
  const again = cache.getOrCreate('same', () => { throw new Error('命中时不应重新创建'); }, 4);
  assert.equal(again, first);
  assert.equal(cache.size, 2);
  assert.equal(cache.chars, 6);
});

import test from 'node:test';
import assert from 'node:assert/strict';
import { cleanChatName, pickChatName } from '../src/chatname.ts';

test('清洗昵称：去格式码、方括号与控制符', () => {
  assert.equal(cleanChatName('  [老王]  '), '老王');
  assert.equal(cleanChatName('§c红§r名'), '红名');
  assert.equal(cleanChatName('甲\u0007乙'), '甲 乙');
  assert.equal(cleanChatName('a   b'), 'a b');
});

test('清洗昵称：非字符串与空值都归零', () => {
  assert.equal(cleanChatName(undefined), '');
  assert.equal(cleanChatName(null), '');
  assert.equal(cleanChatName(42), '');
  assert.equal(cleanChatName('   '), '');
});

test('清洗昵称：按码点截到 16 字，不切坏代理对', () => {
  const long = '一二三四五六七八九十一二三四五六七';
  assert.equal(cleanChatName(long), '一二三四五六七八九十一二三四五六');
  // 表情是代理对：按码点算 1 个字，不能留下半个
  const emoji = '😀'.repeat(20);
  assert.equal(Array.from(cleanChatName(emoji)).length, 16);
  assert.equal(cleanChatName(emoji).includes('\uFFFD'), false);
});

test('取值：账号里有就用账号的', () => {
  assert.equal(pickChatName('小张', '老王'), '小张');
});

test('取值：账号里没有就沿用上次的昵称', () => {
  assert.equal(pickChatName('', '老王'), '老王');
  assert.equal(pickChatName(undefined, '老王'), '老王');
  assert.equal(pickChatName('  ', ' 老王 '), '老王');
});

test('取值：两边都没有就是空串，聊天页会回到起名门槛', () => {
  assert.equal(pickChatName(undefined, undefined), '');
  assert.equal(pickChatName('', ''), '');
});

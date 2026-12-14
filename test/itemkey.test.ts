// 改名物品的键与显示名：AE 网络里常用「改名的纸」代表一整套机器，
// 若 key 不带 NBT，这些行会在 map 里互相覆盖，App 只剩最后一条。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  itemKeyOf,
  renameTag,
  isRenamed,
  readRename,
  renameOfBase64,
  FLUID_DROP_NAME,
  ESSENTIA_NAME,
} from '../src/itementity.ts';

/** 造一个改名物品的 NBT 对象（1.7.10 的形状：{display:{Name:"..."}}） */
function renamed(name: string) {
  return { 'comp>': { 'comp>display': { 'str>Name': name } } };
}

/**
 * 造一份真实的 NBT 字节流（base64）：
 *   0A 00 00            根复合标签，无名
 *   0A 00 07 display    复合标签 display
 *   08 00 04 Name       UTF-8 字符串 Name
 *   00 05 机器名         长度 + 内容
 *   00                  复合标签结束
 *   00                  根结束
 */
function nbtBase64(text: string): string {
  const nameBytes = Array.from(new TextEncoder().encode(text));
  const bytes = [
    0x0a, 0x00, 0x00,
    0x0a, 0x00, 0x07, 0x64, 0x69, 0x73, 0x70, 0x6c, 0x61, 0x79,
    0x08, 0x00, 0x04, 0x4e, 0x61, 0x6d, 0x65,
    0x00, nameBytes.length, ...nameBytes,
    0x00,
    0x00,
  ];
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';
  let out = '';
  for (let i = 0; i < bytes.length; i += 3) {
    const b0 = bytes[i];
    const b1 = bytes[i + 1];
    const b2 = bytes[i + 2];
    out += chars[b0 >> 2];
    out += chars[((b0 & 3) << 4) | ((b1 ?? 0) >> 4)];
    out += b1 === undefined ? '=' : chars[((b1 & 15) << 2) | ((b2 ?? 0) >> 6)];
    out += b2 === undefined ? '=' : chars[b2 & 63];
  }
  return out;
}

test('改名物品的 key 带上改名值，互不覆盖', () => {
  const a = itemKeyOf('minecraft:paper', 0, nbtBase64('高压机器'));
  const b = itemKeyOf('minecraft:paper', 0, nbtBase64('低压机器'));
  assert.notEqual(a, b);
  assert.match(a, /#/);
});

test('同一个改名值得到同一个 key（增量帧能命中同一行）', () => {
  const a = itemKeyOf('minecraft:paper', 0, nbtBase64('高压机器'));
  const b = itemKeyOf('minecraft:paper', 0, nbtBase64('高压机器'));
  assert.equal(a, b);
});

test('未改名的普通物品仍按 name|meta 建键', () => {
  assert.equal(itemKeyOf('minecraft:paper', 0, null), 'minecraft:paper|0');
  assert.equal(itemKeyOf('minecraft:paper', 0, ''), 'minecraft:paper|0');
});

test('带 NBT 但不是改名时不拆行', () => {
  // 附魔剑：有 NBT 但没有 display.Name
  const enchanted = itemKeyOf('minecraft:diamond_sword', 0, nbtBase64(''));
  assert.equal(enchanted, 'minecraft:diamond_sword|0');
});

test('流体滴与源质仍按完整 NBT 建键', () => {
  assert.equal(itemKeyOf(FLUID_DROP_NAME, 0, 'AAA'), FLUID_DROP_NAME + '|0|AAA');
  assert.equal(itemKeyOf(ESSENTIA_NAME, 0, 'BBB'), ESSENTIA_NAME + '|0|BBB');
});

test('改名 NBT 的识别（对象形式）', () => {
  assert.equal(isRenamed(renameTag('机器')), true);
  assert.equal(isRenamed({ 'comp>': {} }), false);
  assert.equal(isRenamed(null), false);
  assert.equal(isRenamed({ 'comp>': { 'comp>display': { 'str>Name': '' } } }), false);
});

test('读出改名后的名字（对象形式）', () => {
  assert.equal(readRename(renameTag('高压机器')), '高压机器');
  assert.equal(readRename({ 'comp>': {} }), null);
  assert.equal(readRename(null), null);
});

test('从 base64 扫出改名值', () => {
  assert.equal(renameOfBase64(nbtBase64('高压机器')), '高压机器');
  assert.equal(renameOfBase64(nbtBase64('AE2 压印器')), 'AE2 压印器');
});

test('没有 display.Name 的 NBT 扫不出改名', () => {
  assert.equal(renameOfBase64(nbtBase64('')), null);
  assert.equal(renameOfBase64('not-base64!!'), null);
});

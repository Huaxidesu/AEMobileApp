import { test } from 'node:test';
import assert from 'node:assert/strict';
import { liteToWire, sanitizeFlag, sanitizeLiteMode } from '../src/craftopts.ts';

test('三态换算成协议里的整数', () => {
  assert.equal(liteToWire('auto'), -1);
  assert.equal(liteToWire('on'), 1);
  assert.equal(liteToWire('off'), 0);
});

test('存储值只在三态之内', () => {
  assert.equal(sanitizeLiteMode('auto'), 'auto');
  assert.equal(sanitizeLiteMode('on'), 'on');
  assert.equal(sanitizeLiteMode('off'), 'off');
});

test('旧值或脏值回落到跟随网络默认', () => {
  assert.equal(sanitizeLiteMode(undefined), 'auto');
  assert.equal(sanitizeLiteMode(null), 'auto');
  assert.equal(sanitizeLiteMode('随便写的'), 'auto');
  assert.equal(sanitizeLiteMode(2), 'auto');
});

test('直接存协议整数也能读回来', () => {
  assert.equal(sanitizeLiteMode(1), 'on');
  assert.equal(sanitizeLiteMode(0), 'off');
  assert.equal(sanitizeLiteMode(-1), 'auto');
});
test('布尔开关只有明确写 false 才算关', () => {
  assert.equal(sanitizeFlag(undefined, true), true);
  assert.equal(sanitizeFlag(null, true), true);
  assert.equal(sanitizeFlag('随便写的', true), true);
  assert.equal(sanitizeFlag(false, true), false);
  assert.equal(sanitizeFlag(true, true), true);
  assert.equal(sanitizeFlag(undefined, false), false);
  assert.equal(sanitizeFlag(true, false), true);
});

// 鉴权失败文案：把服务端的失败码翻成可执行的一句话。
//
// 这套文案的价值在于「把网络问题和密码问题分开」—— 2026-12-07 实际遇到的情况是
// 地址、端口、防火墙全部正常，绑定码却没被服务端接受，界面上却只报「无法连接服务器」。
import test from 'node:test';
import assert from 'node:assert/strict';
import { authFailText } from '../src/authmsg.ts';

test('AUTH_FAILED 的提示要同时给出「核对密码」和「重置绑定码」两条出路', () => {
  const text = authFailText('AUTH_FAILED');
  assert.match(text, /密码/);
  assert.match(text, /token reset/);
  // 不能把话说成网络问题，否则玩家会去查地址和防火墙
  assert.doesNotMatch(text, /连接|网络|防火墙/);
});

test('未知失败码也按 AUTH_FAILED 处理，不把原始码抛给玩家', () => {
  assert.equal(authFailText(undefined), authFailText('AUTH_FAILED'));
  assert.equal(authFailText('SOMETHING_NEW'), authFailText('AUTH_FAILED'));
});

test('时钟偏差要单独提示校准时间，而不是让玩家改密码', () => {
  const text = authFailText('CLOCK');
  assert.match(text, /时钟|时间/);
  assert.doesNotMatch(text, /token reset/);
});

test('封禁要提示等待，不要暗示密码错误', () => {
  const text = authFailText('BANNED');
  assert.match(text, /封禁/);
  assert.doesNotMatch(text, /token reset/);
});

test('游客两种失败各有措辞：未开放与名额已满不能混用', () => {
  const disabled = authFailText('GUEST_DISABLED');
  const full = authFailText('GUEST_FULL');
  assert.match(disabled, /没开放/);
  assert.match(full, /名额/);
  assert.notEqual(disabled, full);
});

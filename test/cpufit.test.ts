// CPU 匹配与下单失败提示。
//
// 两个真实问题：
//   1. 只按 storage >= needBytes 过滤，会把「其实装得下」的 CPU 也排掉 ——
//      AE2 的 getAvailableStorage 是「剩余可用字节」，而计划里的 bytesUsed 是
//      按当前库存算出的估算值，两者口径不同，直接比较经常误判成「装不下」；
//   2. 下单失败时服务端回的是英文原始异常，玩家看不懂，只能自己手动试 CPU。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { cpuFits, pickCpu, cpuStatusText } from '../src/cpufit.ts';

const cpu = (idx: number, storage: number, extra: any = {}) => ({
  idx,
  cpuName: 'CPU ' + idx,
  storage,
  parallelism: 1,
  item: null,
  remainingCount: 0,
  meta: 0,
  nbt: null,
  ...extra,
});

test('容量充足时判定为可用', () => {
  assert.equal(cpuFits(1000, 500), true);
});

test('容量刚好相等也算可用', () => {
  assert.equal(cpuFits(500, 500), true);
});

test('容量略小于估算值时不再一刀切判死（留出余量）', () => {
  // 估算值偏大是常态，差一成以内仍认为可以试
  assert.equal(cpuFits(460, 500), true);
});

test('容量明显不足时判定为装不下', () => {
  assert.equal(cpuFits(100, 500), false);
});

test('空闲 CPU 优先选容量最小的够用者，避免占掉大 CPU', () => {
  // 900 也能装下 500，且比 2000 / 100000 更小，应该选它
  const list = [cpu(0, 100000), cpu(1, 2000), cpu(2, 900)];
  const picked = pickCpu(list, 500, { item: 'a', meta: 0 });
  assert.equal(picked?.idx, 2);
});

test('全部装不下时返回 null', () => {
  assert.equal(pickCpu([cpu(0, 10)], 500, { item: 'a', meta: 0 }), null);
});

test('正在忙的 CPU 不参与自动分配', () => {
  const list = [cpu(0, 5000, { item: 'other', meta: 0 })];
  assert.equal(pickCpu(list, 500, { item: 'a', meta: 0 }), null);
});

test('同类型任务的 CPU 可以合并', () => {
  const list = [cpu(0, 5000, { item: 'a', meta: 0 })];
  assert.equal(pickCpu(list, 500, { item: 'a', meta: 0 })?.idx, 0);
});

test('下单失败的英文原文能翻成人话', () => {
  assert.match(cpuStatusText('cpu_too_small'), /容量/);
  assert.match(cpuStatusText('no_cpu'), /CPU/);
  assert.match(cpuStatusText('cpu_busy'), /忙/);
});

test('认不出的错误码原样保留，不吞掉信息', () => {
  assert.equal(cpuStatusText('Some unexpected thing'), 'Some unexpected thing');
});

test('Java 异常原文翻成人话，不把堆栈甩给玩家', () => {
  const raw = 'Cannot invoke "net.minecraft.world.WorldServer.func_72860_G()" because the return value of "net.minecraft.server.MinecraftServer.func_71218_a(int)" is null';
  const text = cpuStatusText(raw);
  assert.match(text, /服务端/);
  assert.equal(text.includes('Cannot invoke'), false);
  assert.equal(text.includes('func_72860_G'), false);
});

test('常见 Java 异常类型都被识别', () => {
  assert.match(cpuStatusText('java.lang.NullPointerException'), /服务端/);
  assert.match(cpuStatusText('java.lang.ClassCastException: foo'), /服务端/);
});

test('维度未就绪有专门提示', () => {
  assert.match(cpuStatusText('server_world_unavailable'), /维度/);
});

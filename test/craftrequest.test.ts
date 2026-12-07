import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildPlanParams, buildStartParams } from '../src/craftrequest.ts';

const mainnet = { dimid: 0, x: 12, y: 64, z: -30 };

test('计划参数带上主网坐标、目标与轻量开关', () => {
  const p = buildPlanParams({ mainnet }, { item: 'minecraft:stick', meta: 0, nbt: '', count: 6144, lite: 1 });
  assert.deepEqual(p, { dimid: 0, x: 12, y: 64, z: -30, item: 'minecraft:stick', meta: 0, nbt: '', count: 6144, lite: 1 });
});

test('没有主网坐标时不带这四个字段', () => {
  const p = buildPlanParams({}, { item: 'minecraft:stick', meta: 0, nbt: '', count: 1, lite: -1 });
  assert.equal('dimid' in p, false);
  assert.equal('x' in p, false);
  assert.deepEqual(Object.keys(p).sort(), ['count', 'item', 'lite', 'meta', 'nbt']);
});

test('下单参数带上 CPU、缺失开关与轻量开关', () => {
  const p = buildStartParams(
    { mainnet },
    { item: 'minecraft:stick', meta: 0, nbt: '', count: 4096, cpuId: 2, allowMissing: true, lite: 0 },
  );
  assert.equal(p.cpuId, 2);
  assert.equal(p.allowMissing, true);
  assert.equal(p.lite, 0);
  assert.equal(p.count, 4096);
  assert.equal(p.dimid, 0);
});

test('下单时缺省轻量开关按跟随网络默认', () => {
  const p = buildStartParams({}, { item: 'x', meta: 0, nbt: '', count: 1, cpuId: 0 });
  assert.equal(p.lite, -1);
  assert.equal(p.allowMissing, false);
});

test('nbt 缺省填空串，避免服务端收到 undefined', () => {
  const p = buildStartParams({}, { item: 'x', meta: 3, nbt: undefined as any, count: 1, cpuId: 0 });
  assert.equal(p.nbt, '');
  assert.equal(p.meta, 3);
});

// 图标 LRU 与解析实例的同步预填：已加载过的图标在列表重建/筛选时应直接可用，不先画占位。
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ByteLru, cachedItemIcon, cachedFluidIcon } from '../src/iconcache.ts';

test('字节 LRU 命中返回值并淘汰最久未用项', () => {
  const lru = new ByteLru(12);
  lru.set('a', '1111');
  lru.set('b', '22');
  assert.equal(lru.get('a'), '1111');
  lru.set('c', '33');
  assert.equal(lru.get('b'), undefined, 'b 最久未用，应被淘汰');
  assert.equal(lru.get('a'), '1111');
  assert.equal(lru.get('c'), '33');
});

test('已缓存的物品图标可直接读出；空串哨兵表示查过但没有图标', () => {
  const lru = new ByteLru(1024);
  assert.equal(cachedItemIcon(lru, 'gregtech:gt.metaitem.01', 2836), undefined);
  lru.set('gregtech:gt.metaitem.01:2836', 'QUJD');
  assert.deepEqual(cachedItemIcon(lru, 'gregtech:gt.metaitem.01', 2836), { icon: 'QUJD', tint: null });
  assert.equal(cachedItemIcon(lru, 'gregtech:gt.metaitem.01', 1), undefined, 'meta 必须参与键');
  lru.set('minecraft:stone:0', '');
  assert.deepEqual(cachedItemIcon(lru, 'minecraft:stone', 0), { icon: null, tint: null });
});

test('已缓存的流体图标按需恢复着色，灰度贴图用服务端颜色，烘色贴图不重复着色', () => {
  const lru = new ByteLru(1024);
  assert.equal(cachedFluidIcon(lru, 'water', '#336699'), undefined);
  lru.set('water', '1QUJD');
  assert.deepEqual(cachedFluidIcon(lru, 'water', '#336699'), { icon: 'QUJD', tint: '#336699' });
  assert.deepEqual(cachedFluidIcon(lru, 'WATER', '#336699'), { icon: 'QUJD', tint: '#336699' }, '流体名忽略大小写');
  lru.set('lava', '0Qkjs');
  assert.deepEqual(cachedFluidIcon(lru, 'lava', '#ff0000'), { icon: 'Qkjs', tint: null });
  lru.set('empty', '');
  assert.deepEqual(cachedFluidIcon(lru, 'empty', '#ff0000'), { icon: null, tint: null });
});

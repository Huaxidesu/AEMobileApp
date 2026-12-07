import { test } from 'node:test';
import assert from 'node:assert/strict';
import { parseDefaultLines, parseManifestUrls, splitList } from '../src/builddefaults.ts';

// 深空矩阵版的四条预置线路（2026-12-07 定稿）
const HOSTS = [
  'mc61.dafeimao.net',
  'mc62.dafeimao.net',
  'zhangjiakou.dafeimao.net',
  'chengdu.dafeimao.net',
];
const NAMES = ['ipv61', 'ipv62', '张家口', '成都'];
const PORTS = ['44444', '44444', '44444', '44444'];
// 只有二服在说明里提示「游戏端口 55555」
const TAGS = ['', '游戏端口 55555', '', ''];

test('四条线路按注入顺序解析', () => {
  const lines = parseDefaultLines(HOSTS, NAMES, PORTS, TAGS, '44444');
  assert.equal(lines.length, 4);
  assert.deepEqual(lines.map((l) => l.host), HOSTS);
  assert.deepEqual(lines.map((l) => l.name), NAMES);
});

test('四条线路端口都是 44444', () => {
  const lines = parseDefaultLines(HOSTS, NAMES, PORTS, TAGS, '44444');
  for (const l of lines) assert.equal(l.port, '44444');
});

test('只有二服带游戏端口提示，其余不串位', () => {
  const lines = parseDefaultLines(HOSTS, NAMES, PORTS, TAGS, '44444');
  assert.equal(lines[0].tag, undefined);
  assert.equal(lines[1].tag, '游戏端口 55555');
  assert.equal(lines[2].tag, undefined);
  assert.equal(lines[3].tag, undefined);
});

test('名称缺项时回退成主机名，不会出现空名字', () => {
  const lines = parseDefaultLines(HOSTS, ['ipv61'], PORTS, [], '44444');
  assert.equal(lines[0].name, 'ipv61');
  assert.equal(lines[1].name, 'mc62.dafeimao.net');
  assert.equal(lines[3].name, 'chengdu.dafeimao.net');
});

test('端口缺项时用默认端口', () => {
  const lines = parseDefaultLines(['a.example'], [], [], [], '44445');
  assert.equal(lines[0].port, '44445');
});

test('IPv6 字面量自动补 IPv6 线说明', () => {
  const lines = parseDefaultLines(['2001:db8::1'], [], [], [], '44444');
  assert.equal(lines[0].tag, 'IPv6 线');
});

test('空主机位被丢弃，不会留下只有名字的空白行', () => {
  const lines = parseDefaultLines(['a.example', '', 'c.example'], ['甲', '乙', '丙'], [], [], '44444');
  assert.equal(lines.length, 2);
  assert.deepEqual(lines.map((l) => l.name), ['甲', '丙']);
});

test('完全不注入时没有内置线路（公开版行为）', () => {
  assert.deepEqual(parseDefaultLines([], [], [], [], '44444'), []);
});

test('逗号串解析会去空白', () => {
  assert.deepEqual(splitList(' a , b ,, c '), ['a', 'b', '', 'c']);
  assert.deepEqual(splitList(undefined), []);
  assert.deepEqual(splitList(''), []);
});

// ---- 图标源 ----

const GITEE = 'https://gitee.com/huaxixinaya/GTNH290update/raw/main/ae/version.json';
const DAIM = 'https://git.dafeimao.net/dsmnh/GTNH290update/raw/branch/main/ae/version.json';

test('默认图标源 Gitee 排第一，dafeimao 备用排第二', () => {
  const urls = parseManifestUrls(GITEE, DAIM);
  assert.deepEqual(urls, [GITEE, DAIM]);
});

test('备用源与主源相同时不重复', () => {
  assert.deepEqual(parseManifestUrls(GITEE, GITEE), [GITEE]);
  assert.deepEqual(parseManifestUrls(GITEE, ` ${GITEE} , ${DAIM}`), [GITEE, DAIM]);
});

test('公开版没有主源时不返回任何地址', () => {
  assert.deepEqual(parseManifestUrls('', DAIM), []);
});

test('多个备用源保持注入顺序', () => {
  const a = 'https://a.example/ae/version.json';
  const b = 'https://b.example/ae/version.json';
  assert.deepEqual(parseManifestUrls(GITEE, `${DAIM},${a},${b}`), [GITEE, DAIM, a, b]);
});

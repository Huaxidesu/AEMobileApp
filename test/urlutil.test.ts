import { test } from 'node:test';
import assert from 'node:assert/strict';
import { normalizeRepoUrl } from '../src/urlutil.ts';

test('Gitea 网页地址换成 raw', () => {
  assert.equal(
    normalizeRepoUrl('https://git.example.com/owner/repo/src/branch/main/ae', 'version.json'),
    'https://git.example.com/owner/repo/raw/branch/main/ae/version.json',
  );
});

test('Gitee 网页地址换成 raw', () => {
  assert.equal(
    normalizeRepoUrl('https://gitee.com/owner/repo/blob/main/ae', 'version.json'),
    'https://gitee.com/owner/repo/raw/main/ae/version.json',
  );
  assert.equal(
    normalizeRepoUrl('https://gitee.com/owner/repo/blob/main/ae/version.json', 'version.json'),
    'https://gitee.com/owner/repo/raw/main/ae/version.json',
  );
});

test('仓库根地址补上文件名', () => {
  assert.equal(
    normalizeRepoUrl('https://gitee.com/owner/repo', 'version.json'),
    'https://gitee.com/owner/repo/version.json',
  );
});

test('已经是 raw 直链时保持原样', () => {
  const url = 'https://gitee.com/owner/repo/raw/main/ae/version.json';
  assert.equal(normalizeRepoUrl(url, 'version.json'), url);
});

test('去掉结尾斜杠', () => {
  assert.equal(
    normalizeRepoUrl('https://gitee.com/owner/repo/raw/main/ae/', 'version.json'),
    'https://gitee.com/owner/repo/raw/main/ae/version.json',
  );
});

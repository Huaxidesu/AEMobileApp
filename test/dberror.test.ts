// 打开图标库失败时的错误分类。
//
// 这类错误只在原生层出现（expo-sqlite 按文件名复用连接、关闭又是异步的），
// Node 里跑不到真实竞态，所以这里只测「哪些消息算瞬时错误」这一层判断。
import test from 'node:test';
import assert from 'node:assert/strict';
import { isTransientDbError } from '../src/dberror.ts';

test('Access to closed resource 判为瞬时错误', () => {
  assert.equal(
    isTransientDbError("Call to function 'NativeDatabase.initAsync' has been rejected.\n"
      + '→ Caused by: Access to closed resource'),
    true,
  );
  assert.equal(isTransientDbError('ERR_ACCESS_CLOSED_RESOURCE'), true);
  assert.equal(isTransientDbError('access to closed resource'), true);
});

test('其它错误不判为瞬时错误', () => {
  assert.equal(isTransientDbError('no such table: item_panel'), false);
  assert.equal(isTransientDbError('物品库行数不符：1 != 2'), false);
  assert.equal(isTransientDbError(''), false);
  assert.equal(isTransientDbError('database is locked'), false);
});

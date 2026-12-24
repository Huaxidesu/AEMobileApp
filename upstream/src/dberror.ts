// 打开图标库失败的错误分类
//
// expo-sqlite 在原生层按**文件名**复用数据库连接（SQLiteModule 的 cachedDatabase），
// 而关闭连接是异步的：`closeAsync()` 发出后并不会立刻完成。
// 若此时紧接着用同一个文件名再打开，原生层会把正在关闭的那个句柄交回来，
// 随后的初始化就报 `ERR_ACCESS_CLOSED_RESOURCE`（"Access to closed resource"）。
//
// 这类错误属于瞬时竞态：等上一个关闭真正完成、再重开一次就能恢复，
// 不该让用户看到失败页。

/** 是否是「连接已被关闭」这类瞬时错误，可以隔一小段时间重开 */
export function isTransientDbError(message: string): boolean {
  const m = (message || '').toLowerCase();
  return m.includes('err_access_closed_resource') || m.includes('access to closed resource');
}

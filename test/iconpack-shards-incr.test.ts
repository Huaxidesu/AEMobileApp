// 增量更新校验：只并入变动分片后，库内容必须与「整库重新拼装」完全一致。
//
// 这条测试复现 App 的增量路径：按分片键先删旧行、再整片插入。
// 若删行或插行写错（比如漏掉 shard 列、键对不上），行数或内容就会与整库拼装不一致。
//
// 需要 Node 22+（node:sqlite）与系统 Python 3（调用打包器）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'fflate';

const REPO = resolve(import.meta.dirname, '..', '..');
const PACKER = join(REPO, 'AEMobileIcoOutput', 'pack_icons.py');
const COLUMNS = 'item_name, item_id, item_meta, has_nbt, dname, icon';
const CREATE = 'CREATE TABLE item_panel (id INT, item_name NUM, item_id NUM, item_meta NUM, '
  + 'has_nbt NUM, dname NUM, icon NUM, shard TEXT)';

/** 造一个小的 items.db：三个 modid，行数足够触发多片（用极小的 shard-size） */
function makeSourceDb(path: string): void {
  const db = new DatabaseSync(path);
  db.exec(
    'CREATE TABLE item_panel (id INT, item_name NUM, item_id NUM, item_meta NUM, '
    + 'has_nbt NUM, dname NUM, icon NUM)',
  );
  db.exec('CREATE INDEX idx_item ON item_panel(item_name, item_meta)');
  const insert = db.prepare('insert into item_panel (' + COLUMNS + ') values (?,?,?,?,?,?)');
  for (const mod of ['gregtech', 'minecraft', 'chisel']) {
    for (let i = 0; i < 40; i++) {
      const icon = new Uint8Array(200).fill((i * 7 + mod.length) % 256);
      insert.run(mod + ':item' + i, 0, i, 0, mod + ' 名字 ' + i, icon);
    }
  }
  db.close();
}

/** 把一批分片并入目标库：按分片键先删旧行，再整片插入（与 App 的 mergeBatch 同序） */
function mergeShards(
  db: DatabaseSync,
  outDir: string,
  workDir: string,
  list: any[],
  prefix: string,
): void {
  for (const s of list) {
    const raw = gunzipSync(new Uint8Array(readFileSync(join(outDir, s.file))));
    const shardPath = join(workDir, prefix + s.key + '.db');
    writeFileSync(shardPath, raw);
    // ATTACH 必须在事务之外完成：SQLite 不允许在事务中挂库
    db.exec("ATTACH DATABASE '" + shardPath.split('\\').join('/') + "' AS src");
    try {
      db.exec('BEGIN');
      try {
        db.prepare('delete from item_panel where shard = ?').run(s.key);
        db.exec(
          'insert into item_panel (' + COLUMNS + ', shard) select ' + COLUMNS
          + ', shard from src.item_panel',
        );
        db.exec('COMMIT');
      } catch (e) {
        db.exec('ROLLBACK');
        throw e;
      }
    } finally {
      db.exec('DETACH DATABASE src');
    }
  }
}

test('增量更新只并入变动分片，结果与整库重新拼装一致', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iconpack-incr-'));
  try {
    const items = join(dir, 'items.db');
    const out = join(dir, 'ae');
    makeSourceDb(items);

    const pack = () =>
      execFileSync(
        'python',
        [PACKER, '--items', items, '--fluids', join(dir, 'none.db'),
         '--essentia', join(dir, 'none.db'), '--out', out, '--mode', 'sharded',
         '--shard-size', '12000', '--version', '2026.12.07-test'],
        { stdio: 'pipe' },
      );

    pack();
    const first = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8'));

    const live = join(dir, 'live.db');
    const db = new DatabaseSync(live);
    db.exec('PRAGMA journal_mode = OFF');
    db.exec(CREATE);
    mergeShards(db, out, dir, first.items.shards, 'live-');
    const before = db.prepare('select count(*) as c from item_panel').get() as { c: number };
    assert.equal(before.c, first.items.rows, '首次拼装行数应等于清单');

    // 只改一个物品的名字，重新打包
    const src = new DatabaseSync(items);
    src.prepare('update item_panel set dname = ? where item_name = ?').run('改名', 'minecraft:item0');
    src.close();
    pack();
    const second = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8'));

    const firstSha = new Map<string, string>(
      (first.items.shards as any[]).map((s) => [s.key, s.sha256]),
    );
    const changed = (second.items.shards as any[]).filter((s) => firstSha.get(s.key) !== s.sha256);
    assert.ok(changed.length >= 1, '应至少有一个分片发生变化');
    assert.ok(changed.length <= 2, '只改一个物品不应波及 ' + changed.length + ' 个分片');

    mergeShards(db, out, dir, changed, 'live-');
    const after = db.prepare('select count(*) as c from item_panel').get() as { c: number };
    assert.equal(after.c, second.items.rows, '增量合并后行数必须等于新清单');

    // 与「从头拼装整库」逐行比对
    const fresh = new DatabaseSync(join(dir, 'fresh.db'));
    fresh.exec('PRAGMA journal_mode = OFF');
    fresh.exec(CREATE);
    mergeShards(fresh, out, dir, second.items.shards, 'fresh-');
    const a = db
      .prepare('select ' + COLUMNS + ' from item_panel order by item_name, item_meta')
      .all() as any[];
    const b = fresh
      .prepare('select ' + COLUMNS + ' from item_panel order by item_name, item_meta')
      .all() as any[];
    db.close();
    fresh.close();
    assert.equal(a.length, b.length, '增量结果与整库拼装的行数必须一致');
    for (let i = 0; i < a.length; i++) {
      assert.equal(a[i].item_name, b[i].item_name);
      assert.equal(a[i].item_meta, b[i].item_meta);
      assert.equal(a[i].dname, b[i].dname, '增量结果的名字应与整库一致：' + a[i].item_name);
      assert.deepEqual(
        new Uint8Array(a[i].icon as Uint8Array),
        new Uint8Array(b[i].icon as Uint8Array),
        '增量与整库的图标字节不一致：' + a[i].item_name + ':' + a[i].item_meta,
      );
    }
  } finally {
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // 交给系统临时目录清理
    }
  }
});

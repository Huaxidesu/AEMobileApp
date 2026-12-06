// 散文件（分片）模式的端到端校验：打包器的产物能不能被原样拼回整库。
//
// 这里刻意用 node:sqlite 复现 App 的合并步骤（建表 + 逐片 ATTACH + 插入 + 建索引），
// 因为 App 侧的 expo-sqlite 在 Node 里跑不起来。两者 SQL 完全一致，
// 因此这条测试能挡住「分片切错 / 清单字段不对 / 合并后行数或内容不一致」这三类问题。
//
// 需要 Node 22+（node:sqlite）与系统 Python 3（调用打包器）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, existsSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { gunzipSync } from 'fflate';

const REPO = resolve(import.meta.dirname, '..', '..');
const PACKER = join(REPO, 'AEMobileIcoOutput', 'pack_icons.py');

const COLUMNS = 'item_name, item_id, item_meta, has_nbt, dname, icon';

/** 造一个小的 items.db：三个 modid，行数足够触发多桶（用极小的 shard-size） */
function makeSourceDb(path: string): void {
  const db = new DatabaseSync(path);
  db.exec(
    'CREATE TABLE item_panel (id INT, item_name NUM, item_id NUM, item_meta NUM, '
    + 'has_nbt NUM, dname NUM, icon NUM)',
  );
  db.exec('CREATE INDEX idx_item ON item_panel(item_name, item_meta)');
  const insert = db.prepare(
    `insert into item_panel (${COLUMNS}) values (?,?,?,?,?,?)`,
  );
  const mods = ['gregtech', 'minecraft', 'chisel'];
  for (const mod of mods) {
    for (let i = 0; i < 40; i++) {
      // 每行 200 字节的伪图标，保证大小可预测
      const icon = new Uint8Array(200).fill((i * 7 + mod.length) % 256);
      insert.run(`${mod}:item${i}`, 0, i, 0, `${mod} 名字 ${i}`, icon);
    }
  }
  db.close();
}

function makeFluidDb(path: string): void {
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE fluid_container (id integer primary key, fluid_name string)');
  db.prepare('insert into fluid_container (fluid_name) values (?)').run('水');
  db.close();
}

function makeEssentiaDb(path: string): void {
  const db = new DatabaseSync(path);
  db.exec('CREATE TABLE aspect (id integer primary key, tag string)');
  db.prepare('insert into aspect (tag) values (?)').run('aer');
  db.close();
}

test('打包器产出的分片能拼回与整库内容完全一致的库', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iconpack-shard-'));
  try {
    const items = join(dir, 'items.db');
    const fluids = join(dir, 'fluids.db');
    const essentia = join(dir, 'essentia.db');
    const out = join(dir, 'ae');
    makeSourceDb(items);
    makeFluidDb(fluids);
    makeEssentiaDb(essentia);

    execFileSync(
      'python',
      [
        PACKER,
        '--items', items,
        '--fluids', fluids,
        '--essentia', essentia,
        '--out', out,
        '--mode', 'sharded',
        // 12KB 一片：上面每行约 200 字节图标，40 行约 8KB，正好切成两片
        '--shard-size', '12000',
        '--version', '2026.12.07-test',
      ],
      { stdio: 'pipe' },
    );

    const manifest = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8'));
    assert.equal(manifest.schema, 3, '散文件模式清单 schema 应为 3');
    assert.equal(manifest.mode, 'sharded');
    const shards = manifest.items.shards as any[];
    assert.ok(shards.length >= 3, `应至少切出 3 片，实际 ${shards.length}`);
    assert.equal(manifest.items.shardCount, shards.length);

    // 分片键唯一、每片文件存在
    const keys = new Set(shards.map((s) => s.key));
    assert.equal(keys.size, shards.length, '分片键必须唯一');
    for (const s of shards) {
      assert.ok(existsSync(join(out, s.file)), `缺少分片文件 ${s.file}`);
      assert.ok(s.size <= 12000, `分片 ${s.key} 超过上限：${s.size}`);
    }

    // 按 App 的做法合并
    const merged = join(dir, 'merged.db');
    const db = new DatabaseSync(merged);
    db.exec('PRAGMA journal_mode = OFF');
    db.exec(
      'CREATE TABLE item_panel (id INT, item_name NUM, item_id NUM, item_meta NUM, '
      + 'has_nbt NUM, dname NUM, icon NUM, shard TEXT)',
    );
    for (const s of shards) {
      const gz = new Uint8Array(readFileSync(join(out, s.file)));
      const raw = gunzipSync(gz);
      const shardPath = join(dir, s.key + '.db');
      // node:sqlite 不能从内存打开，先落盘
      writeFileSync(shardPath, raw);
      db.exec(`ATTACH DATABASE '${shardPath.replace(/\\/g, '/')}' AS src`);
      try {
        db.exec(
          `insert into item_panel (${COLUMNS}, shard) select ${COLUMNS}, shard from src.item_panel`,
        );
      } finally {
        db.exec('DETACH DATABASE src');
      }
    }
    db.exec('CREATE INDEX idx_item ON item_panel(item_name, item_meta)');
    db.exec('CREATE INDEX idx_item_dname ON item_panel(item_name, item_meta, dname)');
    const total = db.prepare('select count(*) as c from item_panel').get() as { c: number };
    assert.equal(total.c, manifest.items.rows, '合并后行数必须等于清单里的 rows');

    // 逐行比对内容
    const src = new DatabaseSync(items);
    const rows = src.prepare(`select ${COLUMNS} from item_panel order by item_name, item_meta`).all() as any[];
    const mergedRows = db
      .prepare(`select ${COLUMNS} from item_panel order by item_name, item_meta`)
      .all() as any[];
    src.close();
    db.close();
    assert.equal(mergedRows.length, rows.length);
    for (let i = 0; i < rows.length; i++) {
      assert.equal(mergedRows[i].item_name, rows[i].item_name);
      assert.equal(mergedRows[i].item_meta, rows[i].item_meta);
      assert.equal(mergedRows[i].dname, rows[i].dname);
      assert.deepEqual(
        new Uint8Array(mergedRows[i].icon as Uint8Array),
        new Uint8Array(rows[i].icon as Uint8Array),
        `图标字节不一致：${rows[i].item_name}:${rows[i].item_meta}`,
      );
    }
  } finally {
    // Windows 上 sqlite 句柄释放有延迟，清理失败不影响结论
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // 交给系统临时目录清理
    }
  }
});

test('分片按内容寻址：内容不变时文件名与清单不变，改了内容只换掉受影响的分片', () => {
  const dir = mkdtempSync(join(tmpdir(), 'iconpack-stable-'));
  try {
    const items = join(dir, 'items.db');
    const out = join(dir, 'ae');
    makeSourceDb(items);

    const run = () =>
      execFileSync(
        'python',
        [PACKER, '--items', items, '--fluids', join(dir, 'none.db'),
         '--essentia', join(dir, 'none.db'), '--out', out, '--mode', 'sharded',
         '--shard-size', '12000', '--version', '2026.12.07-test'],
        { stdio: 'pipe' },
      );

    run();
    const first = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8'));
    const firstFiles = new Map<string, string>(
      (first.items.shards as any[]).map((s) => [s.key, s.file]),
    );

    // 同一份库再打一次：清单指纹必须完全一致（否则每次打包都会重下全部）
    run();
    const second = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8'));
    assert.equal(second.items.sha256, first.items.sha256, '同一份库重复打包的指纹必须相同');

    // 只改一个物品的名字：应只影响它所在的那一片
    const db = new DatabaseSync(items);
    db.prepare('update item_panel set dname = ? where item_name = ?').run('改名', 'minecraft:item0');
    db.close();
    run();
    const third = JSON.parse(readFileSync(join(out, 'version.json'), 'utf8'));
    assert.notEqual(third.items.sha256, first.items.sha256, '内容变了指纹必须变');
    const thirdFiles = new Map<string, string>(
      (third.items.shards as any[]).map((s) => [s.key, s.file]),
    );
    let changed = 0;
    for (const [key, file] of thirdFiles) {
      if (firstFiles.get(key) !== file) changed++;
    }
    assert.ok(changed >= 1, '改动应至少换掉一个分片文件');
    assert.ok(
      changed <= 2,
      `只改一个物品不应波及 ${changed} 个分片（散文件模式的意义就是增量小）`,
    );
  } finally {
    // Windows 上 sqlite 句柄释放有延迟，清理失败不影响结论
    try {
      rmSync(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
    } catch {
      // 交给系统临时目录清理
    }
  }
});

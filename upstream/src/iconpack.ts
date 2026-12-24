// 图标库在线更新：从自建 Gitea 拉 version.json，比对 sha256，下载后校验并切换数据库。
// 数据库文件统一放 expo-sqlite 的目录（documentDirectory/SQLite），按 hash 命名，切换时无需重启 App。
import * as FileSystem from 'expo-file-system';
import * as SecureStore from 'expo-secure-store';
import { Asset } from 'expo-asset';
import { openDatabaseAsync } from 'expo-sqlite';
import { gunzipSync } from 'fflate';
import { Buffer } from 'buffer';
import { isValidHttpUrl, normalizeRepoUrl } from './urlutil';
import { parseManifestUrls } from './builddefaults';

/** 内置图标包（编译期嵌入，默认空）。见 src/bundled.ts 与 tools/embed_pack.py */
import { BUNDLED_PACKS } from './bundled';

/** 没有默认更新源：服主自己搭一个，玩家在设置里填，或从配置包导入 */
export const DEFAULT_MANIFEST_URL = process.env.EXPO_PUBLIC_ICON_MANIFEST_URL || '';

/**
 * 默认源 + 备用源，去重保序（备用地址由构建期注入）。
 *
 * 定制包把图标库放在国内镜像上，镜像偶发不可达时不至于让「检查更新」直接失败；
 * 主源取不到清单时按顺序试这些地址，第一个通的就成为本次实际使用的源。
 */
export function defaultManifestUrls(): string[] {
  return parseManifestUrls(
    DEFAULT_MANIFEST_URL,
    process.env.EXPO_PUBLIC_ICON_MANIFEST_FALLBACKS || '',
  );
}

const DB_DIR_URI = `${FileSystem.documentDirectory}SQLite/`;
/** ATTACH 要真实路径，不能带 file://（FileSystem.documentDirectory 是 URI） */
const DB_DIR_FS = DB_DIR_URI.startsWith('file://') ? DB_DIR_URI.slice(7) : DB_DIR_URI;
const DB_DIR = DB_DIR_URI;
const TMP_FILE = `${FileSystem.cacheDirectory}iconpack.download`;

const KEY_ACTIVE = 'icons.active_db';
const KEY_META = 'icons.meta';
const KEY_URL = 'icons.manifest_url';
/** 辅助库的当前文件名 / 元信息（items 沿用上面的旧键，保持老用户平滑升级） */
const auxKey = (kind: PackKind, what: 'name' | 'meta') => `pack.${kind}.${what}`;

/**
 * 把用户填的地址规范成 version.json 的直链。
 * 常见输入是 Gitea 的网页地址 `.../src/branch/main/ae`，需要换成 `.../raw/branch/main/ae`；
 * 目录地址补上 `version.json`，已经是 .json 的原样使用。
 */
export function normalizeManifestUrl(input: string): string {
  return normalizeRepoUrl(input, 'version.json') || '';
}

export function isValidManifestUrl(url: string): boolean {
  return isValidHttpUrl(url);
}

/** 三个库：物品（主库）/ 流体 / 源质 */
export type PackKind = 'items' | 'fluids' | 'essentia';
export const PACK_KINDS: PackKind[] = ['items', 'fluids', 'essentia'];

export const PACK_LABEL: Record<PackKind, string> = {
  items: '物品',
  fluids: '流体',
  essentia: '源质',
};

export interface IconPackInfo {
  version: string;
  sha256: string;
  size?: number;
  file?: string;
  rows?: number;
  keys?: number;
  fluids?: number;
  gzFile?: string;
  gzSize?: number;
  /** schema 3（散文件模式）：分片清单，见 ShardInfo */
  shards?: ShardInfo[];
  shardCount?: number;
  shardSize?: number;
  shardBytes?: number;
}

/** 散文件模式下的一个分片（每个分片是一个 gz 压缩的小 sqlite 库） */
export interface ShardInfo {
  /** 稳定键，形如 gregtech-3；App 用它判断本地已有哪一片 */
  key: string;
  modid: string;
  /** 相对清单地址的路径，如 icons/shards/gregtech-3-a1b2c3d4e5f6.db.gz */
  file: string;
  /** gz 文件内容的 sha256 */
  sha256: string;
  size: number;
  rawSize: number;
  rows: number;
}

export interface RemoteManifest {
  schema: number;
  updated: string;
  note?: string;
  /** 打包模式：sharded = 散文件，single = 整包；缺省按 schema 推断 */
  mode?: 'sharded' | 'single';
  /** schema 2：三个库各一段 */
  items?: IconPackInfo;
  fluids?: IconPackInfo;
  essentia?: IconPackInfo;
  /** 旧清单（schema 1）里物品库叫 icons；现在作为 items 的别名 */
  icons?: IconPackInfo;
}

/** 这份清单是不是散文件模式（物品库走分片下载与本地合并） */
export function isSharded(manifest: RemoteManifest): boolean {
  const items = packInfo(manifest, 'items');
  return !!items?.shards?.length;
}

/** 取某个库在清单里的条目（旧清单只有 icons，作为 items 使用） */
export function packInfo(manifest: RemoteManifest, kind: PackKind): IconPackInfo | null {
  const info = (manifest as any)[kind] as IconPackInfo | undefined;
  if (info?.sha256) return info;
  if (kind === 'items' && manifest.icons?.sha256) return manifest.icons;
  return null;
}

export interface InstalledInfo {
  /** null = 用的内置库 */
  version: string | null;
  sha256: string | null;
  size: number | null;
  dbName: string;
}

// ---- 当前生效的库 / 清单地址 ----

/**
 * 更新源的进程内镜像。expo-secure-store 只有异步删除接口，
 * 靠这层缓存保证「恢复默认」之后读到的值立刻是默认值。
 */
let manifestUrlCache: string | null | undefined;

export function getManifestUrl(): string {
  if (manifestUrlCache === undefined) manifestUrlCache = SecureStore.getItem(KEY_URL);
  return manifestUrlCache || DEFAULT_MANIFEST_URL;
}

/** 是否在用自定义更新源（否则走默认源） */
export function isCustomManifestUrl(): boolean {
  return !!getManifestUrlCacheRaw();
}

function getManifestUrlCacheRaw(): string | null {
  if (manifestUrlCache === undefined) manifestUrlCache = SecureStore.getItem(KEY_URL);
  return manifestUrlCache;
}

/** 保存自定义更新源；传空串恢复默认。返回实际生效的地址（已规范化）。 */
export function setManifestUrl(input: string): string {
  const url = input.trim() ? normalizeManifestUrl(input) : '';
  // 填的就是默认源时按"未自定义"处理，避免"恢复默认"按钮无意义地亮着
  if (!url || url === DEFAULT_MANIFEST_URL) {
    manifestUrlCache = null;
    SecureStore.deleteItemAsync(KEY_URL).catch(() => undefined);
    return DEFAULT_MANIFEST_URL;
  }
  manifestUrlCache = url;
  SecureStore.setItem(KEY_URL, url);
  return url;
}

/** 内置包的文件名（没内置就是 null） */
export function builtinName(kind: PackKind): string | null {
  return BUNDLED_PACKS[kind] ? `${kind}.db` : null;
}

/** 当前生效的库文件名；没装过返回 null（items 为 null 表示 App 还没法用） */
export function getActiveName(kind: PackKind): string | null {
  const stored =
    kind === 'items' ? SecureStore.getItem(KEY_ACTIVE) : SecureStore.getItem(auxKey(kind, 'name'));
  if (stored) return stored;
  return builtinName(kind);
}

/** 物品库当前生效的文件名（App.tsx 的 SQLiteProvider 用它）；null = 还没装 */
export function getActiveDb(): string | null {
  return getActiveName('items');
}

/** 辅助库的「版本签名」，用于让 SQLiteProvider 在辅助库变化时重挂 */
export function getAuxSignature(): string {
  return PACK_KINDS.filter((k) => k !== 'items')
    .map((k) => getActiveName(k) ?? '-')
    .join('|');
}

export function getInstalledInfoFor(kind: PackKind): InstalledInfo {
  const dbName = getActiveName(kind);
  if (!dbName) return { version: null, sha256: null, size: null, dbName: '' };
  try {
    const raw =
      kind === 'items' ? SecureStore.getItem(KEY_META) : SecureStore.getItem(auxKey(kind, 'meta'));
    const meta = JSON.parse(raw || 'null');
    return {
      version: meta?.version ?? null,
      sha256: meta?.sha256 ?? null,
      size: meta?.size ?? null,
      dbName,
    };
  } catch {
    return { version: null, sha256: null, size: null, dbName };
  }
}

/** 物品库的安装信息（设置页的主显示项） */
export function getInstalledInfo(): InstalledInfo {
  return getInstalledInfoFor('items');
}

// 切换即时生效：App.tsx 订阅这里，改完直接换 SQLiteProvider 的 key
const dbListeners = new Set<() => void>();
/** 装多个库时先不通知，等全部装完再通知一次 —— 否则装到一半就重挂 Provider，
 *  SQLiteProvider 会去开一个还在写文件的库，界面黑屏 */
let notifySuppressed = 0;

export function subscribeActiveDb(fn: () => void): () => void {
  dbListeners.add(fn);
  return () => dbListeners.delete(fn);
}

function setActiveName(
  kind: PackKind,
  name: string | null,
  meta?: { version: string; sha256: string; size: number } | null,
) {
  const builtin = builtinName(kind);
  const nameKey = kind === 'items' ? KEY_ACTIVE : auxKey(kind, 'name');
  const metaKey = kind === 'items' ? KEY_META : auxKey(kind, 'meta');
  if (name && name === builtin) {
    // 写回内置库名而不是删除：SecureStore 没有同步删除接口，删除后紧跟的读取会读到旧值
    SecureStore.setItem(nameKey, builtin);
    SecureStore.deleteItemAsync(metaKey).catch(() => undefined);
  } else if (name) {
    SecureStore.setItem(nameKey, name);
    if (meta) SecureStore.setItem(metaKey, JSON.stringify(meta));
  } else {
    // 没有内置包：清掉记录（读的时候会回落到内置，没有内置就是 null）
    SecureStore.setItem(nameKey, '');
    SecureStore.deleteItemAsync(metaKey).catch(() => undefined);
  }
  if (!notifySuppressed) dbListeners.forEach((fn) => fn());
}

/** 兼容旧调用：切换物品库 */
function setActiveDb(name: string, meta?: { version: string; sha256: string; size: number } | null) {
  setActiveName('items', name, meta);
}

/** 卸载某个库的在线包，回到内置（没有内置就是空） */
export function restoreBuiltin(kind: PackKind = 'items'): void {
  setActiveName(kind, builtinName(kind));
}

/** 三个库全部回到内置 */
export function restoreAllBuiltin(): void {
  for (const kind of PACK_KINDS) setActiveName(kind, builtinName(kind));
}

/**
 * 启动时把内置包落到 SQLite 目录（编译时嵌入了才有），
 * 再确认当前生效的文件都存在，缺失的回退到内置。
 * 返回物品库文件名；null 表示这台机器上还没有任何物品库 → App 要进「首次配置」。
 */
export async function resolveActiveDb(): Promise<string | null> {
  await materializeBundledPacks();
  for (const kind of PACK_KINDS) {
    const name = getActiveName(kind);
    if (!name) continue;
    const info = await FileSystem.getInfoAsync(`${DB_DIR}${name}`);
    if (!info.exists) {
      setActiveName(kind, builtinName(kind));
      // 回落到内置库：但内置包可能因为「之前用的是在线包」被跳过了解压，这里补一次
      if (name !== builtinName(kind)) await materializeBundledPacks(kind, true);
    }
  }
  return getActiveDb();
}

/**
 * 把编译期内置的包复制到 SQLite 目录（幂等）。
 *
 * 2026-10-29 修：以前每次启动都无条件 `Asset.downloadAsync()` 一遍内置包 ——
 * 内置物品库 194MB，实测这一句占用 **895ms**（整个启动才 1s）。
 * 现在两道短路：
 *   ① 当前用的是在线包 → 内置包根本不会被打开，直接跳过；
 *   ② 落地过的内置包 sha 记在 SecureStore 里，sha 没变且文件在 → 跳过。
 * 只有「首次安装」和「APK 换了内置库」才真的去解压。
 */
async function materializeBundledPacks(only?: PackKind, force = false): Promise<void> {
  if (!PACK_KINDS.some((k) => BUNDLED_PACKS[k])) return;
  try {
    await FileSystem.makeDirectoryAsync(DB_DIR, { intermediates: true });
  } catch {
    // 已存在
  }
  for (const kind of PACK_KINDS) {
    if (only && kind !== only) continue;
    const pack = BUNDLED_PACKS[kind];
    if (!pack) continue;
    const target = `${DB_DIR}${kind}.db`;
    // 键里带 v2：v1 的标记有「按大小跳过复制」的 bug，可能记着一个其实没落地的 sha，
    // 换键名让所有老标记失效，强制重新落地一次
    const markKey = `pack.v2.bundled.${kind}.sha`;
    try {
      if (!force) {
        // ① 用的是在线包，内置包用不上
        const active = getActiveName(kind);
        if (active && active !== builtinName(kind)) continue;
        // ② 同一个内置包已经落地过
        if (SecureStore.getItem(markKey) === pack.sha256) {
          const info = await FileSystem.getInfoAsync(target);
          if (info.exists) continue;
        }
      }
      const asset = Asset.fromModule(pack.asset);
      await asset.downloadAsync();
      const src = asset.localUri;
      if (!src) continue;
      // 走到这里说明「内置包的 sha 和上次落地的不一样」，必须复制。
      // 以前还比了一次文件大小，结果 size 恰好相同的更新被跳过、标记却写成了新的，
      // 设备上就永远留着旧库（2026-10-29 实测：fluids.db 新旧都是 2007040 字节）。
      await FileSystem.copyAsync({ from: src, to: target });
      SecureStore.setItem(markKey, pack.sha256);
    } catch {
      // 复制失败就当没有内置包
    }
  }
}

/** 辅助库实际要挂载的绝对路径（真实路径，不带 file://）；没有就返回 null */
export function auxDbPath(kind: PackKind): string | null {
  const name = getActiveName(kind);
  return name ? `${DB_DIR_FS}${name}` : null;
}

// ---- 远端清单 ----

/** 实际取到清单的源。分片与整包都从它下载，避免清单可用而下载地址不可达 */
let resolvedBase: string | null = null;

/**
 * 本次实际可用的下载基址：默认取生效地址，但用过备用源时以备用源为准。
 *
 * 备用源与主源的目录结构相同（都是 `.../ae/version.json`），
 * 因此清单从哪来，文件就从哪下，不会出现「清单通了、文件 404」。
 */
export function downloadBaseUrl(): string {
  return resolvedBase || getManifestUrl();
}

/** 逐个试默认源与备用源，返回第一个成功的结果；全失败时抛出最后一个错误 */
async function fetchManifestMulti(urls: string[]): Promise<RemoteManifest> {
  let lastErr: any = null;
  for (const u of urls) {
    try {
      const data = await fetchManifestOnce(u);
      resolvedBase = u;
      return data;
    } catch (e: any) {
      lastErr = e;
    }
  }
  throw lastErr ?? new Error('没有可用的更新源');
}

async function fetchManifestOnce(url: string): Promise<RemoteManifest> {
  // 清单地址填错或服务器不响应时不能让界面一直转圈
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15000);
  try {
    const resp = await fetch(url, { headers: { 'cache-control': 'no-cache' }, signal: controller.signal });
    if (!resp.ok) throw new Error(`清单请求失败 HTTP ${resp.status}`);
    const data = (await resp.json()) as RemoteManifest;
    if (!data?.items?.sha256 && !data?.icons?.sha256) {
      throw new Error('清单格式不对：缺少 items.sha256');
    }
    return data;
  } catch (e: any) {
    if (e?.name === 'AbortError') throw new Error('清单请求超时，请检查更新源地址');
    throw e;
  } finally {
    clearTimeout(timer);
  }
}

/**
 * 取远端清单。
 *
 * 不传参数时走「生效地址 + 备用源」的逐个回退；显式传地址（设置页试填）时只试那一个，
 * 因为那时用户要验证的就是他填的地址通不通。
 */
export async function fetchManifest(url?: string): Promise<RemoteManifest> {
  if (url) {
    const data = await fetchManifestOnce(url);
    resolvedBase = url;
    return data;
  }
  return fetchManifestMulti([getManifestUrl(), ...defaultManifestUrls().filter((u) => u !== getManifestUrl())]);
}

/** 某个库本地生效的 sha256（没装过在线包就用内置包的 sha，两者都没有就是 null） */
function localShaOf(kind: PackKind): string | null {
  const inst = getInstalledInfoFor(kind);
  if (inst.sha256) return inst.sha256;
  return BUNDLED_PACKS[kind]?.sha256 ?? null;
}

/** 清单里哪些库需要更新（逐个比 sha256，不看版本号排序） */
export function pendingKinds(manifest: RemoteManifest): PackKind[] {
  return PACK_KINDS.filter((kind) => {
    const info = packInfo(manifest, kind);
    return !!info && localShaOf(kind) !== info.sha256;
  });
}

/**
 * 散文件模式下还需要下载哪些分片。
 *
 * 判定依据是本地已装的分片集合（SecureStore 里记着 key → sha256），
 * 内容没变的分片文件名和 sha 都不会变，因此一次小更新通常只有一两片要下。
 */
export async function pendingShards(manifest: RemoteManifest): Promise<ShardInfo[]> {
  const items = packInfo(manifest, 'items');
  if (!items?.shards?.length) return [];
  const have = await localShardMap();
  if (!Object.keys(have).length) return items.shards;
  return items.shards.filter((s) => have[s.key] !== s.sha256);
}

/**
 * 散文件模式下的「要下多少」预览，供设置页显示。
 *
 * 首次安装（本地没有分片索引）返回全部分片；否则只统计 sha 变了的。
 */
export async function shardedDownloadPreview(
  manifest: RemoteManifest,
): Promise<{ count: number; bytes: number; total: number } | null> {
  const items = packInfo(manifest, 'items');
  if (!items?.shards?.length) return null;
  const need = await pendingShards(manifest);
  return {
    count: need.length,
    bytes: need.reduce((n, s) => n + s.size, 0),
    total: items.shards.length,
  };
}

/** 清单里有没有任意一个库和本地不一样 */
export function hasUpdate(manifest: RemoteManifest): boolean {
  return pendingKinds(manifest).length > 0;
}

function fileUrlFor(base: string, file: string): string {
  // 清单地址形如 .../ae/version.json，图标文件是相对 ae/ 的路径
  const dir = base.slice(0, base.lastIndexOf('/') + 1);
  return `${dir}${file}`;
}

// ---- 下载 / 校验 / 安装 ----

export interface DownloadOptions {
  onProgress?: (ratio: number, bytes: number, total: number) => void;
}

/** 每个库用来校验的「表 + 行数」 */
const VERIFY_TABLE: Record<PackKind, string> = {
  items: 'item_panel',
  fluids: 'fluid_container',
  essentia: 'aspect',
};

export async function downloadAndInstall(
  manifest: RemoteManifest,
  options: DownloadOptions = {},
): Promise<{ dbName: string; version: string; updated: PackKind[] }> {
  const kinds = pendingKinds(manifest);
  // 散文件模式下物品库没有单一 size，进度按分片字节合计
  const bytesOf = (kind: PackKind): number => {
    const info = packInfo(manifest, kind);
    if (!info) return 0;
    if (info.shards?.length) return info.shardBytes ?? info.shards.reduce((n, s) => n + s.size, 0);
    return info.size ?? 0;
  };
  const totalBytes = kinds.reduce((n, k) => n + bytesOf(k), 0) || 1;
  let doneBytes = 0;

  notifySuppressed += 1;
  try {
    for (const kind of kinds) {
      const info = packInfo(manifest, kind)!;
      await installOne(kind, info, (written, total) => {
        options.onProgress?.((doneBytes + written) / totalBytes, doneBytes + written, totalBytes);
      });
      doneBytes += bytesOf(kind);
    }
  } finally {
    notifySuppressed -= 1;
  }
  // 全部装完再让界面重挂一次
  if (kinds.length) dbListeners.forEach((fn) => fn());

  const installed = getInstalledInfo();
  return { dbName: getActiveDb(), version: installed.version ?? '', updated: kinds };
}

/** 下载并装一个库：下载 → 校验大小 → 校验库内容 → 切换 → 清理旧包 */
async function installOne(
  kind: PackKind,
  info: IconPackInfo,
  onProgress: (written: number, total: number) => void,
): Promise<void> {
  // 散文件模式：物品库走分片下载与本地合并，不下载整包
  if (kind === 'items' && info.shards?.length) {
    await installSharded(info, onProgress);
    return;
  }
  const url = fileUrlFor(downloadBaseUrl(), info.file!);
  const target = `${DB_DIR}${kind}-${info.sha256.slice(0, 12)}.db`;

  await FileSystem.makeDirectoryAsync(DB_DIR, { intermediates: true }).catch(() => undefined);
  await FileSystem.deleteAsync(TMP_FILE, { idempotent: true });

  const resumable = FileSystem.createDownloadResumable(url, TMP_FILE, {}, (p) => {
    const total = p.totalBytesExpectedToWrite || info.size;
    onProgress(p.totalBytesWritten, total);
  });
  const result = await resumable.downloadAsync();
  if (!result?.uri) throw new Error(`下载中断（${PACK_LABEL[kind]}库）`);

  const stat = await FileSystem.getInfoAsync(result.uri);
  const size = stat.exists && !stat.isDirectory ? stat.size : 0;
  if (info.size && size !== info.size) {
    await FileSystem.deleteAsync(result.uri, { idempotent: true });
    throw new Error(`${PACK_LABEL[kind]}库大小不符：${size} != ${info.size}`);
  }

  await FileSystem.deleteAsync(target, { idempotent: true });
  await FileSystem.moveAsync({ from: result.uri, to: target });

  const dbName = target.slice(DB_DIR.length);
  try {
    await verifyDatabase(dbName, kind, info.rows ?? 0);
  } catch (e) {
    await FileSystem.deleteAsync(target, { idempotent: true });
    throw e;
  }

  setActiveName(kind, dbName, { version: info.version, sha256: info.sha256, size: info.size });
  await cleanupOldPacks(PACK_KINDS.map((k) => getActiveName(k)).filter((n): n is string => !!n));
}

// ---- 散文件模式（schema 3）----

/**
 * 本地已装分片的索引：{ 分片键: gz 的 sha256 }。
 *
 * 存成文件而不是 SecureStore —— 分片近两百个，索引约 12KB，
 * 超过 SecureStore 单值 2KB 的推荐上限。
 */
const SHARD_INDEX_FILE = DB_DIR + 'items-shards.json';

/** 一次事务里最多挂几个分片（SQLite 默认 SQLITE_MAX_ATTACHED = 10） */
const SHARD_ATTACH_BATCH = 6;

interface ShardIndex {
  /** 这份索引对应的清单指纹（items.sha256） */
  fingerprint: string;
  /** 分片键 → gz 的 sha256 */
  shards: Record<string, string>;
}

async function readShardIndex(): Promise<ShardIndex | null> {
  try {
    const info = await FileSystem.getInfoAsync(SHARD_INDEX_FILE);
    if (!info.exists) return null;
    const raw = await FileSystem.readAsStringAsync(SHARD_INDEX_FILE);
    const data = JSON.parse(raw) as ShardIndex;
    if (!data?.shards) return null;
    return data;
  } catch {
    return null;
  }
}

async function writeShardIndex(index: ShardIndex): Promise<void> {
  await FileSystem.writeAsStringAsync(SHARD_INDEX_FILE, JSON.stringify(index));
}

/** 本地已经装了哪些分片（没有索引文件时返回空表，调用方按全量重建处理） */
async function localShardMap(): Promise<Record<string, string>> {
  const index = await readShardIndex();
  return index?.shards ?? {};
}

/**
 * 把 gz 文件读出来解压，再以 base64 写回另一个文件；返回解压后的字节数。
 *
 * 必须用同步版 gunzipSync：fflate 的异步 API（gunzip）内部会 new Worker()，
 * 而 React Native 没有 Worker 全局对象，直接抛
 * 「Property 'Worker' doesn't exist」，整套分片下载在第一个分片就中断。
 * 分片本身只有几百 KB 到几 MB，同步解压的阻塞可以接受。
 */
async function gunzipToFile(fromUri: string, toUri: string): Promise<number> {
  const b64 = await FileSystem.readAsStringAsync(fromUri, { encoding: 'base64' as any });
  const packed = new Uint8Array(Buffer.from(b64, 'base64'));
  const raw = gunzipSync(packed);
  await FileSystem.writeAsStringAsync(toUri, Buffer.from(raw).toString('base64'), {
    encoding: 'base64' as any,
  });
  return raw.byteLength;
}

/** 分片临时文件统一带这个前缀，便于一次清干净 */
const SHARD_TMP_PREFIX = 'shard-';

/**
 * 分片解压出来的临时库必须与主库同目录（documentDirectory/SQLite）。
 *
 * 放在 cacheDirectory 时 ATTACH 会报 disk I/O error：两个目录虽然同在一块磁盘上，
 * 但 cache 目录由系统管理、随时可能被清理，SQLite 为被附着的库创建日志文件时失败。
 * 表现在「下载全部完成、进度到 97% 后失败」，就是这个错误。
 */
function shardTempDir(): string {
  return DB_DIR;
}

async function cleanupShardTemps(): Promise<void> {
  for (const dir of [shardTempDir(), FileSystem.cacheDirectory]) {
    if (!dir) continue;
    try {
      for (const f of await FileSystem.readDirectoryAsync(dir)) {
        if (f.startsWith(SHARD_TMP_PREFIX)) {
          await FileSystem.deleteAsync(dir + f, { idempotent: true });
        }
      }
    } catch {
      // 目录读不到就交给系统清理
    }
  }
}

/** 下载并解压一个分片，返回本地 sqlite 文件的 URI */
async function fetchShard(base: string, shard: ShardInfo): Promise<string> {
  const dir = shardTempDir();
  const gzUri = dir + SHARD_TMP_PREFIX + shard.key + '.db.gz';
  const dbUri = dir + SHARD_TMP_PREFIX + shard.key + '.db';
  await FileSystem.deleteAsync(gzUri, { idempotent: true });
  await FileSystem.deleteAsync(dbUri, { idempotent: true });
  const res = await FileSystem.downloadAsync(fileUrlFor(base, shard.file), gzUri);
  const stat = await FileSystem.getInfoAsync(res.uri);
  const size = stat.exists && !stat.isDirectory ? stat.size : 0;
  if (shard.size && size !== shard.size) {
    throw new Error('分片 ' + shard.key + ' 大小不符：' + size + ' != ' + shard.size);
  }
  const rawSize = await gunzipToFile(res.uri, dbUri);
  await FileSystem.deleteAsync(gzUri, { idempotent: true });
  if (shard.rawSize && rawSize !== shard.rawSize) {
    throw new Error('分片 ' + shard.key + ' 解压后大小不符：' + rawSize + ' != ' + shard.rawSize);
  }
  return dbUri;
}

/** 并发下载 + 解压一批分片，最多 limit 个同时在飞；结果按传入顺序返回 */
async function downloadShards(
  base: string,
  shards: ShardInfo[],
  limit: number,
  onBytes: (bytes: number) => void,
): Promise<Array<{ shard: ShardInfo; uri: string }>> {
  const out: Array<{ shard: ShardInfo; uri: string }> = new Array(shards.length);
  let cursor = 0;
  const workers = new Array(Math.min(limit, shards.length)).fill(0).map(async () => {
    for (;;) {
      const i = cursor++;
      if (i >= shards.length) return;
      const shard = shards[i];
      let uri: string;
      try {
        uri = await fetchShard(base, shard);
      } catch (e: any) {
        console.error('[iconpack] fetchShard 失败', i, shard.key, e?.message);
        throw e;
      }
      out[i] = { shard, uri };
      onBytes(shard.size);
    }
  });
  await Promise.all(workers);
  return out;
}

/** 挂上若干分片 → 一个事务里替换对应的行 → 卸下分片 → 删除临时文件 */
async function mergeBatch(
  db: any,
  entries: Array<{ shard: ShardInfo; uri: string }>,
): Promise<void> {
  const aliases: string[] = [];
  try {
    for (let i = 0; i < entries.length; i++) {
      const uri = entries[i].uri;
      const fsPath = uri.startsWith('file://') ? uri.slice(7) : uri;
      const alias = 'shard_src_' + i;
      try {
        await db.execAsync('ATTACH DATABASE \'' + fsPath + '\' AS ' + alias);
      } catch (e: any) {
        console.error('[iconpack] ATTACH 失败', i, entries[i].shard.key, fsPath, e?.message);
        throw e;
      }
      aliases.push(alias);
    }
    // ATTACH 必须在事务之外完成：SQLite 不允许在事务中 ATTACH
    await db.execAsync('BEGIN');
    try {
      for (const e of entries) {
        await db.runAsync('delete from item_panel where shard = ?', e.shard.key);
      }
      for (let i = 0; i < entries.length; i++) {
        await db.execAsync(
          'insert into item_panel (item_name, item_id, item_meta, has_nbt, dname, icon, shard) '
          + 'select item_name, item_id, item_meta, has_nbt, dname, icon, shard from '
          + aliases[i] + '.item_panel',
        );
      }
      await db.execAsync('COMMIT');
    } catch (e) {
      await db.execAsync('ROLLBACK').catch(() => undefined);
      throw e;
    }
  } finally {
    for (const alias of aliases) {
      await db.execAsync('DETACH DATABASE ' + alias).catch(() => undefined);
    }
    for (const e of entries) {
      await FileSystem.deleteAsync(e.uri, { idempotent: true }).catch(() => undefined);
    }
  }
}

/** 分批下载并合并；每批一个事务，中断时只回滚该批 */
async function mergeAllShards(
  db: any,
  base: string,
  shards: ShardInfo[],
  onBytes: (bytes: number) => void,
): Promise<void> {
  for (let i = 0; i < shards.length; i += SHARD_ATTACH_BATCH) {
    const batch = shards.slice(i, i + SHARD_ATTACH_BATCH);
    const entries = await downloadShards(base, batch, 4, onBytes);
    try {
      await mergeBatch(db, entries);
    } catch (e: any) {
      console.error('[iconpack] 合并批次失败', i, e?.message);
      throw e;
    }
  }
}

/** 主库的 item_panel 有没有 shard 列（有才做增量更新，没有就整库重建） */
async function hasShardColumn(dbName: string): Promise<boolean> {
  const db = await openDatabaseAsync(dbName);
  try {
    const cols = await db.getAllAsync<{ name: string }>('pragma table_info(item_panel)');
    return cols.some((c) => c.name === 'shard');
  } catch {
    return false;
  } finally {
    await db.closeAsync();
  }
}

/**
 * 按分片装物品库。
 *
 * 首次安装或本地库不是分片格式：下载全部分片，拼成一个新库再切换。
 * 之后只下载变动的分片，分批在一个事务里删掉旧分片对应的行、插入新行 ——
 * 每批独立提交，中断时只丢这一批；分片索引只在全部成功后落盘，
 * 所以下次重跑会把未落盘的批再处理一遍（按 shard 整片删除再插入，可重复执行）。
 *
 * 运行时读路径不变：仍是同一个 item_panel 表与同一套索引，查询性能与整包模式一致。
 */
async function installSharded(
  info: IconPackInfo,
  onProgress: (written: number, total: number) => void,
): Promise<void> {
  const shards = info.shards ?? [];
  if (!shards.length) throw new Error('清单里没有分片');
  // 与清单同源：用过备用源时文件也从备用源取
  const base = downloadBaseUrl();
  const totalBytes = shards.reduce((n, s) => n + s.size, 0) || 1;
  let doneBytes = 0;
  const report = (bytes: number) => {
    doneBytes += bytes;
    onProgress(doneBytes, totalBytes);
  };

  await FileSystem.makeDirectoryAsync(DB_DIR, { intermediates: true }).catch(() => undefined);
  await cleanupShardTemps();

  const activeName = getActiveName('items');
  const local = await localShardMap();
  const canIncremental =
    !!activeName
    && activeName !== builtinName('items')
    && Object.keys(local).length > 0
    && (await hasShardColumn(activeName));

  const nextIndex: Record<string, string> = {};
  for (const s of shards) nextIndex[s.key] = s.sha256;

  if (canIncremental) {
    const active = activeName!;
    const remote = new Set(shards.map((s) => s.key));
    const changed = shards.filter((s) => local[s.key] !== s.sha256);
    const removed = Object.keys(local).filter((k) => !remote.has(k));
    if (!changed.length && !removed.length) {
      // 分片没变，只把版本信息更新一下
      const stat = await FileSystem.getInfoAsync(DB_DIR + active);
      setActiveName('items', active, {
        version: info.version,
        sha256: info.sha256,
        size: stat.exists && !stat.isDirectory ? stat.size : 0,
      });
      return;
    }

    const db = await openDatabaseAsync(active);
    try {
      // 已经下线的分片：只删行，没有新内容要插
      for (let i = 0; i < removed.length; i += SHARD_ATTACH_BATCH) {
        const keys = removed.slice(i, i + SHARD_ATTACH_BATCH);
        await db.execAsync('BEGIN');
        try {
          for (const key of keys) {
            await db.runAsync('delete from item_panel where shard = ?', key);
          }
          await db.execAsync('COMMIT');
        } catch (e) {
          await db.execAsync('ROLLBACK').catch(() => undefined);
          throw e;
        }
      }
      await mergeAllShards(db, base, changed, report);
      const row = await db.getFirstAsync<{ c: number }>('select count(*) as c from item_panel');
      if (info.rows && row && row.c !== info.rows) {
        // 增量结果与清单不符：丢掉分片索引，下次强制全量重建
        await FileSystem.deleteAsync(SHARD_INDEX_FILE, { idempotent: true });
        throw new Error('物品库行数不符：' + row.c + ' != ' + info.rows + '，下次将全量重建');
      }
    } finally {
      await db.closeAsync();
    }

    await writeShardIndex({ fingerprint: info.sha256, shards: nextIndex });
    const stat = await FileSystem.getInfoAsync(DB_DIR + active);
    setActiveName('items', active, {
      version: info.version,
      sha256: info.sha256,
      size: stat.exists && !stat.isDirectory ? stat.size : 0,
    });
    await cleanupShardTemps();
    return;
  }

  // 全量：下载所有分片 → 拼成一个新库 → 切换
  const shortSha = info.sha256.slice(0, 12);
  const targetName = 'items-' + shortSha + '.db';
  // 直接建在最终文件名上，不再用 .part 中转 + 移动：
  // expo-sqlite 以文件名为键缓存连接，句柄关闭后移动文件会让缓存指向已失效的路径，
  // 表现为「图标库打不开：Access to closed resource」。写满并自检通过之前不写 meta，
  // 所以半成品不会被当成生效库。
  const targetUri = DB_DIR + targetName;
  await FileSystem.deleteAsync(targetUri, { idempotent: true });

  const db = await openDatabaseAsync(targetName);
  try {
    try {
      await db.execAsync('PRAGMA journal_mode = OFF');
      await db.execAsync('PRAGMA synchronous = OFF');
      await db.execAsync(
        'CREATE TABLE item_panel (id INT, item_name NUM, item_id NUM, item_meta NUM, '
        + 'has_nbt NUM, dname NUM, icon NUM, shard TEXT)',
      );
    } catch (e: any) {
      console.error('[iconpack] 建临时库失败', e?.message);
      throw e;
    }
    await mergeAllShards(db, base, shards, report);
    const row = await db.getFirstAsync<{ c: number }>('select count(*) as c from item_panel');
    if (!row || row.c === 0) throw new Error('物品库为空，已丢弃');
    if (info.rows && row.c !== info.rows) {
      throw new Error('物品库行数不符：' + row.c + ' != ' + info.rows);
    }
    // 索引在插入完成后建，比边插边维护快得多。
    // 建索引前必须把 journal 恢复：插入阶段为了快把 journal_mode 关成 OFF，
    // 而 CREATE INDEX 需要排序临时存储与日志，journal 为 OFF 时 SQLite 直接报
    // disk I/O error（实测 62 万行的库必现，下载到 97% 后整次失败）。
    try {
      await db.execAsync('PRAGMA journal_mode = DELETE');
      await db.execAsync('PRAGMA synchronous = FULL');
      await db.execAsync('PRAGMA temp_store = FILE');
      await db.execAsync('PRAGMA cache_size = -8000');
      await db.execAsync('CREATE INDEX idx_item ON item_panel(item_name, item_meta)');
      await db.execAsync('CREATE INDEX idx_item_dname ON item_panel(item_name, item_meta, dname)');
    } catch (e: any) {
      console.error('[iconpack] 建索引失败', e?.message);
      throw e;
    }
    const check = await db.getFirstAsync<{ quick_check: string }>('pragma quick_check(1)');
    if (check && check.quick_check !== 'ok') {
      throw new Error('物品库完整性检查失败：' + check.quick_check);
    }
  } catch (e) {
    await db.closeAsync().catch(() => undefined);
    await FileSystem.deleteAsync(targetUri, { idempotent: true });
    await cleanupShardTemps();
    throw e;
  }
  await db.closeAsync();

  await writeShardIndex({ fingerprint: info.sha256, shards: nextIndex });

  const stat = await FileSystem.getInfoAsync(targetUri);
  setActiveName('items', targetName, {
    version: info.version,
    sha256: info.sha256,
    size: stat.exists && !stat.isDirectory ? stat.size : 0,
  });
  await cleanupShardTemps();
  await cleanupOldPacks(PACK_KINDS.map((k) => getActiveName(k)).filter((n): n is string => !!n));
}

/** 打开一遍确认不是坏文件：表结构 + 行数 + SQLite 自检 */
async function verifyDatabase(dbName: string, kind: PackKind, expectRows: number): Promise<void> {
  const table = VERIFY_TABLE[kind];
  const db = await openDatabaseAsync(dbName);
  try {
    const row = await db.getFirstAsync<{ c: number }>(`select count(*) as c from ${table}`);
    const check = await db.getFirstAsync<{ quick_check: string }>('pragma quick_check(1)');
    if (!row || row.c === 0) throw new Error(`${PACK_LABEL[kind]}库为空，已丢弃`);
    if (expectRows && row.c !== expectRows) {
      throw new Error(`${PACK_LABEL[kind]}库行数不符：${row.c} != ${expectRows}`);
    }
    if (check && check.quick_check !== 'ok') {
      throw new Error(`${PACK_LABEL[kind]}库完整性检查失败：${check.quick_check}`);
    }
  } finally {
    await db.closeAsync();
  }
}

/** 在线库文件名形如 items-1a2b3c4d5e6f.db */
const PACK_FILE_RE = /^(items|fluids|essentia)-[0-9a-f]+\.db$/;

/** 删掉不在用的旧库文件（内置库不动） */
async function cleanupOldPacks(keep: string[]): Promise<void> {
  try {
    for (const f of await FileSystem.readDirectoryAsync(DB_DIR)) {
      if (PACK_FILE_RE.test(f) && !keep.includes(f)) {
        await FileSystem.deleteAsync(`${DB_DIR}${f}`, { idempotent: true });
        await FileSystem.deleteAsync(`${DB_DIR}${f}-wal`, { idempotent: true });
        await FileSystem.deleteAsync(`${DB_DIR}${f}-shm`, { idempotent: true });
      }
    }
  } catch {
    // 清理失败不影响使用
  }
}

// ---- 空间统计与清理 ----

/** 在线图标库占用的空间：当前库 + 残留旧库 + 临时下载文件 */
export async function getOnlinePackBytes(): Promise<number> {
  let total = 0;
  try {
    for (const f of await FileSystem.readDirectoryAsync(DB_DIR)) {
      if (!PACK_FILE_RE.test(f)) continue;
      const info = await FileSystem.getInfoAsync(`${DB_DIR}${f}`);
      if (info.exists && !info.isDirectory) total += info.size ?? 0;
    }
  } catch {
    // 目录还不存在
  }
  try {
    const tmp = await FileSystem.getInfoAsync(TMP_FILE);
    if (tmp.exists && !tmp.isDirectory) total += tmp.size ?? 0;
  } catch {
    // 没有临时文件
  }
  return total;
}

/** 删除所有在线图标库并切回内置库（内置库随 APK 分发，不受影响） */
export async function removeOnlinePacks(): Promise<void> {
  restoreAllBuiltin();
  // 切库后 App 会重挂 SQLiteProvider，等旧连接释放再删文件
  await new Promise((resolve) => setTimeout(resolve, 300));
  try {
    for (const f of await FileSystem.readDirectoryAsync(DB_DIR)) {
      if (PACK_FILE_RE.test(f)) await FileSystem.deleteAsync(`${DB_DIR}${f}`, { idempotent: true });
    }
  } catch {
    // 删不掉时保留文件，下次启动会按 active_db 忽略它们
  }
  await FileSystem.deleteAsync(TMP_FILE, { idempotent: true }).catch(() => undefined);
}

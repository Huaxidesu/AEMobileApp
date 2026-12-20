// 物品终端：搜索 + 过滤 + 排序 + 网格浏览
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  ActivityIndicator,
  FlatList,
  Modal,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { useFocusEffect, useIsFocused } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useConfig } from '../config';
import { ItemStackResp, CraftingCPUInfo, authFailText, openStream, formatItemCount, parseFrame, request, itemKey } from '../api';
import type { Stream } from '../net/conn';
import { ItemAccumulator, CpuAccumulator, frameError } from '../frames';
import { groupHomeItems, runningInfoOf, runningKeysOf, type HomeSection } from '../homegroups';
import { prefetchNames, resolveItem, warmIconBatch, ResolvedItem } from '../db';
import {
  collectUnindexedNames,
  matchesPreparedItemSearch,
  normalizeSearchQuery,
  warmNameIndex,
} from '../itemsearch';
import { runCooperative } from '../cooperative';
import { useAppActive } from '../useAppActive';
import { shouldReconnectOnVisible } from '../resumePolicy';
import { filterItemRows, itemKindsForScope } from '../itemfilter';
import { IconWarmQueue } from '../iconwarm';
import { formatAgo, readCache, scopeKey, writeCache } from '../cache';
import { themedStyles, useTheme, spacing, radius } from '../theme';
import { useGrid } from '../gridprefs';
import { GRID_NAME_HEIGHT } from '../gridlogic';
import { Chip, EmptyState, StatusDot, CenterLoading, ItemIcon } from '../components';
import { now, perfLog } from '../perf';

type SortKey = 'count' | 'name' | 'mod';
const SORT_LABELS: Record<SortKey, string> = { count: '数量', name: '名称', mod: '模组' };

/**
 * 排序用的 collator 只建一次：`localeCompare(..., 'zh')` 每次比较都要现建一个 collator，
 * 一万七千条排序约 24 万次比较，实测会占用几百毫秒。
 */
const collator = (() => {
  try {
    return new Intl.Collator('zh-Hans-CN', { numeric: true, sensitivity: 'base' });
  } catch {
    return null;
  }
})();

function compareText(a: string, b: string): number {
  return collator ? collator.compare(a, b) : a.localeCompare(b);
}

/**
 * 列表行：解析结果整体持有，**不要展开**（`{...res}` 会触发惰性图标 getter，
 * 等于把按需加载又变回全量加载）。
 */
interface Row {
  res: ResolvedItem;
  count: number;
  craftable: boolean;
  key: string;
  /** 预计算：模组名（排序用，来自注册名，不查库） */
  mod: string;
  /** 注册名与 meta（分组视图要与 CPU 列表比对，必须用原始值，不能用显示用的容器物品） */
  name: string;
  meta: number;
  /** 共用注册名的物品（流体滴/源质）：key 带 NBT，只能与 CPU 精确比对 */
  shared: boolean;
  /** 显示名（只来自缓存/已确定映射，空串表示异步预取尚未覆盖）；不触发同步查库 */
  label: string;
}

/** 名称预取、拼音预热等异步阶段的状态 */
type AsyncStage = {
  status: 'idle' | 'loading' | 'building' | 'ready' | 'failed';
  processed: number;
  total: number;
};

/** 分组视图的一行：段标题或一行格子 */
type GroupEntry =
  | { kind: 'header'; key: string; section: HomeSection; title: string; count: number; note?: string }
  | { kind: 'tiles'; key: string; tiles: Row[] };

export default function ItemsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const { prefs, pageSize, setGrouped, setHideStored } = useGrid();
  const win = useWindowDimensions();
  const db = useSQLiteContext();
  const { config } = useConfig();
  // 状态栏是透明的（内容画在它下面），顶部要自己让出高度
  const insets = useSafeAreaInsets();
  /** App 是否在前台：切后台/锁屏时暂停非必要订阅，回到前台再恢复 */
  const appActive = useAppActive();
  const isFocused = useIsFocused();
  const [raw, setRaw] = useState<ItemStackResp[]>([]);
  const [connected, setConnected] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [sortAsc, setSortAsc] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('count');
  const [keyword, setKeyword] = useState('');
  /** 防抖后的归一化关键词：显示名、注册名、全拼与首字母均可匹配 */
  const [kwApplied, setKwApplied] = useState('');
  /** 类型筛选：只在「全部」模式可选；默认「可合成」仅物品，不含流体与源质 */
  const [kinds, setKinds] = useState(itemKindsForScope(false));
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  /** 当前页（0 起）；过滤/排序/每页容量一变就回到第一页 */
  const [page, setPage] = useState(0);
  /** 翻页模式下「点击页码跳转」的弹层 */
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpText, setJumpText] = useState('');
  /** 列表引用：翻页回顶、无限下滑的一键到顶/到底都靠它 */
  const listRef = useRef<FlatList<Row> | null>(null);
  /** 当前列表来自缓存的写入时间；联网收到新帧后清空 */
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const esRef = useRef<Stream | null>(null);
  const lastAt = useRef(0);
  const lastKey = useRef('');
  /** 页面在前台时进入后台：回到前台必须重新订阅，不能因实时帧尚新而跳过。 */
  const suspendedInBackground = useRef(false);
  /** 已经收到过实时帧：迟到的缓存读取不能覆盖它 */
  const liveRef = useRef(false);

  // 一次订阅、解析完整库存，按主网落盘一份；「可合成」与类型都是本地筛选，点击不再重连/重解析。
  const cacheKey = `items:${scopeKey(config)}:all`;

  // 先读缓存：冷启动/离线时立刻有内容，联网后由 SSE 覆盖
  useEffect(() => {
    let alive = true;
    liveRef.current = false;
    setCachedAt(null);
    setRaw([]);
    setLoading(true);
    const t0 = now();
    readCache<ItemStackResp[]>(cacheKey).then((hit) => {
      perfLog('items.cache', hit ? `命中 ${hit.data.length} 条 · ${now() - t0}ms` : `未命中 · ${now() - t0}ms`);
      if (!alive || !hit || liveRef.current) return;
      setRaw(hit.data);
      setCachedAt(hit.at);
      setLoading(false);
    });
    return () => {
      alive = false;
    };
  }, [cacheKey]);

  // 连接状态必须跟随主网范围：只切换可合成/类型不会变化，切换服务器必须丢掉旧增量会话。
  const connKey = cacheKey;
  const accRef = useRef(new ItemAccumulator());
  const connKeyRef = useRef('');

  const connect = useCallback(() => {
    esRef.current?.close();
    if (!config.mainnet) return;
    setError(null);
    setLoading(true);
    // 过滤条件变了就是另一份数据，增量和旧 sid 都不能沿用
    if (connKeyRef.current !== connKey) {
      accRef.current.reset();
      connKeyRef.current = connKey;
    }
    const { dimid, x, y, z } = config.mainnet;
    const es: Stream = openStream(config, 'items', {
      x, y, z, dimid,
      // 取完整库存，由客户端按每行的 craftable 标记筛选；服务端的 craftableOnly 未过滤流体/源质。
      craftableOnly: false,
      // 断线重连带上次的 sid：服务端能接着发增量，省掉一次全量
      sid: accRef.current.sid || undefined,
    });
    esRef.current = es;
    es.addEventListener('message', (ev: any) => {
      const frame = parseFrame(ev.data);
      if (!frame) {
        setError('数据解析失败');
        return;
      }
      const err = frameError(frame);
      if (err) {
        setError(err);
        es.close();
        setConnected(false);
        setLoading(false);
        return;
      }
      const t0 = now();
      const kind = accRef.current.apply(frame);
      if (kind === 'heartbeat') {
        setConnected(true);
        return;
      }
      const list = accRef.current.list();
      perfLog('items.frame', `${frame.t} · ${list.length} 条 · 累加 ${now() - t0}ms`);
      liveRef.current = true;
      setRaw(list);
      setCachedAt(null);
      lastAt.current = Date.now();
      setConnected(true);
      setLoading(false);
      // 帧间隔 600s，限 10s 一次写盘足以覆盖刷新按钮连点的情况
      writeCache(cacheKey, list, 10000);
    });
    // 断线重连由 net/conn.ts 统一处理：重连成功后会自动续订，这里的监听器不用重建
    es.addEventListener('error', (ev: any) => {
      setConnected(false);
      setLoading(false);
      // 服务端拒绝鉴权（密码错、封禁、时钟偏差）时不能报「无法连接服务器」：
      // 地址是通的，玩家该做的是换密码而不是查网络
      setError(ev?.xhrStatus === 401 || ev?.code ? authFailText(ev?.code) : '无法连接服务器');
    });
  }, [config, cacheKey, connKey]);

  // 只在页面可见时保持连接：SSE 每 600s 推一帧（首帧全量、之后增量），切走就断
  // 4 分钟内从其他页面切回且数据键没变就不重连，直接用内存里的那份；
  // 但页面自身经历前后台切换时必须重连：后台期间连接已关闭，旧列表不能当作在线订阅。
  useFocusEffect(
    useCallback(() => {
      if (!appActive) {
        suspendedInBackground.current = true;
        return;
      }
      const resumed = suspendedInBackground.current;
      suspendedInBackground.current = false;
      if (shouldReconnectOnVisible({
        resumed,
        lastKey: lastKey.current,
        currentKey: cacheKey,
        ageMs: Date.now() - lastAt.current,
      })) {
        lastKey.current = cacheKey;
        connect();
      }
      return () => {
        esRef.current?.close();
        esRef.current = null;
      };
    }, [connect, cacheKey, appActive]),
  );

  // 分组视图要显示「正在合成」，才订阅 CPU 列表；关掉分组就不再占一条连接
  const [cpus, setCpus] = useState<CraftingCPUInfo[]>([]);
  const cpuAccRef = useRef(new CpuAccumulator());

  useEffect(() => {
    if (!prefs.grouped || !config.mainnet) {
      setCpus([]);
      return;
    }
    // 分组视图不在前台或页面失焦时，不保留每 5 秒一次的 cpus 订阅与回填请求。
    if (!appActive || !isFocused) return;
    let alive = true;
    // 先用缓存铺一次，避免第一帧到达前「正在合成」整段空着
    readCache<CraftingCPUInfo[]>(`cpus:${scopeKey(config)}`).then((hit) => {
      if (alive && hit) setCpus((prev) => (prev.length > 0 ? prev : hit.data));
    });
    const { dimid, x, y, z } = config.mainnet;
    cpuAccRef.current = new CpuAccumulator();
    const es = openStream(config, 'cpus', { x, y, z, dimid });
    let hydrating = false;
    /** 旧服务端增量帧不带 NBT：用 cpusOnce 回填当前 CPU 任务的 NBT（分组视图按精确键匹配流体等） */
    async function pump() {
      const acc = cpuAccRef.current;
      if (hydrating || !acc.hasHydration()) return;
      hydrating = true;
      const ids = acc.takeHydration();
      try {
        const resp = await request<CraftingCPUInfo[]>(config, 'cpusOnce', { ...config.mainnet });
        if (resp.succeed && Array.isArray(resp.body)) {
          acc.markHydration(ids);
          if (acc.hydrate(resp.body) && alive) setCpus(acc.list());
        } else {
          acc.markHydration(ids);
        }
      } catch {
        acc.markHydration(ids);
      } finally {
        hydrating = false;
      }
    }
    es.addEventListener('message', (ev: any) => {
      const frame = parseFrame(ev.data);
      if (!frame || frameError(frame)) return;
      const kind = cpuAccRef.current.apply(frame);
      if (cpuAccRef.current.hasHydration() && !hydrating) void pump();
      if (kind === 'heartbeat') return;
      setCpus(cpuAccRef.current.list());
    });
    return () => {
      alive = false;
      es.close();
    };
  }, [prefs.grouped, config, appActive, isFocused]);

  // 搜索防抖
  useEffect(() => {
    const kw = normalizeSearchQuery(keyword);
    if (!kw) {
      setKwApplied('');
      return;
    }
    const t = setTimeout(() => setKwApplied(kw), 200);
    return () => clearTimeout(t);
  }, [keyword]);

  const needName = prefs.showNames || sortKey === 'name' || !!kwApplied;

  /** 解析结果（分片补齐）。原始数据换了一份就重新构建，旧任务由 cancelled 取消。 */
  const [base, setBase] = useState<Row[]>([]);
  const [baseDone, setBaseDone] = useState(false);
  /** 显示名分片预取与拼音预热状态：版本号用于刷新标签，状态用于搜索/按名排序前等待数据齐备。 */
  const [namesVersion, setNamesVersion] = useState(0);
  const [namesState, setNamesState] = useState<AsyncStage>({ status: 'idle', processed: 0, total: 0 });
  /** 拼音索引在显示名就绪后空闲分片预热；搜索只读取已预热索引，不在过滤回调里现场构建。 */
  const [pinyinState, setPinyinState] = useState<AsyncStage>({ status: 'idle', processed: 0, total: 0 });

  /**
   * 第一步：把服务端列表解析成可渲染的行（每片约 12 ms，超预算让出 JS 线程）。
   * 只依赖 raw：筛选、排序不会重新解析；NBT 解析与流体/源质映射在这里完成。
   */
  useEffect(() => {
    let cancelled = false;
    if (raw.length === 0) {
      setBase([]);
      setBaseDone(true);
      return;
    }
    setBase([]);
    setBaseDone(false);
    const t0 = now();
    let sliceCount = 0;
    let lastSliceAt = t0;
    let maxSliceGap = 0;
    const list: Row[] = [];
    void runCooperative(
      raw,
      (r) => {
        // key 必须带上 nbt：流体滴共用 ae2fc:fluid_drop:0，不带 nbt 的话 771 条流体全是重复 key，
        // FlatList 会把它们当成同一项（只渲染一条，甚至全部丢弃）
        const key = itemKey(r.item_name, r.meta, r.nbt);
        list.push({
          res: resolveItem(db, { name: r.item_name, meta: r.meta, nbt: r.nbt }),
          count: r.count,
          craftable: r.craftable,
          key,
          mod: r.item_name.split(':')[0] ?? '',
          name: r.item_name,
          meta: r.meta,
          shared: key !== `${r.item_name}|${r.meta}`,
          label: '',
        });
      },
      {
        budgetMs: 12,
        shouldContinue: () => !cancelled,
        onSlice: () => {
          if (cancelled) return;
          const t = now();
          sliceCount++;
          maxSliceGap = Math.max(maxSliceGap, t - lastSliceAt);
          lastSliceAt = t;
          setBase(list.slice());
        },
      },
    ).then((done) => {
      if (cancelled) return;
      setBase(list.slice());
      setBaseDone(done);
      perfLog('items.resolve', `${raw.length} 条 · 分片 ${sliceCount} 片 · 最大间隔 ${maxSliceGap}ms · 总计 ${now() - t0}ms`);
    });
    return () => {
      cancelled = true;
    };
  }, [raw, db]);

  /**
   * 第二步：显示名称按 300 条一片批量查询，片间让出事件循环。
   *
   * 实测 expo-sqlite 的 getFirstAsync 每次都要经历 prepare/execute/getFirst/finalize 多次异步桥往返，
   * 2,262 条分 7 片时总计约 1.5s，明显慢于把原本约 120ms 的同步批量查询切成约 15ms 的小片。
   * 每片只做一次 group_concat 查询，预算耗尽即让出，单次阻塞低于原来的整表预取。
   */
  useEffect(() => {
    let cancelled = false;
    if (!needName || raw.length === 0) {
      setNamesState({ status: 'idle', processed: 0, total: 0 });
      return;
    }
    setNamesState({ status: 'loading', processed: 0, total: raw.length });
    const t0 = now();
    let sliceCount = 0;
    let lastSliceAt = t0;
    let maxSliceGap = 0;
    const CHUNK = 300;
    const chunks: (typeof raw)[] = [];
    for (let i = 0; i < raw.length; i += CHUNK) chunks.push(raw.slice(i, i + CHUNK));
    void runCooperative(
      chunks,
      (chunk) => {
        prefetchNames(db, chunk);
      },
      {
        budgetMs: 8,
        shouldContinue: () => !cancelled,
        onSlice: (doneChunks) => {
          if (cancelled) return;
          const t = now();
          sliceCount++;
          maxSliceGap = Math.max(maxSliceGap, t - lastSliceAt);
          lastSliceAt = t;
          const processed = Math.min(raw.length, doneChunks * CHUNK);
          setNamesVersion((v) => v + 1);
          setNamesState({ status: processed >= raw.length ? 'ready' : 'loading', processed, total: raw.length });
        },
      },
    ).then((done) => {
      if (cancelled) return;
      setNamesVersion((v) => v + 1);
      setNamesState((prev) => ({
        status: done ? 'ready' : 'failed',
        processed: done ? raw.length : prev.processed,
        total: raw.length,
      }));
      perfLog('items.names', `${raw.length} 条 · ${sliceCount} 片 · 最大间隔 ${maxSliceGap}ms · 总计 ${now() - t0}ms`);
    });
    return () => {
      cancelled = true;
    };
  }, [raw, db, needName]);

  /** 第三步：显示名齐备后在空闲片内预热全拼/首字母索引（每片约 10 ms），避免首次搜索阻塞。 */
  useEffect(() => {
    let cancelled = false;
    if (!baseDone || base.length === 0 || namesState.status === 'idle' || namesState.status === 'loading') {
      setPinyinState((prev) => (prev.status === 'idle' ? prev : { status: 'idle', processed: 0, total: 0 }));
      return;
    }
    const pending = collectUnindexedNames(base.map((r) => r.res.cachedDname ?? r.res.name));
    if (pending.length === 0) {
      setPinyinState((prev) => (prev.status === 'ready' && prev.total === 0 ? prev : { status: 'ready', processed: 0, total: 0 }));
      return;
    }
    setPinyinState({ status: 'building', processed: 0, total: pending.length });
    const t0 = now();
    let sliceCount = 0;
    let lastSliceAt = t0;
    let maxSliceGap = 0;
    void runCooperative(
      pending,
      (name) => {
        warmNameIndex(name);
      },
      {
        budgetMs: 10,
        shouldContinue: () => !cancelled,
        onSlice: (n) => {
          if (cancelled) return;
          const t = now();
          sliceCount++;
          maxSliceGap = Math.max(maxSliceGap, t - lastSliceAt);
          lastSliceAt = t;
          setPinyinState({ status: n >= pending.length ? 'ready' : 'building', processed: n, total: pending.length });
        },
      },
    ).then((done) => {
      if (cancelled || !done) return;
      setPinyinState({ status: 'ready', processed: pending.length, total: pending.length });
      perfLog('items.pinyin', `${pending.length} 个名称 · 分片 ${sliceCount} 片 · 最大间隔 ${maxSliceGap}ms · 总计 ${now() - t0}ms`);
    });
    return () => {
      cancelled = true;
    };
  }, [base, baseDone, namesState.status]);

  /** 第四步：筛选 + 排序。只读取已预取的名称/索引；数据尚未齐备时不执行会误报的搜索或按名排序。 */
  const rows: Row[] = useMemo(() => {
    const t0 = now();
    const namesSettledNow = namesState.status === 'ready' || namesState.status === 'failed';
    const labelReady = !needName || namesSettledNow;
    const searchWaitingNow = !!kwApplied && pinyinState.status !== 'ready';
    const readyNow = baseDone && labelReady && !searchWaitingNow;

    // 只读缓存的显示名：已有确定映射或已预取；名称未覆盖时显示空白占位，不能先显示错误名称。
    const withLabels = base.map((r) => {
      const known = r.res.cachedDname;
      const label = known !== undefined ? known ?? r.res.name : needName && !namesSettledNow ? '' : r.res.name;
      return r.label === label ? r : { ...r, label };
    });
    // 可合成模式只保留可合成物品（排除流体与源质）；全部模式按类型开关显示三类库存。
    // 两种范围都是纯本地筛选，准备阶段也立即生效，不改变 raw/base。
    let list = filterItemRows(withLabels, kinds, showAll);
    if (!readyNow) {
      // 搜索必须等待完整集合并给出确定结果，不能把中间状态当成「没有匹配」。
      return kwApplied ? [] : list;
    }
    // 显示名 / 注册名 / 全拼 / 拼音首字母过滤（索引已预热，是纯内存读）
    if (kwApplied) {
      list = list.filter((r) => matchesPreparedItemSearch(r.label || r.res.name, r.res.name, kwApplied) === true);
    }
    const dir = sortAsc ? 1 : -1;
    list.sort((a, b) => {
      let r = 0;
      if (sortKey === 'count') r = a.count - b.count;
      else if (sortKey === 'mod') r = compareText(a.mod, b.mod);
      else r = compareText(a.label || a.res.name, b.label || b.res.name);
      return r * dir;
    });
    const ms = now() - t0;
    if (ms >= 8) {
      perfLog('items.filterSort', `${list.length}/${base.length} 条 · 合计 ${ms}ms`);
    }
    return list;
  }, [base, baseDone, namesVersion, namesState.status, pinyinState.status, kwApplied, kinds, showAll, sortKey, sortAsc, needName]);

  const namesSettled = namesState.status === 'ready' || namesState.status === 'failed';
  const preparing = !baseDone || (needName && !namesSettled) || (!!kwApplied && pinyinState.status !== 'ready');
  const preparingText =
    !!kwApplied && namesSettled
      ? '正在建立拼音索引…'
      : !baseDone
      ? '正在整理物品…'
      : namesState.status === 'loading'
      ? '正在读取物品名称…'
      : '正在整理物品…';
  const preparingLabel =
    !!kwApplied && namesSettled
      ? `正在建立拼音索引 ${pinyinState.processed}/${pinyinState.total}`
      : !baseDone
      ? `正在整理物品 ${base.length}/${raw.length}`
      : namesState.status === 'loading'
      ? `正在读取物品名称 ${namesState.processed}/${namesState.total}`
      : '正在整理物品…';

  /** 图标异步预热：首屏几行与当前可见格子才提交查询，不阻塞渲染帧。 */
  const [iconVersion, setIconVersion] = useState(0);
  // 按 ResolvedItem 实例去重：列表重建得到新实例时，旧实例的在途预热不能挡住它。
  const iconQueueRef = useRef(new IconWarmQueue<ResolvedItem>());
  const warmIcons = useCallback((targets: Row[]) => {
    const candidates = targets.map((r) => r.res).filter((res) => res.peekIcon() === undefined);
    const pending = iconQueueRef.current.take(candidates);
    if (pending.length === 0) return;
    void (async () => {
      const BATCH = 24;
      for (let i = 0; i < pending.length; i += BATCH) {
        const batch = pending.slice(i, i + BATCH);
        try {
          // 一批图标一次查询取回；失败时保留占位，等下次可见再重试。
          await warmIconBatch(db, batch);
        } catch {
          // 图标库缺失或临时查询失败不影响名称、数量等其它内容显示。
        }
        iconQueueRef.current.release(batch);
        // 一批查完只通知一次，让正在显示的格子读取已就绪图标。
        setIconVersion((v) => v + 1);
      }
    })();
  }, [db]);

  // 数据就绪或换筛选后，先预热首屏可见的几行；其余由 FlatList 的可见项回调补齐。
  useEffect(() => {
    if (rows.length === 0) return;
    warmIcons(rows.slice(0, prefs.columns * 6));
  }, [rows, prefs.columns, warmIcons]);

  const viewabilityConfig = useRef({ itemVisiblePercentThreshold: 10, minimumViewTime: 30 }).current;
  const onViewableItemsChanged = useCallback(
    ({ viewableItems }: any) => {
      const next: Row[] = [];
      for (const token of viewableItems ?? []) {
        const it = token?.item;
        if (!it) continue;
        if (Array.isArray(it.tiles)) next.push(...it.tiles);
        else if (it.res) next.push(it as Row);
      }
      warmIcons(next);
    },
    [warmIcons],
  );

  /** 分组视图的数据：段标题 + 每行格子。段内顺序沿用上面的排序结果 */
  const groupEntries: GroupEntry[] = useMemo(() => {
    if (!prefs.grouped) return [];
    const running = runningKeysOf(cpus);
    const info = runningInfoOf(cpus);
    const groups = groupHomeItems(rows, running, { hideStored: prefs.hideStored });
    const entries: GroupEntry[] = [];
    for (const g of groups) {
      const note =
        g.section === 'crafting'
          ? [...new Set(g.items.map((r) => info.get(r.shared ? r.key : `${r.name}|${r.meta}`)?.cpuName).filter(Boolean))]
              .join('、') || undefined
          : undefined;
      entries.push({ kind: 'header', key: `h:${g.section}`, section: g.section, title: g.title, count: g.items.length, note });
      for (let i = 0; i < g.items.length; i += prefs.columns) {
        entries.push({ kind: 'tiles', key: `r:${g.section}:${i}`, tiles: g.items.slice(i, i + prefs.columns) });
      }
    }
    return entries;
  }, [prefs.grouped, prefs.hideStored, prefs.columns, rows, cpus]);

  /** 分组行的渲染：一行若干格子，宽度与平铺视图一致。
   *  这里用函数声明：它与 renderItem 互相引用，靠声明提升打破顺序依赖。 */
  function renderGroupEntry({ item }: { item: GroupEntry }) {
      if (item.kind === 'header') {
        return (
          <View style={styles.groupHeader}>
            <Text style={styles.groupTitle}>{item.title}</Text>
            <Text style={styles.groupCount}>{item.count} 个</Text>
            {item.note ? <Text style={styles.groupNote}>{item.note}</Text> : null}
          </View>
        );
      }
      return (
        <View style={{ flexDirection: 'row', gap: spacing.s }}>
          {item.tiles.map((t) => (
            <React.Fragment key={t.key}>{renderItem({ item: t })}</React.Fragment>
          ))}
        </View>
      );
  }

  /** 网格宽度 → 单个格子宽度 → 图标尺寸（列数越多格子越小） */
  const tileW = Math.max(24, (win.width - spacing.m * 2 - spacing.s * (prefs.columns - 1)) / prefs.columns);
  /** 图标区固定成正方形，最后一行不满时不会被 flex 拉宽（不自动缩放）；名称标签在其下方 */
  const tileSize = Math.floor(tileW);
  const iconSize = Math.round(Math.max(14, Math.min(40, tileSize * 0.52)));
  /** 显示名称时在图标下方留出两行标签区；隐藏名称后恢复原来的正方形格子 */
  const showNames = prefs.showNames;
  const tileHeight = tileSize + (showNames ? GRID_NAME_HEIGHT : 0);

  /** 稳定的选中回调：格子只按 item 引用与尺寸等 props 决定是否重绘。 */
  const selectItem = useCallback(
    (item: Row) => {
      navigation.navigate('ItemDetail', {
        // 详情页只需要这几个字段，传个干净的普通对象过去（不要把惰性 getter 一起带过去）。
        item: {
          // 流体行在 resolveItem 里已经被换成了「容器物品」（单元/桶）只为了显示。
          // 下单必须用原始的 ae2fc 流体滴：传容器物品过去，服务端会去算「硫酸单元」的配方，
          // 那个配方在 AE 里不存在，计划直接失败。
          name: item.res.original_name ?? item.res.name,
          meta: item.res.original_meta ?? item.res.meta,
          nbt: item.res.nbt ?? undefined,
          count: item.count,
          craftable: item.craftable,
        },
      });
    },
    [navigation],
  );

  const renderItem = useCallback(
    ({ item }: { item: Row }) => (
      <ItemTile
        item={item}
        iconSize={iconSize}
        tileSize={tileSize}
        tileHeight={tileHeight}
        showNames={showNames}
        accent={colors.accent}
        iconVersion={iconVersion}
        onSelect={selectItem}
      />
    ),
    [iconSize, tileSize, tileHeight, showNames, colors.accent, iconVersion, selectItem],
  );

  const numColumns = prefs.columns;
  /** 翻页模式：只渲染当前页；无限下滑模式：整份列表交给 FlatList 虚拟化 */
  // 分组视图按段铺开，翻页会把一段拆到两页，这里固定为无限下滑
  const paged = prefs.mode === 'page' && !prefs.grouped;
  const pageCount = Math.max(1, Math.ceil(rows.length / pageSize));
  const safePage = Math.min(page, pageCount - 1);
  /** 当前页要显示的物品：分页大小 = 列数 × 每页行数 */
  const pageRows = useMemo(
    () => rows.slice(safePage * pageSize, safePage * pageSize + pageSize),
    [rows, safePage, pageSize],
  );
  const listData = paged ? pageRows : rows;

  /** 固定行高：无限下滑时 FlatList 靠它准确计算总高度（一键到底/回顶不会差一截）。
   *  注意 FlatList 的 numColumns 会把每行合成一个虚拟项，getItemLayout 拿到的是**行号**，
   *  不要再除以列数（否则总高度只有真实值的 1/列数，scrollToOffset 会被截断）。 */
  const rowHeight = tileHeight + spacing.s;
  const getItemLayout = useCallback(
    (_: any, rowIndex: number) => ({
      length: rowHeight,
      offset: spacing.m + rowIndex * rowHeight,
      index: rowIndex,
    }),
    [rowHeight],
  );

  // 换了筛选/排序/每页容量就回第一页，否则可能停在一个已经不存在的页码上
  useEffect(() => {
    setPage(0);
  }, [kwApplied, kinds, sortKey, sortAsc, showAll, prefs.columns, prefs.rows, prefs.mode]);

  // 翻页/跳页/改筛选后回到当前页顶部（列表会换成另一批数据，滚动位置不能停在上一页）
  useEffect(() => {
    if (!paged) return;
    listRef.current?.scrollToOffset({ offset: 0, animated: false });
  }, [safePage, paged, kwApplied, kinds, sortKey, sortAsc, showAll, prefs.columns, prefs.rows]);

  const openJump = () => {
    setJumpText(String(safePage + 1));
    setJumpOpen(true);
  };

  const doJump = () => {
    const n = parseInt(jumpText.trim(), 10);
    if (Number.isFinite(n)) setPage(Math.max(0, Math.min(pageCount - 1, n - 1)));
    setJumpOpen(false);
  };

  const scrollTop = () => listRef.current?.scrollToOffset({ offset: 0, animated: true });
  const scrollBottom = () => {
    const totalRows = Math.ceil(rows.length / numColumns);
    const height = spacing.m * 2 + totalRows * tileHeight + Math.max(0, totalRows - 1) * spacing.s;
    listRef.current?.scrollToOffset({ offset: height, animated: true });
  };

  return (
    <View style={styles.screen}>
      {/* 顶部栏 */}
      <View style={[styles.header, { paddingTop: spacing.l + insets.top }]}>
        <View>
          <Text style={styles.title}>物品终端</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <StatusDot ok={connected} />
            <Text style={styles.subtitle}>
              {connected
                ? `${config.ip}:${config.port}`
                : cachedAt
                ? `离线缓存 · ${formatAgo(cachedAt)}`
                : error ?? '连接中…'}
            </Text>
          </View>
        </View>
        <View style={{ flexDirection: 'row', gap: spacing.s }}>
          <TouchableOpacity onPress={() => navigation.navigate('Layout')} style={styles.iconBtn} hitSlop={6}>
            <Ionicons name="grid-outline" size={19} color={colors.textDim} />
          </TouchableOpacity>
          <TouchableOpacity onPress={connect} style={styles.iconBtn}>
            <Ionicons name="refresh" size={20} color={connected ? colors.textDim : colors.accent} />
          </TouchableOpacity>
        </View>
      </View>

      {/* 搜索栏 */}
      <View style={styles.searchWrap}>
        <Ionicons name="search" size={17} color={colors.textFaint} />
        <TextInput
          style={styles.searchInput}
          placeholder="搜索物品名、拼音或首字母…"
          placeholderTextColor={colors.textFaint}
          value={keyword}
          onChangeText={setKeyword}
          autoCorrect={false}
        />
        {keyword ? (
          <TouchableOpacity onPress={() => setKeyword('')}>
            <Ionicons name="close-circle" size={17} color={colors.textFaint} />
          </TouchableOpacity>
        ) : null}
      </View>

      {/* 可合成范围只显示物品；类型开关仅在「全部」范围提供，并随范围切换同步重置。 */}
      {showAll ? (
        <View style={styles.filterRow}>
          {(
            [
              ['item', 'cube', '物品'],
              ['fluid', 'water', '流体'],
              ['essentia', 'flask', '源质'],
            ] as const
          ).map(([key, icon, label]) => {
            const on = kinds[key];
            return (
              <TouchableOpacity
                key={key}
                style={[styles.segBtn, on && styles.segBtnActive]}
                onPress={() => setKinds((prev) => ({ ...prev, [key]: !prev[key] }))}
              >
                <Ionicons name={icon} size={13} color={on ? colors.accent : colors.textDim} />
                <Text style={[styles.segText, on && { color: colors.accent }]}>{label}</Text>
              </TouchableOpacity>
            );
          })}
          <View style={{ flex: 1 }} />
          <TouchableOpacity
            style={styles.segBtn}
            onPress={() => {
              const all = kinds.item && kinds.fluid && kinds.essentia;
              // 全开时收窄到「只看物品」，否则回到全选（不能把三个都设成 !all，那样一个都不剩）
              setKinds(
                all
                  ? { item: true, fluid: false, essentia: false }
                  : { item: true, fluid: true, essentia: true },
              );
            }}
          >
            <Text style={styles.segText}>{kinds.item && kinds.fluid && kinds.essentia ? '只看物品' : '全选'}</Text>
          </TouchableOpacity>
        </View>
      ) : (
        <View style={[styles.filterRow, { paddingHorizontal: 4 }]}>
          <Ionicons name="hammer" size={13} color={colors.accent} />
          <Text style={[styles.segText, { color: colors.accent }]}>仅显示可合成物品，不包含流体与源质</Text>
        </View>
      )}

      {/* 过滤行 */}
      <View style={styles.filterRow}>
        <TouchableOpacity
          style={[styles.segBtn, !showAll && styles.segBtnActive]}
          onPress={() => {
            setShowAll(false);
            setKinds(itemKindsForScope(false));
          }}
        >
          <Ionicons name="hammer" size={13} color={!showAll ? colors.accent : colors.textDim} />
          <Text style={[styles.segText, !showAll && { color: colors.accent }]}>可合成</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segBtn, showAll && styles.segBtnActive]}
          onPress={() => {
            setShowAll(true);
            setKinds(itemKindsForScope(true));
          }}
        >
          <Ionicons name="layers" size={13} color={showAll ? colors.accent : colors.textDim} />
          <Text style={[styles.segText, showAll && { color: colors.accent }]}>全部</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={[styles.segBtn, prefs.grouped && styles.segBtnActive]}
          onPress={() => setGrouped(!prefs.grouped)}
        >
          <Ionicons
            name={prefs.grouped ? 'albums' : 'albums-outline'}
            size={13}
            color={prefs.grouped ? colors.accent : colors.textDim}
          />
          <Text style={[styles.segText, prefs.grouped && { color: colors.accent }]}>分组</Text>
        </TouchableOpacity>
        {prefs.grouped ? (
          <TouchableOpacity
            style={[styles.segBtn, prefs.hideStored && styles.segBtnActive]}
            onPress={() => setHideStored(!prefs.hideStored)}
          >
            <Ionicons
              name={prefs.hideStored ? 'eye-off' : 'eye-outline'}
              size={13}
              color={prefs.hideStored ? colors.accent : colors.textDim}
            />
            <Text style={[styles.segText, prefs.hideStored && { color: colors.accent }]}>隐藏已存</Text>
          </TouchableOpacity>
        ) : null}
        <View style={{ flex: 1 }} />
        <TouchableOpacity
          style={[styles.segBtn, styles.segBtnActive]}
          onPress={() => {
            const order: SortKey[] = ['count', 'name', 'mod'];
            setSortKey(order[(order.indexOf(sortKey) + 1) % 3]);
          }}
        >
          <Ionicons name={sortAsc ? 'arrow-up' : 'arrow-down'} size={13} color={colors.accent} />
          <Text style={[styles.segText, { color: colors.accent }]}>{SORT_LABELS[sortKey]}</Text>
        </TouchableOpacity>
        <TouchableOpacity style={styles.segBtn} onPress={() => setSortAsc(!sortAsc)}>
          <Ionicons name="swap-vertical" size={13} color={colors.textDim} />
        </TouchableOpacity>
      </View>

      {/* 离线提示：有缓存时不遮挡内容，只在顶部说明数据时间 */}
      {!connected && cachedAt ? (
        <View style={styles.offlineBar}>
          <Ionicons name="cloud-offline-outline" size={13} color={colors.warn} />
          <Text style={styles.offlineText} numberOfLines={1}>
            显示 {formatAgo(cachedAt)} 的缓存，正在重连服务器…
          </Text>
        </View>
      ) : null}

      {/* 名称预取、拼音索引预热等后台准备仍在进行时，不阻断已就绪内容的浏览 */}
      {preparing && rows.length > 0 ? (
        <View style={styles.preparingBar}>
          <ActivityIndicator size="small" color={colors.accent} />
          <Text style={styles.preparingText} numberOfLines={1}>
            {preparingLabel}
          </Text>
        </View>
      ) : null}

      {/* 列表 */}
      {loading && rows.length === 0 ? (
        <CenterLoading text="正在拉取网络物品…" />
      ) : preparing && rows.length === 0 ? (
        <CenterLoading text={preparingText} />
      ) : error && !connected && rows.length === 0 ? (
        <EmptyState icon="cloud-offline" title="连接失败" subtitle={error ?? undefined} />
      ) : rows.length === 0 ? (
        <EmptyState icon="cube-outline" title="没有匹配的物品" subtitle={keyword ? '换个关键词试试' : 'ME 网络里没有存储物品'} />
      ) : (
        <View style={{ flex: 1 }}>
          {prefs.grouped ? (
            <FlatList<GroupEntry>
              ref={listRef as any}
              key={'group-' + numColumns + '-' + (prefs.hideStored ? 'hide' : 'show') + '-' + (showNames ? 'names' : 'icons')}
              style={{ flex: 1 }}
              data={groupEntries}
              renderItem={renderGroupEntry}
              keyExtractor={(e) => e.key}
              contentContainerStyle={{ padding: spacing.m, gap: spacing.s }}
              onViewableItemsChanged={onViewableItemsChanged}
              viewabilityConfig={viewabilityConfig}
              initialNumToRender={30}
              maxToRenderPerBatch={24}
              windowSize={7}
              removeClippedSubviews
              ListFooterComponent={
                rows.length > 0 ? (
                  <Text style={styles.listEnd}>
                    {preparing ? `已显示 ${rows.length} 个 · 正在整理，请稍候…` : `共 ${rows.length} 个物品 · 已经到底了`}
                  </Text>
                ) : null
              }
            />
          ) : (
          <FlatList
            ref={listRef}
            key={`grid-${numColumns}-${prefs.mode}-${showNames ? 'names' : 'icons'}`}
            style={{ flex: 1 }}
            data={listData}
            numColumns={numColumns}
            keyExtractor={(r) => r.key}
            renderItem={renderItem}
            contentContainerStyle={{ padding: spacing.m, gap: spacing.s }}
            columnWrapperStyle={{ gap: spacing.s }}
            getItemLayout={getItemLayout}
            onViewableItemsChanged={onViewableItemsChanged}
            viewabilityConfig={viewabilityConfig}
            // 首屏只渲染一屏多一点；图标由可见项回调异步预加载，不在渲染帧内查库
            initialNumToRender={numColumns * 5}
            maxToRenderPerBatch={numColumns * 4}
            windowSize={7}
            removeClippedSubviews
            ListFooterComponent={
              !paged && rows.length > 0 ? (
                <Text style={styles.listEnd}>
                  {preparing ? `已显示 ${rows.length} 个 · 正在整理，请稍候…` : `共 ${rows.length} 个物品 · 已经到底了`}
                </Text>
              ) : null
            }
          />
          )}
          {paged && pageCount > 1 ? (
            <View style={styles.pager}>
              <TouchableOpacity
                style={[styles.pageBtn, safePage === 0 && styles.pageBtnOff]}
                disabled={safePage === 0}
                onPress={() => setPage(Math.max(0, safePage - 1))}
              >
                <Ionicons name="chevron-back" size={16} color={colors.textDim} />
              </TouchableOpacity>
              {/* 点页码弹出跳页输入框 */}
              <TouchableOpacity style={styles.jumpBtn} onPress={openJump} hitSlop={6}>
                <Text style={styles.pageText}>
                  第 {safePage + 1} / {pageCount} 页 · 共 {rows.length} 个
                </Text>
                <Ionicons name="chevron-down" size={12} color={colors.textFaint} />
              </TouchableOpacity>
              <TouchableOpacity
                style={[styles.pageBtn, safePage >= pageCount - 1 && styles.pageBtnOff]}
                disabled={safePage >= pageCount - 1}
                onPress={() => setPage(Math.min(pageCount - 1, safePage + 1))}
              >
                <Ionicons name="chevron-forward" size={16} color={colors.textDim} />
              </TouchableOpacity>
            </View>
          ) : null}
          {/* 无限下滑：右下角一键回顶 / 到底（超过两行才值得显示） */}
          {!paged && rows.length > numColumns * 2 ? (
            <View style={styles.floatCol}>
              <TouchableOpacity style={styles.floatBtn} onPress={scrollTop} activeOpacity={0.75}>
                <Ionicons name="arrow-up" size={19} color={colors.text} />
              </TouchableOpacity>
              <TouchableOpacity style={styles.floatBtn} onPress={scrollBottom} activeOpacity={0.75}>
                <Ionicons name="arrow-down" size={19} color={colors.text} />
              </TouchableOpacity>
            </View>
          ) : null}
        </View>
      )}

      {/* 跳页弹层 */}
      <Modal visible={jumpOpen} transparent animationType="fade" onRequestClose={() => setJumpOpen(false)}>
        <View style={styles.modalMask}>
          <TouchableOpacity style={StyleSheet.absoluteFill} onPress={() => setJumpOpen(false)} />
          <View style={styles.modalCard}>
            <Text style={styles.modalTitle}>跳转到页码</Text>
            <Text style={styles.modalHint}>
              输入 1 – {pageCount} 之间的页码，当前是第 {safePage + 1} 页
            </Text>
            <TextInput
              style={styles.modalInput}
              value={jumpText}
              onChangeText={setJumpText}
              keyboardType="number-pad"
              autoFocus
              selectTextOnFocus
              placeholder={`1 – ${pageCount}`}
              placeholderTextColor={colors.textFaint}
              onSubmitEditing={doJump}
              returnKeyType="go"
            />
            <View style={{ flexDirection: 'row', gap: spacing.s }}>
              <TouchableOpacity style={[styles.modalBtn, styles.modalCancel]} onPress={() => setJumpOpen(false)}>
                <Text style={styles.modalCancelText}>取消</Text>
              </TouchableOpacity>
              <TouchableOpacity style={[styles.modalBtn, styles.modalOk]} onPress={doJump}>
                <Text style={styles.modalOkText}>跳转</Text>
              </TouchableOpacity>
            </View>
          </View>
        </View>
      </Modal>
    </View>
  );
}

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.l,
    paddingTop: spacing.l,
    paddingBottom: spacing.s,
  },
  title: { color: colors.text, fontSize: 22, fontWeight: '800' },
  subtitle: { color: colors.textFaint, fontSize: 11 },
  iconBtn: {
    width: 38,
    height: 38,
    borderRadius: radius.m,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  searchWrap: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.m,
    paddingHorizontal: spacing.m,
    marginHorizontal: spacing.l,
    marginVertical: spacing.s,
  },
  searchInput: { flex: 1, color: colors.text, fontSize: 14, paddingVertical: 10 },
  offlineBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: spacing.l,
    marginBottom: spacing.s,
    paddingHorizontal: spacing.m,
    paddingVertical: 7,
    borderRadius: radius.s,
    backgroundColor: colors.warnSoft,
  },
  offlineText: { color: colors.warn, fontSize: 11, flex: 1 },
  preparingBar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    marginHorizontal: spacing.l,
    marginBottom: spacing.s,
    paddingHorizontal: spacing.m,
    paddingVertical: 7,
    borderRadius: radius.s,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  preparingText: { color: colors.textDim, fontSize: 11, flex: 1 },
  // 条目多时允许换行：窄屏上六个胶囊放不进一行
  filterRow: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: spacing.l,
    paddingBottom: spacing.s,
  },
  segBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segBtnActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  segText: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  pager: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: spacing.m,
    paddingHorizontal: spacing.l,
    paddingVertical: spacing.s,
    borderTopWidth: 1,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  pageBtn: {
    width: 34,
    height: 34,
    borderRadius: radius.s,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  pageBtnOff: { opacity: 0.35 },
  pageText: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  jumpBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 4,
    paddingHorizontal: spacing.m,
    paddingVertical: 8,
    borderRadius: radius.m,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  floatCol: {
    position: 'absolute',
    right: spacing.l,
    bottom: spacing.l,
    gap: spacing.s,
  },
  floatBtn: {
    width: 42,
    height: 42,
    borderRadius: radius.full,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceHigh,
    borderWidth: 1,
    borderColor: colors.border,
    elevation: 4,
    shadowColor: '#000',
    shadowOpacity: 0.25,
    shadowRadius: 6,
    shadowOffset: { width: 0, height: 2 },
  },
  listEnd: { color: colors.textFaint, fontSize: 11, textAlign: 'center', paddingVertical: spacing.l },
  /** 分组视图的段标题 */
  groupHeader: { flexDirection: 'row', alignItems: 'baseline', gap: spacing.s, paddingTop: spacing.m, paddingBottom: 2 },
  groupTitle: { color: colors.text, fontSize: 14, fontWeight: '600' },
  groupCount: { color: colors.textFaint, fontSize: 11 },
  groupNote: { color: colors.accent, fontSize: 11, marginLeft: 'auto' },
  modalMask: {
    flex: 1,
    backgroundColor: 'rgba(0,0,0,0.55)',
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.xl,
  },
  modalCard: {
    width: '100%',
    maxWidth: 330,
    backgroundColor: colors.surface,
    borderRadius: radius.l,
    borderWidth: 1,
    borderColor: colors.border,
    padding: spacing.l,
    gap: spacing.m,
  },
  modalTitle: { color: colors.text, fontSize: 16, fontWeight: '700' },
  modalHint: { color: colors.textFaint, fontSize: 12, lineHeight: 17 },
  modalInput: {
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.m,
    color: colors.text,
    fontSize: 18,
    fontWeight: '700',
    paddingHorizontal: spacing.m,
    paddingVertical: 10,
    textAlign: 'center',
  },
  modalBtn: { flex: 1, borderRadius: radius.m, paddingVertical: 11, alignItems: 'center' },
  modalCancel: { backgroundColor: colors.surfaceAlt, borderWidth: 1, borderColor: colors.border },
  modalCancelText: { color: colors.textDim, fontSize: 14, fontWeight: '600' },
  modalOk: { backgroundColor: colors.accent },
  modalOkText: { color: colors.bg, fontSize: 14, fontWeight: '700' },
}));

const tileStyles = themedStyles((colors) => ({
  /** 外层只负责触摸区与纵向排列；可见卡片仅包住正方形图标区，名称放在卡片外下方 */
  tile: {
    alignItems: 'center',
    justifyContent: 'flex-start',
  },
  iconBox: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.m,
    alignItems: 'center',
    justifyContent: 'center',
  },
  name: {
    color: colors.textDim,
    fontSize: 11,
    lineHeight: 14,
    height: GRID_NAME_HEIGHT - 4,
    marginTop: 4,
    paddingHorizontal: 1,
    textAlign: 'center',
    textAlignVertical: 'center',
    includeFontPadding: false,
    alignSelf: 'stretch',
  },
  count: {
    position: 'absolute',
    right: 0,
    bottom: 0,
    color: colors.text,
    fontSize: 9,
    fontWeight: '700',
    backgroundColor: colors.isDark ? 'rgba(11,14,20,0.85)' : 'rgba(255,255,255,0.9)',
    paddingHorizontal: 4,
    borderRadius: 4,
    overflow: 'hidden',
  },
}));

/** 单个物品格：由 React.memo 隔离，一个物品变化不重建其余格子。 */
const ItemTile = React.memo(function ItemTile({
  item,
  iconSize,
  tileSize,
  tileHeight,
  showNames,
  accent,
  iconVersion,
  onSelect,
}: {
  item: Row;
  iconSize: number;
  tileSize: number;
  tileHeight: number;
  showNames: boolean;
  accent: string;
  /** 仅作为重绘版本号：图标异步写入缓存后递增，让粘性单元格重新读取 */
  iconVersion: number;
  onSelect: (item: Row) => void;
}) {
  void iconVersion;
  const iconState = item.res.peekIcon();
  return (
    <TouchableOpacity
      style={[tileStyles.tile, { width: tileSize, height: tileHeight }]}
      activeOpacity={0.7}
      onPress={() => onSelect(item)}
    >
      <View style={[tileStyles.iconBox, { width: tileSize, height: tileSize }]}>
        {/* 只读已异步加载的图标；未就绪时显示占位，不在渲染帧内同步查库 */}
        <ItemIcon
          uri={iconState ? iconState.icon : null}
          size={iconSize}
          fluid={item.res.isFluid}
          fluidColor={item.res.fluidColor}
          tint={iconState ? iconState.tint : null}
        />
        <View style={{ position: 'absolute', right: 6, bottom: 6 }}>
          <Text style={tileStyles.count}>{formatItemCount(item.count)}</Text>
        </View>
        {item.craftable ? (
          <View style={{ position: 'absolute', right: 4, top: 4 }}>
            <Ionicons name="hammer" size={11} color={accent} />
          </View>
        ) : null}
      </View>
      {showNames ? (
        <Text style={tileStyles.name} numberOfLines={2}>
          {item.label}
        </Text>
      ) : null}
    </TouchableOpacity>
  );
});

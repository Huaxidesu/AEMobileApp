// 物品终端：搜索 + 过滤 + 排序 + 网格浏览
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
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
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useConfig } from '../config';
import { ItemStackResp, CraftingCPUInfo, authFailText, openStream, formatItemCount, parseFrame, request, itemKey } from '../api';
import type { Stream } from '../net/conn';
import { ItemAccumulator, CpuAccumulator, frameError } from '../frames';
import { groupHomeItems, runningInfoOf, runningKeysOf, type HomeSection } from '../homegroups';
import { prefetchNames, resolveItem, ResolvedItem } from '../db';
import { matchesItemSearch, normalizeSearchQuery } from '../itemsearch';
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
}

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
  const [raw, setRaw] = useState<ItemStackResp[]>([]);
  const [connected, setConnected] = useState(false);
  const [showAll, setShowAll] = useState(false);
  const [sortAsc, setSortAsc] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('count');
  const [keyword, setKeyword] = useState('');
  /** 防抖后的归一化关键词：显示名、注册名、全拼与首字母均可匹配 */
  const [kwApplied, setKwApplied] = useState('');
  /** 类型筛选：物品/流体/源质各自独立，可多选（默认全开） */
  const [kinds, setKinds] = useState({ item: true, fluid: true, essentia: true });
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
  /** 已经收到过实时帧：迟到的缓存读取不能覆盖它 */
  const liveRef = useRef(false);

  // 物品列表是最大的一份服务端数据（几千条），按「主网 + 过滤条件」分别落盘
  const cacheKey = `items:${scopeKey(config)}:${showAll ? 'all' : 'craftable'}`;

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

  const connKey = String(showAll);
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
      craftableOnly: !showAll,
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
  }, [config, showAll, cacheKey, connKey]);

  // 只在页面可见时保持连接：SSE 每 600s 推一帧（首帧全量、之后增量），切走就断
  // 4 分钟内切回来且参数没变就不重连，直接用内存里的那份
  useFocusEffect(
    useCallback(() => {
      if (Date.now() - lastAt.current > 240000 || lastKey.current !== connKey) {
        lastKey.current = connKey;
        connect();
      }
      return () => {
        esRef.current?.close();
        esRef.current = null;
      };
    }, [connect, connKey]),
  );

  // 分组视图要显示「正在合成」，才订阅 CPU 列表；关掉分组就不再占一条连接
  const [cpus, setCpus] = useState<CraftingCPUInfo[]>([]);
  const cpuAccRef = useRef(new CpuAccumulator());

  useEffect(() => {
    if (!prefs.grouped || !config.mainnet) {
      setCpus([]);
      return;
    }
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
  }, [prefs.grouped, config]);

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

  /**
   * 第一步：把服务端列表解析成可渲染的行。
   *
   * **只依赖 raw**，不碰筛选/排序 —— 以前这两步挤在同一个 useMemo 里，
   * 点一次「按名称排序」就要把一万七千条重新 resolve 一遍。
    * 显示名和图标都是惰性的（见 db.ts）：这里只是纯 JS 的对象映射，
    * 名称是否预取由下一步的筛选条件决定。
   */
  const base = useMemo(() => {
    const t0 = now();
    const list: Row[] = raw.map((r) => {
      // key 必须带上 nbt：流体滴共用 ae2fc:fluid_drop:0，不带 nbt 的话 771 条流体全是重复 key，
      // FlatList 会把它们当成同一项（只渲染一条，甚至全部丢弃）
      const key = itemKey(r.item_name, r.meta, r.nbt);
      return {
        res: resolveItem(db, { name: r.item_name, meta: r.meta, nbt: r.nbt }),
        count: r.count,
        craftable: r.craftable,
        key,
        mod: r.item_name.split(':')[0] ?? '',
        name: r.item_name,
        meta: r.meta,
        shared: key !== `${r.item_name}|${r.meta}`,
      };
    });
    perfLog('items.resolve', `${raw.length} 条 · ${now() - t0}ms`);
    return list;
  }, [raw, db]);

  /** 第二步：筛选 + 排序。只依赖筛选条件，不重新解析。 */
  const rows: Row[] = useMemo(() => {
    const t0 = now();
    // 显示名称、按名称排序或搜索时才需要显示名：先批量取一次；
    // 隐藏名称且不搜索/不按名称排序的视图仍完全跳过名称查询。
    const needName = prefs.showNames || sortKey === 'name' || !!kwApplied;
    let preMs = 0;
    if (needName) {
      const tp = now();
      prefetchNames(db, raw);
      preMs = now() - tp;
    }
    let list = base;
    // 类型筛选：三类互不影响，可以只留其中一两种
    if (!kinds.item || !kinds.fluid || !kinds.essentia) {
      list = list.filter((r) => (r.res.isFluid ? kinds.fluid : r.res.isEssentia ? kinds.essentia : kinds.item));
    }
    // 显示名 / 注册名 / 全拼 / 拼音首字母过滤（显示名此时已在 nameCache 里，是纯内存读）
    if (kwApplied) {
      list = list.filter((r) => {
        const dn = r.res.dname ?? r.res.name;
        return matchesItemSearch(dn, r.res.name, kwApplied);
      });
    }
    // 原地排序会改到 base，没过滤时必须先拷一份
    if (list === base) list = base.slice();
    const dir = sortAsc ? 1 : -1;
    list.sort((a, b) => {
      let r = 0;
      if (sortKey === 'count') r = a.count - b.count;
      else if (sortKey === 'mod') r = compareText(a.mod, b.mod);
      else r = compareText(a.res.dname ?? a.res.name, b.res.dname ?? b.res.name);
      return r * dir;
    });
    const ms = now() - t0;
    if (ms >= 8) {
      perfLog('items.filterSort', `${list.length}/${base.length} 条 · 取名字 ${preMs}ms · 合计 ${ms}ms`);
    }
    return list;
  }, [base, raw, db, kwApplied, kinds, sortKey, sortAsc, prefs.showNames]);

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

  const renderItem = useCallback(
    ({ item }: { item: Row }) => (
      <TouchableOpacity
        style={[tileStyles.tile, { width: tileSize, height: tileHeight }]}
        activeOpacity={0.7}
        onPress={() =>
          navigation.navigate('ItemDetail', {
            // 详情页只需要这几个字段，传个干净的普通对象过去（不要把惰性 getter 一起带过去）
            item: {
              // ⚠️ 流体行在 resolveItem 里已经被换成了「容器物品」（单元/桶）**只为了显示**。
              // 下单必须用原始的 ae2fc 流体滴：传容器物品过去，服务端会去算「硫酸单元」的配方，
              // 那个配方在 AE 里不存在，计划直接失败（2026-10-29 之前就是这样）。
              name: item.res.original_name ?? item.res.name,
              meta: item.res.original_meta ?? item.res.meta,
              nbt: item.res.nbt ?? undefined,
              count: item.count,
              craftable: item.craftable,
            },
          })
        }
      >
        <View style={[tileStyles.iconBox, { width: tileSize, height: tileSize }]}>
          {/* 图标在这里才第一次被读到 —— 一屏只有二三十个格子，其余条目从不查库 */}
          <ItemIcon
            uri={item.res.icon}
            size={iconSize}
            fluid={item.res.isFluid}
            fluidColor={item.res.fluidColor}
            tint={item.res.aspectTint}
          />
          <View style={{ position: 'absolute', right: 6, bottom: 6 }}>
            <Text style={tileStyles.count}>{formatItemCount(item.count)}</Text>
          </View>
          {item.craftable ? (
            <View style={{ position: 'absolute', right: 4, top: 4 }}>
              <Ionicons name="hammer" size={11} color={colors.accent} />
            </View>
          ) : null}
        </View>
        {showNames ? (
          <Text style={tileStyles.name} numberOfLines={2}>
            {item.res.dname ?? item.res.name}
          </Text>
        ) : null}
      </TouchableOpacity>
    ),
    [iconSize, tileSize, tileHeight, showNames, navigation, colors.accent],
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

      {/* 类型行：物品 / 流体 / 源质 各自独立开关（和下面的「可合成」并列，互不冲突） */}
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

      {/* 过滤行 */}
      <View style={styles.filterRow}>
        <TouchableOpacity style={[styles.segBtn, !showAll && styles.segBtnActive]} onPress={() => setShowAll(false)}>
          <Ionicons name="hammer" size={13} color={!showAll ? colors.accent : colors.textDim} />
          <Text style={[styles.segText, !showAll && { color: colors.accent }]}>可合成</Text>
        </TouchableOpacity>
        <TouchableOpacity style={[styles.segBtn, showAll && styles.segBtnActive]} onPress={() => setShowAll(true)}>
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

      {/* 列表 */}
      {loading && rows.length === 0 ? (
        <CenterLoading text="正在拉取网络物品…" />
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
              initialNumToRender={30}
              maxToRenderPerBatch={24}
              windowSize={7}
              removeClippedSubviews
              ListFooterComponent={
                rows.length > 0 ? <Text style={styles.listEnd}>共 {rows.length} 个物品 · 已经到底了</Text> : null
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
            // 首屏只渲染一屏多一点：每个格子会同步查一次图标（命中 LRU 则零成本），
            // 一次铺太多会让首帧变慢
            initialNumToRender={numColumns * 5}
            maxToRenderPerBatch={numColumns * 4}
            windowSize={7}
            removeClippedSubviews
            ListFooterComponent={
              !paged && rows.length > 0 ? <Text style={styles.listEnd}>共 {rows.length} 个物品 · 已经到底了</Text> : null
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

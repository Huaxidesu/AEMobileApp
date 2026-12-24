// 由 horizon/inventory/derive.cjs 从上游视图生成。
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FlatList,
  Modal,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  TouchableOpacity,
  useWindowDimensions,
  View,
} from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { themedStyles, useTheme, radius, spacing } from '../../upstream/src/theme';
import { card } from '../../upstream/src/theme';
import { useGrid } from '../../upstream/src/gridprefs';
import { groupHomeItems, runningKeysOf, type HomeSection } from '../../upstream/src/homegroups';
import { formatItemCount } from '../../upstream/src/quantity';
import { Chip, EmptyState, StatusDot, CenterLoading, ItemIcon, SettingsGroup, SettingsRow } from '../../upstream/src/components';
import { useInventory } from './useInventory';
import type { Row } from './inventory';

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


type GroupEntry =
  | { kind: 'header'; key: string; section: HomeSection; title: string; count: number; note?: string }
  | { kind: 'tiles'; key: string; tiles: Row[] };


export default function ItemsScreen() {
  const { colors } = useTheme();
  const { prefs, pageSize, setGrouped, setHideStored } = useGrid();
  const win = useWindowDimensions();
  const insets = useSafeAreaInsets();
  const { rows: base, devices, deviceId, loading, error, connected, navigation, refresh,
    picker, setPicker, select, manage, detail, setDetail } = useInventory();
  const [showAll, setShowAll] = useState(true);
  const [sortAsc, setSortAsc] = useState(false);
  const [sortKey, setSortKey] = useState<SortKey>('count');
  const [keyword, setKeyword] = useState('');
  /** 防抖后的关键词：直接拿显示名过滤（物品/流体/源质都能搜到，不查库） */
  const [kwApplied, setKwApplied] = useState('');
  /** 类型筛选：物品/流体/源质各自独立，可多选（默认全开） */
  const [kinds, setKinds] = useState({ item: true, fluid: true, essentia: true });

  /** 当前页（0 起）；过滤/排序/每页容量一变就回到第一页 */
  const [page, setPage] = useState(0);
  /** 翻页模式下「点击页码跳转」的弹层 */
  const [jumpOpen, setJumpOpen] = useState(false);
  const [jumpText, setJumpText] = useState('');
  /** 列表引用：翻页回顶、无限下滑的一键到顶/到底都靠它 */
  const listRef = useRef<FlatList<Row> | null>(null);

  // 搜索防抖
  useEffect(() => {
    const kw = keyword.trim().toLowerCase();
    if (!kw) {
      setKwApplied('');
      return;
    }
    const t = setTimeout(() => setKwApplied(kw), 200);
    return () => clearTimeout(t);
  }, [keyword]);

  const rows: Row[] = useMemo(() => {
    let list = showAll ? base : base.filter((r) => r.craftable);
    // 类型筛选：三类互不影响，可以只留其中一两种
    if (!kinds.item || !kinds.fluid || !kinds.essentia) {
      list = list.filter((r) => (r.res.isFluid ? kinds.fluid : r.res.isEssentia ? kinds.essentia : kinds.item));
    }
    if (kwApplied) {
      list = list.filter((r) => {
        const dn = r.res.dname ?? r.res.name;
        return dn.toLowerCase().includes(kwApplied) || r.res.name.toLowerCase().includes(kwApplied);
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
    return list;
  }, [base, showAll, kwApplied, kinds, sortKey, sortAsc]);

  /** 分组视图的数据：段标题 + 每行格子。段内顺序沿用上面的排序结果 */
  const groupEntries: GroupEntry[] = useMemo(() => {
    if (!prefs.grouped) return [];
    const groups = groupHomeItems(rows, runningKeysOf([]), { hideStored: prefs.hideStored });
    const entries: GroupEntry[] = [];
    for (const g of groups) {
      entries.push({ kind: 'header', key: `h:${g.section}`, section: g.section, title: g.title, count: g.items.length });
      for (let i = 0; i < g.items.length; i += prefs.columns) {
        entries.push({ kind: 'tiles', key: `r:${g.section}:${i}`, tiles: g.items.slice(i, i + prefs.columns) });
      }
    }
    return entries;
  }, [prefs.grouped, prefs.hideStored, prefs.columns, rows]);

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
  /** 格子固定成正方形，最后一行不满时不会被 flex 拉宽（不自动缩放） */
  const tileSize = Math.floor(tileW);
  const iconSize = Math.round(Math.max(14, Math.min(40, tileSize * 0.52)));

  const renderItem = useCallback(
    ({ item }: { item: Row }) => (
      <TouchableOpacity
        style={[tileStyles.tile, { width: tileSize, height: tileSize }]}
        activeOpacity={0.7}
        onPress={() => setDetail(item)}
        accessibilityLabel={item.res.dname + ' ' + item.count}
      >
        <Text numberOfLines={2} style={{ fontSize: Math.min(12, iconSize), textAlign: 'center', color: colors.text, paddingHorizontal: 3 }}>
          {item.res.dname}
        </Text>
        <View style={{ position: 'absolute', right: 6, bottom: 6 }}>
          <Text style={tileStyles.count}>{formatItemCount(item.count)}</Text>
        </View>
        {item.craftable ? (
          <View style={{ position: 'absolute', right: 4, top: 4 }}>
            <Ionicons name="hammer" size={11} color={colors.accent} />
          </View>
        ) : null}
      </TouchableOpacity>
    ),
    [iconSize, tileSize, setDetail, colors.text, colors.accent],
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
  const rowHeight = tileSize + spacing.s;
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
  }, [kwApplied, kinds, sortKey, sortAsc, showAll, deviceId, prefs.columns, prefs.rows, prefs.mode]);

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
    const height = spacing.m * 2 + totalRows * tileSize + Math.max(0, totalRows - 1) * spacing.s;
    listRef.current?.scrollToOffset({ offset: height, animated: true });
  };

  return (
    <View style={styles.screen}>
      {/* 顶部栏 */}
      <View style={[styles.header, { paddingTop: spacing.l + insets.top }]}>
        <TouchableOpacity style={{ flex: 1 }} onPress={() => setPicker(true)} accessibilityLabel="切换 ME 设备">
          <Text style={styles.title}>物品终端</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <StatusDot ok={connected} />
            <Text numberOfLines={1} style={[styles.subtitle, { flexShrink: 1 }]}>{deviceId || 'ME 设备'}</Text>
            <Ionicons name="chevron-down" size={12} color={colors.textFaint} />
          </View>
        </TouchableOpacity>
        <View style={{ flexDirection: 'row', gap: spacing.s }}>
          <TouchableOpacity onPress={() => navigation.navigate('Layout')} style={styles.iconBtn} hitSlop={6}>
            <Ionicons name="grid-outline" size={19} color={colors.textDim} />
          </TouchableOpacity>
          <TouchableOpacity onPress={refresh} style={styles.iconBtn}>
            <Ionicons name="refresh" size={20} color={connected ? colors.textDim : colors.accent} />
          </TouchableOpacity>
        </View>
      </View>

      {/* 搜索栏 */}
      <View style={styles.searchWrap}>
        <Ionicons name="search" size={17} color={colors.textFaint} />
        <TextInput
          style={styles.searchInput}
          placeholder="搜索物品名称…"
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

      {loading ? (
        <CenterLoading text="正在拉取网络物品…" />
      ) : error ? (
        <EmptyState icon="cloud-offline" title={error} subtitle={connected ? '点击右上角刷新重试' : undefined} />
      ) : !deviceId ? (
        <ScrollView contentContainerStyle={{ padding: spacing.l }}>
          {!devices.length ? <EmptyState icon="cube-outline" title="没有可用的 ME 设备" /> : null}
          {deviceList()}
        </ScrollView>
      ) : prefs.grouped && rows.length && !groupEntries.length ? (
        <EmptyState icon="eye-off-outline" title="已隐藏存储物品" />
      ) : rows.length === 0 ? (
        <EmptyState icon="cube-outline" title="没有匹配的物品" subtitle={base.length ? '换个关键词或筛选条件试试' : 'ME 网络里没有存储物品'} />
      ) : (
        <View style={{ flex: 1 }}>
          {prefs.grouped ? (
            <FlatList<GroupEntry>
              ref={listRef as any}
              key={'group-' + numColumns + '-' + (prefs.hideStored ? 'hide' : 'show')}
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
            key={`grid-${numColumns}-${prefs.mode}`}
            style={{ flex: 1 }}
            data={listData}
            numColumns={numColumns}
            keyExtractor={(r) => r.key}
            renderItem={renderItem}
            contentContainerStyle={{ padding: spacing.m, gap: spacing.s }}
            columnWrapperStyle={{ gap: spacing.s }}
            getItemLayout={getItemLayout}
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

      <Modal visible={picker || !!detail} transparent animationType="fade" onRequestClose={close}>
        <View style={styles.modalMask}>
          <TouchableOpacity style={StyleSheet.absoluteFill} onPress={close} />
          <ScrollView style={{ flexGrow: 0, width: '100%', maxHeight: '85%' }}>
            {detail ? <ReadOnlyDetail raw={detail} /> : deviceList()}
            <TouchableOpacity style={[styles.modalBtn, styles.modalCancel]} onPress={close}>
              <Text style={styles.modalCancelText}>关闭</Text>
            </TouchableOpacity>
          </ScrollView>
        </View>
      </Modal>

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

  function close() {
    setPicker(false);
    setDetail(null);
  }

  function deviceList() {
    return (
      <SettingsGroup title="选择 ME 设备">
        {devices.map((d) => (
          <SettingsRow key={d.deviceId} icon="server-outline" label={d.deviceId}
            detail={d.nodeId == null ? undefined : '节点 ' + d.nodeId}
            value={deviceId === d.deviceId ? '当前设备' : undefined} onPress={() => select(d.deviceId)} />
        ))}
        <SettingsRow icon="settings-outline" label="管理 ME 设备" onPress={manage} divider={false} />
      </SettingsGroup>
    );
  }
}

function ReadOnlyDetail({ raw }: { raw: Row }) {
  const { colors } = useTheme();
  const resolved = raw.res;
  const { isFluid, isEssentia } = resolved;
  return (
        <View style={[card, { alignItems: 'center', padding: spacing.xl, gap: spacing.m }]}>
          <ItemIcon uri={null} size={80} fluid={isFluid} />
          <Text style={{ color: colors.text, fontSize: 20, fontWeight: '700', textAlign: 'center' }}>{resolved.dname ?? resolved.name}</Text>
          <View style={{ flexDirection: 'row', gap: spacing.s, flexWrap: 'wrap', justifyContent: 'center' }}>
            <Chip label={`当前存量 ${formatItemCount(raw.count)}${isFluid ? ' mB' : ''}`} tone="accent" icon="cube-outline" />
            {resolved.craftable == null ? null : raw.craftable ? <Chip label="可合成" tone="ok" icon="hammer" /> : <Chip label="不可合成" tone="neutral" />}
            {isFluid ? <Chip label="流体" tone="accent2" icon="water" /> : null}
            {isEssentia ? <Chip label="源质要素" tone="accent2" icon="flask" /> : null}
          </View>
          <Text style={{ color: colors.textFaint, fontSize: 11 }}>
            {resolved.name}{resolved.meta == null ? '' : ':' + resolved.meta}
          </Text>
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
  tile: {
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.m,
    alignItems: 'center',
    justifyContent: 'center',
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

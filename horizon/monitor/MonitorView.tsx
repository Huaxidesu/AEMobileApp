// 由 derive.cjs 从上游监控页生成，修改适配规则后重新生成。
import React, { Suspense, useMemo, useState } from 'react';
import { chartSeries, PUSH_SECONDS, type NetworkNode } from './metrics';
import { Dimensions, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { themedStyles, useTheme, Palette, radius, spacing, card } from '../../upstream/src/theme';
import { Chip, ProgressBar, Segmented, StatusDot } from '../../upstream/src/components';
import { ChartRange, useMonitorPrefs, WorldFilter } from '../../upstream/src/monitorprefs';

/**
 * 曲线本身懒加载：echarts 一进启动路径就会常驻（实测多占 ~60MB）。
 * 只有真的收到数据时才把 MonitorChart 拉进来。
 */
const MonitorChart = React.lazy(() => import('./MonitorChart'));

function msptColor(v: number, c: Palette): string {
  if (v < 30) return c.ok;
  if (v < 50) return c.warn;
  return c.bad;
}

function tpsColor(v: number, c: Palette): string {
  if (v >= 19.5) return c.ok;
  if (v >= 17) return c.warn;
  return c.bad;
}

function verdict(mspt: number): string {
  if (mspt <= 0) return '等待数据';
  if (mspt < 25) return '流畅';
  if (mspt < 45) return '轻微卡顿';
  if (mspt < 60) return '卡顿';
  return '严重卡顿';
}

function clockOf(t: number): string {
  const d = new Date(t);
  return `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}:${String(d.getSeconds()).padStart(2, '0')}`;
}

interface Props {
  nodes: NetworkNode[];
  node?: NetworkNode;
  select: (nodeId: number) => void;
  notice: string;
  onManage: () => void;
}

export default function MonitorView({ nodes, node, select, notice, onManage }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const [prefs, setPrefs] = useMonitorPrefs();
  const [metric, setMetric] = useState<'mspt' | 'tps'>('mspt');
  const [showAll, setShowAll] = useState(false);
  const [expanded, expand] = useState<number | null>(null);
  const srv = node?.frame;
  const rows = srv?.dims ?? [];
  const lags = (node?.samples ?? []).flatMap(({ t, max }) => max != null && max > 50 ? [{ t, max }] : []).slice(-5).reverse();

  const worlds = useMemo(() => {
    const list = rows.filter((w) =>
      prefs.filter === 'personal' ? w.pm : prefs.filter === 'occupied' ? (w.p ?? 0) > 0 : true,
    );
    // 已检测的永远排在未检测的前面，组内按 mspt 排；未检测的按人数/家园/维度号排，免得乱跳
    list.sort((a, b) => {
      const at = a.tick ? 1 : 0;
      const bt = b.tick ? 1 : 0;
      if (at !== bt) return bt - at;
      if (at === 1) {
        const av = a.tick!.mspt;
        const bv = b.tick!.mspt;
        if (av !== bv) return prefs.sort === 'desc' ? bv - av : av - bv;
      } else {
        if (a.p !== b.p) return (b.p ?? -1) - (a.p ?? -1);
        if (a.pm !== b.pm) return Number(b.pm) - Number(a.pm);
      }
      return a.id - b.id;
    });
    return list;
  }, [rows, prefs.filter, prefs.sort]);

  const maxMspt = useMemo(() => {
    let m = 0;
    for (const w of worlds) if (w.tick && w.tick.mspt > m) m = w.tick.mspt;
    return m;
  }, [worlds]);

  const viewWorld = rows.find(w => w.id === expanded && w.tick);
  const viewDim = viewWorld?.id ?? null;
  const chartPoints = chartSeries(node, viewDim, metric, prefs.range, Date.now());

  // 卡片左右各有 margin + padding，图表宽度按屏幕实宽计算，不要硬编码
  const chartWidth = Math.max(200, Math.min(Dimensions.get('window').width - spacing.l * 4 - 2, 560));
  /** 图表上方两个分段控件的宽度（各占一半，留出 gap） */
  const segWidth = (chartWidth - spacing.s) / 2;

  const connected = !notice && !!node && !node.offline;
  const statusText = notice || (connected ? '实时 · 每 ' + PUSH_SECONDS + ' 秒' : '节点离线');
  const srvMspt = srv?.mspt;
  const srvTps = srv?.tps;

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ paddingBottom: insets.bottom + spacing.xxl }}>
      <View style={[styles.header, { paddingTop: spacing.l + insets.top }]}>
        <View style={{ flexShrink: 1 }}>
          <Text style={styles.title}>服务器监控</Text>
          <View style={styles.statusRow}>
            <StatusDot ok={connected} />
            <Text style={styles.subtitle} numberOfLines={2}>{statusText}{!connected && srv ? ' · 缓存' : ''}</Text>
          </View>
        </View>
        <Chip label={`每 ${PUSH_SECONDS} 秒`} tone="neutral" icon="time-outline" />
      </View>

      {nodes.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.l, paddingBottom: spacing.m }}>
          <Segmented
            options={nodes.map(n => ({ key: String(n.nodeId), label: n.name + ' #' + n.nodeId + (n.offline ? ' · 离线' : '') }))}
            value={String(node?.nodeId)}
            onChange={key => { select(Number(key)); expand(null); setShowAll(false); }}
            style={{ width: Math.max(chartWidth + 2 * spacing.l, nodes.length * 148) }}
          />
        </ScrollView>
      )}

      {/* ---------------- 总览 ---------------- */}
      <View style={[card, styles.card]}>
        <View style={{ flexDirection: 'row' }}>
          <View style={{ flex: 1 }}>
            <Text style={styles.metricLabel}>TPS</Text>
            <Text style={[styles.bigValue, { color: srvTps != null ? tpsColor(srvTps, colors) : colors.textFaint }]}>
              {srvTps != null ? srvTps.toFixed(2) : '--'}
            </Text>
            <Text style={[styles.hint, { color: srvMspt != null ? msptColor(srvMspt, colors) : colors.textFaint }]}>
              {verdict(srvMspt ?? 0)}
            </Text>
          </View>
          <View style={styles.vDivider} />
          <View style={{ flex: 1 }}>
            <Text style={styles.metricLabel}>MSPT</Text>
            <Text style={[styles.bigValue, { color: srvMspt != null ? msptColor(srvMspt, colors) : colors.textFaint }]}>
              {srvMspt != null ? srvMspt.toFixed(1) : '--'}
              <Text style={styles.unit}>ms</Text>
            </Text>
            <Text style={styles.hint}>
              峰值 {srv?.max != null ? srv.max.toFixed(0) : '--'}ms · {srv?.players ?? '--'} 人在线
            </Text>
          </View>
        </View>

        <View style={styles.chartBar}>
          {/* ⚠️ 宽度直接给 Segmented（它有 style），不要在外层套 flex:1 的 View —— 包裹层高度会是 0，点击无效 */}
          <Segmented
            style={{ width: segWidth }}
            options={[
              { key: 'mspt', label: 'MSPT' },
              { key: 'tps', label: 'TPS' },
            ]}
            value={metric}
            onChange={(k) => setMetric(k as 'mspt' | 'tps')}
          />
          <Segmented
            style={{ width: segWidth }}
            options={[
              { key: '5m', label: '5 分钟' },
              { key: '15m', label: '15 分钟' },
            ]}
            value={prefs.range}
            onChange={(k) => setPrefs({ range: k as ChartRange })}
          />
        </View>

        <View style={{ marginTop: spacing.s }}>
          {chartPoints.length > 0 ? (
            <Suspense fallback={<View style={{ height: 170 }} />}>
              <MonitorChart
                points={chartPoints}
                unit={metric}
                threshold={metric === 'mspt' ? 50 : undefined}
                width={chartWidth}
              />
            </Suspense>
          ) : (
            <View style={styles.chartEmpty}>
              <Text style={styles.emptyText}>{notice || (node?.offline ? '节点离线' : '等待数据…')}</Text>
            </View>
          )}
        </View>

        <View style={styles.chartFoot}>
          <Ionicons name={viewDim == null ? 'globe-outline' : 'earth-outline'} size={12} color={colors.textFaint} />
          <Text style={styles.chartFootText} numberOfLines={1}>
            {viewDim == null ? '全服' : viewWorld?.d ?? `DIM${viewDim}`}
          </Text>
          {srv && <Text style={styles.chartFootText}>更新于 {clockOf(srv.t)}</Text>}
          {viewDim == null ? null : (
            <TouchableOpacity onPress={() => expand(null)}>
              <Text style={[styles.chartFootLink, { color: colors.accent }]}>切回全服</Text>
            </TouchableOpacity>
          )}
        </View>
      </View>

      {/* ---------------- 世界列表 ---------------- */}
      <View style={[card, styles.card]}>
        <View style={styles.cardHead}>
          <Text style={styles.cardTitle}>世界</Text>
          <TouchableOpacity
            style={styles.sortBtn}
            onPress={() => setPrefs({ sort: prefs.sort === 'desc' ? 'asc' : 'desc' })}
          >
            <Ionicons
              name={prefs.sort === 'desc' ? 'arrow-down-outline' : 'arrow-up-outline'}
              size={13}
              color={colors.textDim}
            />
            <Text style={styles.sortText}>{prefs.sort === 'desc' ? '高 → 低' : '低 → 高'}</Text>
          </TouchableOpacity>
        </View>

        <View style={{ marginTop: spacing.s }}>
          <Segmented
            options={[
              { key: 'all', label: '全部' },
              { key: 'personal', label: '只看家园' },
              { key: 'occupied', label: '有人的' },
            ]}
            value={prefs.filter}
            onChange={(k) => setPrefs({ filter: k as WorldFilter })}
          />
        </View>

        {worlds.length === 0 ? (
          <Text style={[styles.emptyText, { marginTop: spacing.m }]}>
            {rows.length ? '这个筛选条件下没有世界' : notice || (node?.offline ? '节点离线' : '暂无世界数据')}
          </Text>
        ) : (
          (showAll ? worlds : worlds.slice(0, 25)).map((w) => {
            const t = w.tick;
            const active = viewDim === w.id;
            const bar = t && maxMspt > 0 ? t.mspt / maxMspt : 0;
            return (
              <TouchableOpacity
                key={w.id}
                activeOpacity={0.7}
                disabled={!t}
                onPress={() => expand(active ? null : w.id)}
                style={[styles.row, active && { backgroundColor: colors.surfaceAlt }]}
              >
                <View style={styles.rowTop}>
                  <View style={[styles.dot, { backgroundColor: t ? msptColor(t.mspt, colors) : colors.border }]} />
                  <Text style={styles.rowName} numberOfLines={1}>
                    {w.d}
                  </Text>
                  {w.pm ? <Chip label="家园" tone="accent2" /> : null}
                  <View style={{ flex: 1 }} />
                  {t ? (
                    <>
                      <Text style={[styles.rowTps, { color: tpsColor(t.tps, colors) }]}>{t.tps.toFixed(2)}</Text>
                      <Text style={[styles.rowMspt, { color: msptColor(t.mspt, colors) }]}>
                        {t.mspt.toFixed(1)}ms
                      </Text>
                    </>
                  ) : (
                    <Text style={styles.rowDetect}>暂无检测数据</Text>
                  )}
                </View>
                <View style={styles.rowSubLine}>
                  <Text style={styles.rowSub} numberOfLines={1}>
                    {w.p ?? '--'} 人 · DIM{w.id}
                  </Text>
                </View>
                {t ? <ProgressBar ratio={bar} tone={msptColor(t.mspt, colors)} height={3} /> : null}
              </TouchableOpacity>
            );
          })
        )}

        {worlds.length > 25 ? (
          <TouchableOpacity style={styles.moreBtn} onPress={() => setShowAll((v) => !v)}>
            <Text style={[styles.moreText, { color: colors.accent }]}>
              {showAll ? '收起' : `还有 ${worlds.length - 25} 个世界，展开`}
            </Text>
          </TouchableOpacity>
        ) : null}

        <Text style={styles.footnote}>
          世界的 TPS 是按该世界每 tick 耗时折算的：20.00 表示它不是瓶颈。点按有数据的世界查看本地采样曲线。
        </Text>
      </View>

      {/* ---------------- 卡顿记录 ---------------- */}
      {lags.length > 0 ? (
        <View style={[card, styles.card]}>
          <Text style={styles.cardTitle}>最近卡顿</Text>
          {lags.map((l) => (
            <View key={l.t} style={styles.lagRow}>
              <Text style={styles.lagTime}>{clockOf(l.t)}</Text>
              <Text style={[styles.lagValue, { color: colors.bad }]}>峰值 {l.max.toFixed(0)}ms</Text>
              <View style={{ flex: 1 }} />
              <Text style={styles.lagHint}>单 tick 超过 50ms</Text>
            </View>
          ))}
        </View>
      ) : null}

      <View style={[card, styles.card]}>
        <Text style={styles.cardTitle}>服务器</Text>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: spacing.s, marginTop: spacing.s }}>
          {node && <Chip label={node.name + ' #' + node.nodeId} tone="accent" icon="server-outline" />}
          <TouchableOpacity accessibilityRole="button" onPress={onManage}>
            <Chip label="服务器管理" tone="neutral" icon="settings-outline" />
          </TouchableOpacity>
        </View>
      </View>
    </ScrollView>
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
  statusRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 },
  subtitle: { color: colors.textFaint, fontSize: 11 },
  card: { marginHorizontal: spacing.l, marginBottom: spacing.m, padding: spacing.l },
  cardHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  cardTitle: { color: colors.text, fontSize: 14, fontWeight: '700' },
  metricLabel: { color: colors.textFaint, fontSize: 10, letterSpacing: 1 },
  bigValue: { fontSize: 30, fontWeight: '800', marginTop: 2 },
  unit: { fontSize: 13, fontWeight: '600' },
  hint: { color: colors.textDim, fontSize: 11, marginTop: 1 },
  vDivider: { width: 1, backgroundColor: colors.border, marginHorizontal: spacing.m },
  chartBar: {
    flexDirection: 'row',
    marginTop: spacing.m,
    gap: spacing.s,
  },
  chartEmpty: { height: 170, alignItems: 'center', justifyContent: 'center' },
  emptyText: { color: colors.textFaint, fontSize: 12 },
  chartFoot: { flexDirection: 'row', alignItems: 'center', gap: 5, marginTop: spacing.s },
  chartFootText: { color: colors.textFaint, fontSize: 11, flexShrink: 1 },
  chartFootLink: { fontSize: 11, fontWeight: '700', marginLeft: spacing.s },
  sortBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 3,
    paddingHorizontal: spacing.s,
    paddingVertical: 4,
    borderRadius: radius.s,
    backgroundColor: colors.surfaceAlt,
  },
  sortText: { color: colors.textDim, fontSize: 11 },
  row: {
    marginTop: spacing.s,
    paddingVertical: spacing.s,
    paddingHorizontal: spacing.s,
    borderRadius: radius.m,
    gap: 3,
  },
  rowTop: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  dot: { width: 7, height: 7, borderRadius: 4 },
  rowName: { color: colors.text, fontSize: 13, fontWeight: '600', flexShrink: 1 },
  rowTps: { fontSize: 13, fontWeight: '800' },
  rowMspt: { fontSize: 12, fontWeight: '700', marginLeft: spacing.s },
  rowDetect: { color: colors.textFaint, fontSize: 11 },
  rowSubLine: { flexDirection: 'row', alignItems: 'center', marginLeft: 13 },
  rowSub: { color: colors.textFaint, fontSize: 10 },
  footnote: { color: colors.textFaint, fontSize: 10, lineHeight: 16, marginTop: spacing.m },
  moreBtn: { alignItems: 'center', paddingVertical: spacing.s, marginTop: spacing.xs },
  moreText: { fontSize: 12, fontWeight: '700' },
  lagRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.s, marginTop: spacing.s },
  lagTime: { color: colors.textDim, fontSize: 12 },
  lagValue: { fontSize: 12, fontWeight: '700' },
  lagHint: { color: colors.textFaint, fontSize: 10 },
}));

// 在 HorizonMobile 下运行 node horizon/monitor/derive.cjs，更新后核对生成差异。
const { readFileSync, writeFileSync } = require('node:fs');
const { join } = require('node:path');
const source = file => readFileSync(join(__dirname, '../../upstream/src/screens', file), 'utf8').replace(/\r\n/g, '\n');
const header = '// 由 derive.cjs 从上游监控页生成，修改适配规则后重新生成。\n';
let view = source('MonitorScreen.tsx');
function replace(from, to) {
  if (!view.includes(from)) throw new Error('上游结构变更，请核对 ' + from);
  view = view.replaceAll(from, () => to);
}
function section(from, end, to) {
  const start = view.indexOf(from);
  const stop = view.indexOf(end, start + 1);
  if (start < 0 || stop < 0) throw new Error('上游区块变更，请核对 ' + from);
  view = view.slice(0, start) + to + view.slice(stop);
}

section('// 服务器监控', 'import { Dimensions', `import React, { Suspense, useMemo, useState } from 'react';
import { chartSeries, PUSH_SECONDS, type NetworkNode } from './metrics';
`);
replace("import { useFocusEffect } from '@react-navigation/native';\n", '');
section('import { useConfig', 'import { themedStyles', '');
replace("from '../", "from '../../upstream/src/");
section('/** 15 分钟', 'function msptColor', '');
section('/** 由 mspt', 'function verdict', '');
section('function lastOf', 'function clockOf', '');
section('export default function MonitorScreen', '  const worlds = useMemo', `interface Props {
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

`);
replace('w.pm === 1', 'w.pm');
replace('w.p > 0', '(w.p ?? 0) > 0');
replace('if (a.p !== b.p) return b.p - a.p;', 'if (a.p !== b.p) return (b.p ?? -1) - (a.p ?? -1);');
replace('return b.pm - a.pm;', 'return Number(b.pm) - Number(a.pm);');
section('  /** 当前曲线', '  // 卡片左右', `  const viewWorld = rows.find(w => w.id === expanded && w.tick);
  const viewDim = viewWorld?.id ?? null;
  const chartPoints = chartSeries(node, viewDim, metric, prefs.range, Date.now());

`);
section('  const onRow =', '  return (\n    <ScrollView', `  const connected = !notice && !!node && !node.offline;
  const statusText = notice || (connected ? '实时 · 每 ' + PUSH_SECONDS + ' 秒' : '节点离线');
  const srvMspt = srv?.mspt;
  const srvTps = srv?.tps;

`);
replace('<View>\n          <Text style={styles.title}>', '<View style={{ flexShrink: 1 }}>\n          <Text style={styles.title}>');
replace('<Text style={styles.subtitle}>{statusText}', "<Text style={styles.subtitle} numberOfLines={2}>{statusText}{!connected && srv ? ' · 缓存' : ''}");
replace('      {/* ---------------- 总览', `      {nodes.length > 1 && (
        <ScrollView horizontal showsHorizontalScrollIndicator={false} contentContainerStyle={{ paddingHorizontal: spacing.l, paddingBottom: spacing.m }}>
          <Segmented
            options={nodes.map(n => ({ key: String(n.nodeId), label: n.name + ' #' + n.nodeId + (n.offline ? ' · 离线' : '') }))}
            value={String(node?.nodeId)}
            onChange={key => { select(Number(key)); expand(null); setShowAll(false); }}
            style={{ width: Math.max(chartWidth + 2 * spacing.l, nodes.length * 148) }}
          />
        </ScrollView>
      )}

      {/* ---------------- 总览`);
replace('srvMspt ?', 'srvMspt != null ?');
replace('srvTps ?', 'srvTps != null ?');
replace('verdict(srvMspt)', 'verdict(srvMspt ?? 0)');
replace('srv?.max ?', 'srv?.max != null ?');
replace('srv?.players ?? 0', "srv?.players ?? '--'");
replace("unavailable ? '服务端还没接入 tick 数据' : '等待数据…'", "notice || (node?.offline ? '节点离线' : '等待数据…')");
replace('setPrefs({ expanded: null })', 'expand(null)');
replace("{viewDim == null ? null : (", `{srv && <Text style={styles.chartFootText}>更新于 {clockOf(srv.t)}</Text>}
          {viewDim == null ? null : (`);
replace("meta.length ? '这个筛选条件下没有世界' : '等待服务端数据…'", "rows.length ? '这个筛选条件下没有世界' : notice || (node?.offline ? '节点离线' : '暂无世界数据')");
replace('prefs.expanded === w.id', 'viewDim === w.id');
replace('onPress={() => onRow(w)}', 'disabled={!t}\n                onPress={() => expand(active ? null : w.id)}');
section('                  ) : w.tracked', '                  )}', `                  ) : (
                    <Text style={styles.rowDetect}>暂无检测数据</Text>
`);
section('                    {w.n &&', '                  </Text>', `                    {w.p ?? '--'} 人 · DIM{w.id}
`);
section('          世界的 TPS', '        </Text>', `          世界的 TPS 是按该世界每 tick 耗时折算的：20.00 表示它不是瓶颈。点按有数据的世界查看本地采样曲线。
`);
section('          <Chip label={`${config.ip}', '        </View>', `          {node && <Chip label={node.name + ' #' + node.nodeId} tone="accent" icon="server-outline" />}
          <TouchableOpacity accessibilityRole="button" onPress={onManage}>
            <Chip label="服务器管理" tone="neutral" icon="settings-outline" />
          </TouchableOpacity>
`);
if (/useConfig|openStream|from ['"].*\/(api|net|cache)/.test(view)) throw new Error('请检查上游网络依赖');
const screen = view;

// 维度数据可缺少峰值，保留均值曲线，缺失的峰值不绘制。
view = source('MonitorChart.tsx');
section('// TPS / MSPT', 'import React', '');
replace("from '../theme'", "from '../../upstream/src/theme'");
replace('max: number;', 'max?: number;');
replace('vals.push(p.max);', 'if (p.max != null) vals.push(p.max);');
replace('p ? Number(p.max', 'p?.max != null ? Number(p.max');
const check = process.argv.includes('--check');
for (const [file, content] of [['MonitorView.tsx', screen], ['MonitorChart.tsx', view]]) {
  const path = join(__dirname, file);
  if (!check) {
    writeFileSync(path, header + content);
  } else if (readFileSync(path, 'utf8').replace(/\r\n/g, '\n') !== header + content) {
    console.error(file + ' 与生成结果不一致，请运行 node horizon/monitor/derive.cjs');
    process.exitCode = 1;
  }
}

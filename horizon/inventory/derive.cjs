// 从本仓上游副本提取展示层。更新后运行 node horizon/inventory/derive.cjs，再检查差异。
const fs = require('node:fs');
const path = require('node:path');
function extract(name) {
  const source = fs.readFileSync(path.join(__dirname, '../../upstream/src/screens', name + 'Screen.tsx'), 'utf8').replace(/\r\n/g, '\n');
  return (start, end) => {
    const a = source.indexOf(start);
    const b = end ? source.indexOf(end, a + start.length) : source.length;
    if (a < 0 || b < 0) throw new Error(name + ' 上游片段已变化：' + start + ' → ' + end);
    return source.slice(a, b);
  };
}
function emit(name, content) {
  const file = path.join(__dirname, name + 'Screen.tsx');
  if (/openStream|useSQLiteContext|useConfig|\brequest\(|\.req\(|PlanReview/.test(content)) throw new Error('禁止引入数据操作');
  const text = '// 由 horizon/inventory/derive.cjs 从上游视图生成。\n' + content.trimEnd() + '\n';
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(file, 'utf8').replace(/\r\n/g, '\n') !== text) throw new Error(name + ' 需重新生成');
  } else fs.writeFileSync(file, text);
}
const item = extract('Items');
const craft = extract('Craft');
const detail = extract('ItemDetail');
const common = `import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { themedStyles, useTheme, radius, spacing } from '../../upstream/src/theme';`;

emit('Craft', `import React from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
${common}
import { EmptyState, StatusDot } from '../../upstream/src/components';
import { useApp } from '../../src/ui/nav';

export default function CraftScreen() {
  const { connected } = useApp();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
${craft('  return (\n    <View style={styles.screen}', '            <Text style={styles.subtitle}>')}            <Text style={styles.subtitle}>{connected ? '已连接' : '连接已断开'}</Text>
          </View>
        </View>
        <TouchableOpacity disabled style={styles.refresh}>
          <Ionicons name="refresh" size={20} color={colors.textFaint} />
        </TouchableOpacity>
      </View>

      <FlatList
        data={[]}
        renderItem={null}
        ${craft('contentContainerStyle={{ padding: spacing.l, gap: spacing.m }}', '        ListEmptyComponent')}        ListEmptyComponent={<EmptyState icon="hardware-chip-outline" title="当前服务器不支持合成" />}
      />
    </View>
  );
}

${craft('const styles = themedStyles', '  mask:')}}));`);

const card = detail('        <View style={[card,', '        <View style={{ gap: spacing.s }}>')
  .replace(/<ItemIcon .*?\/>/, '<ItemIcon uri={null} size={80} fluid={isFluid} />')
  .replace('{raw.craftable ?', '{resolved.craftable == null ? null : raw.craftable ?')
  .replace(/            \{resolved.original_name.*\n.*\n/, "            {resolved.name}{resolved.meta == null ? '' : ':' + resolved.meta}\n");

emit('Items', `${item('import React', 'import { useSQLiteContext').replace('  Modal,', '  Modal,\n  ScrollView,')}${common}
import { card } from '../../upstream/src/theme';
import { useGrid } from '../../upstream/src/gridprefs';
import { groupHomeItems, runningKeysOf, type HomeSection } from '../../upstream/src/homegroups';
import { formatItemCount } from '../../upstream/src/quantity';
import { Chip, EmptyState, StatusDot, CenterLoading, ItemIcon, SettingsGroup, SettingsRow } from '../../upstream/src/components';
import { useInventory } from './useInventory';
import type { Row } from './inventory';

${item('type SortKey', '/**\n * 列表行')}
${item('type GroupEntry', 'export default')}
export default function ItemsScreen() {
${item('  const { colors }', '  const db =')}  const insets = useSafeAreaInsets();
  const { rows: base, devices, deviceId, loading, error, connected, navigation, refresh,
    picker, setPicker, select, manage, detail, setDetail } = useInventory();
  const [showAll, setShowAll] = useState(true);
${item('  const [sortAsc', '  const [loading')}
${item('  /** 当前页（', '  /** 当前列表来自')}
${item('  // 搜索防抖', '  /**\n   * 第一步')}  const rows: Row[] = useMemo(() => {
    let list = showAll ? base : base.filter((r) => r.craftable);
${item('    // 类型筛选', '    const ms = now()').replace(/    \/\/ 按「显示名.*\n/, '')}    return list;
  }, [base, showAll, kwApplied, kinds, sortKey, sortAsc]);

${item('  /** 分组视图的数据', '    const running =')}    const groups = groupHomeItems(rows, runningKeysOf([]), { hideStored: prefs.hideStored });
    const entries: GroupEntry[] = [];
    for (const g of groups) {
${item("      entries.push({ kind: 'header'", '        onPress={() =>\n          navigation.navigate').replace('length, note', 'length').replace('rows, cpus]', 'rows]')}        onPress={() => setDetail(item)}
        accessibilityLabel={item.res.dname + ' ' + item.count}
      >
        <Text numberOfLines={2} style={{ fontSize: Math.min(12, iconSize), textAlign: 'center', color: colors.text, paddingHorizontal: 3 }}>
          {item.res.dname}
        </Text>
${item("        <View style={{ position: 'absolute', right: 6", '        <View>\n          <Text style={styles.title}>')
  .replace('navigation, colors.accent', 'setDetail, colors.text, colors.accent')
  .replace('showAll, prefs.columns', 'showAll, deviceId, prefs.columns')}        <TouchableOpacity style={{ flex: 1 }} onPress={() => setPicker(true)} accessibilityLabel="切换 ME 设备">
          <Text style={styles.title}>物品终端</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <StatusDot ok={connected} />
            <Text numberOfLines={1} style={[styles.subtitle, { flexShrink: 1 }]}>{deviceId || 'ME 设备'}</Text>
            <Ionicons name="chevron-down" size={12} color={colors.textFaint} />
          </View>
        </TouchableOpacity>
${item('        <View style={{ flexDirection: \'row\', gap: spacing.s }}>\n          <TouchableOpacity onPress={() => navigation.navigate', '      {/* 离线提示').replace('onPress={connect}', 'onPress={refresh}')}      {loading ? (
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
${item('      ) : rows.length === 0 ?', '      {/* 跳页弹层').replace(/            \/\/ 首屏.*\n.*\n/, '').replace("keyword ? '换个关键词试试'", "base.length ? '换个关键词或筛选条件试试'")}      <Modal visible={picker || !!detail} transparent animationType="fade" onRequestClose={close}>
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

${item('      {/* 跳页弹层', '\n}\n\nconst styles')}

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
${card.trimEnd()}
  );
}

${item('const styles = themedStyles')}`);

// 由 horizon/inventory/derive.cjs 从上游视图生成。
import React from 'react';
import { FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { themedStyles, useTheme, radius, spacing } from '../../upstream/src/theme';
import { EmptyState, StatusDot } from '../../upstream/src/components';
import { useApp } from '../../src/ui/nav';

export default function CraftScreen() {
  const { connected } = useApp();
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: spacing.l + insets.top }]}>
        <View>
          <Text style={styles.title}>合成监控</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <StatusDot ok={connected} />
            <Text style={styles.subtitle}>{connected ? '已连接' : '连接已断开'}</Text>
          </View>
        </View>
        <TouchableOpacity disabled style={styles.refresh}>
          <Ionicons name="refresh" size={20} color={colors.textFaint} />
        </TouchableOpacity>
      </View>

      <FlatList
        data={[]}
        renderItem={null}
        contentContainerStyle={{ padding: spacing.l, gap: spacing.m }}
        ListEmptyComponent={<EmptyState icon="hardware-chip-outline" title="当前服务器不支持合成" />}
      />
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
  refresh: {
    width: 38,
    height: 38,
    borderRadius: radius.m,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
}));

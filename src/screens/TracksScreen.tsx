// 合成追踪：本机记录的下单历史，按进行中 / 已结束分组。
import React, { useMemo } from 'react';
import { Alert, FlatList, Text, TouchableOpacity, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { formatItemCount } from '../api';
import { formatAgo } from '../cache';
import { themedStyles, useTheme, radius, spacing, card } from '../theme';
import { Chip, EmptyState, ItemIcon, GhostButton } from '../components';
import { useCraftTracks, type CraftTrack } from '../crafttrack';

const STATE_LABEL: Record<CraftTrack['state'], { text: string; tone: 'ok' | 'bad' | 'accent' }> = {
  running: { text: '进行中', tone: 'accent' },
  done: { text: '已完成', tone: 'ok' },
  failed: { text: '未确认', tone: 'bad' },
};

export default function TracksScreen() {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const { tracks, clearFinished, removeTrack } = useCraftTracks();

  const { running, finished } = useMemo(() => {
    return {
      running: tracks.filter((t) => t.state === 'running'),
      finished: tracks.filter((t) => t.state !== 'running'),
    };
  }, [tracks]);

  function confirmRemove(track: CraftTrack) {
    Alert.alert('删除这条记录', (track.dname ?? track.item) + ' ×' + track.count, [
      { text: '取消', style: 'cancel' },
      { text: '删除', style: 'destructive', onPress: () => removeTrack(track.id) },
    ]);
  }

  function renderRow(track: CraftTrack) {
    const label = STATE_LABEL[track.state];
    return (
      <TouchableOpacity
        key={track.id}
        style={[card, { flexDirection: 'row', alignItems: 'center', gap: spacing.m, padding: spacing.m }]}
        onPress={() => confirmRemove(track)}
        activeOpacity={0.7}
      >
        <ItemIcon uri={track.icon} size={38} />
        <View style={{ flex: 1, gap: 2 }}>
          <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>
            {track.dname ?? track.item} × {formatItemCount(track.count)}
          </Text>
          <Text style={{ color: colors.textFaint, fontSize: 11 }} numberOfLines={1}>
            CPU #{track.cpuIdx} {track.cpuName} · {formatAgo(track.startedAt)}
          </Text>
        </View>
        <Chip label={label.text} tone={label.tone} />
      </TouchableOpacity>
    );
  }

  return (
    <View style={styles.screen}>
      <FlatList
        data={[{ key: 'running', title: '进行中', data: running }, { key: 'finished', title: '已结束', data: finished }]}
        keyExtractor={(s) => s.key}
        contentContainerStyle={{ padding: spacing.l, gap: spacing.m, paddingBottom: spacing.l + insets.bottom }}
        renderItem={({ item: section }) => (
          <View style={{ gap: spacing.s }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
              <Text style={{ color: colors.textDim, fontSize: 12, fontWeight: '700' }}>
                {section.title}（{section.data.length}）
              </Text>
              {section.key === 'finished' && section.data.length > 0 ? (
                <TouchableOpacity onPress={clearFinished}>
                  <Text style={{ color: colors.accent, fontSize: 12 }}>清除全部</Text>
                </TouchableOpacity>
              ) : null}
            </View>
            {section.data.length === 0 ? (
              <Text style={{ color: colors.textFaint, fontSize: 12 }}>
                {section.key === 'running' ? '还没有正在跟踪的订单。' : '暂无已结束的订单。'}
              </Text>
            ) : (
              section.data.map(renderRow)
            )}
          </View>
        )}
        ListHeaderComponent={
          <Text style={{ color: colors.textFaint, fontSize: 11, lineHeight: 16 }}>
            这里记录的是你自己下的单。订单是否完成靠合成 CPU 的状态判断：看到任务清零、或者那台 CPU
            转去干别的，就算完成。点一条记录可以删除。App 被杀掉后进度就断了，所以想收到提醒
            请保持「连接保活」开启。
          </Text>
        }
      />
    </View>
  );
}

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
}));

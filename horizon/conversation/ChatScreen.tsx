// 从 AEMobileApp 3.6.4 派生，修改 derive.cjs 后重新生成。
import React, { useCallback, useMemo, useRef, useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  useWindowDimensions,
  View,
} from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useChatPrefs } from '../../upstream/src/chatprefs';
import { SkinHead } from '../../upstream/src/components/SkinHead';
import { themedStyles, useTheme, spacing, radius } from '../../upstream/src/theme';
import { useApp } from '../../src/ui/nav';
import { conversationRows, type ChatRow } from './chatgroup';
import { DayDivider, MessageGroup } from './chatview';
import { useConversation, useSession } from './Provider';
export { ChatProvider, usePublicMessages, useUnread } from './Provider';

const MAX_TEXT = 200;
type Props = { navigation: { navigate(route: 'Contacts'): void } };

export default function ChatScreen(props: Props) {
  const session = useSession();
  return <PublicChat key={session.key} {...props} />;
}

function PublicChat({ navigation }: Props) {
  const { colors } = useTheme();
  const insets = useSafeAreaInsets();
  const win = useWindowDimensions();
  const { prefs } = useChatPrefs();
  const session = useSession();
  const { identities, activeUuid, connected: online } = useApp();
  const name = identities.find(i => i.uuid === activeUuid)?.name || activeUuid;
  const { messages, draft, setDraft, send, sending: busy, error, reload } = useConversation('public');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const listRef = useRef<FlatList<ChatRow>>(null);
  const atBottom = useRef(true);
  useFocusEffect(useCallback(() => {
    const frame = requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
    return () => cancelAnimationFrame(frame);
  }, []));
  const rows = useMemo(() => conversationRows(messages, activeUuid), [messages, activeUuid]);
  const maxBubbleWidth = Math.round((win.width * prefs.bubbleMaxWidth) / 100);
  const openContacts = () => navigation.navigate('Contacts');
  const onSend = async () => { if (await send()) atBottom.current = true; };
  const onClear = () => Alert.alert('清空聊天记录', '仅清除本次会话的公聊显示，重新加载后可恢复。', [
    { text: '取消', style: 'cancel' },
    { text: '清空', style: 'destructive', onPress: () => session.clearPublic() },
  ]);
  const statusText = online ? '已连接' : '未连接';

  return (
    <KeyboardAvoidingView
      style={styles.screen}
      behavior={Platform.OS === 'ios' ? 'padding' : undefined}
      keyboardVerticalOffset={0}
    >
      <View style={[styles.header, { paddingTop: spacing.l + insets.top }]}>
        <View style={{ flex: 1 }}>
          <Text style={styles.title}>聊天</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <View style={[styles.dot, { backgroundColor: online ? colors.ok : error ? colors.bad : colors.warn }]} />
            <Text style={styles.subtitle} numberOfLines={1}>
              {statusText}
            </Text>
          </View>
        </View>
        <Pressable style={styles.nameChip} onPress={openContacts}>
          <SkinHead name={name} size={18} />
          <Text style={styles.nameText} numberOfLines={1}>{name}</Text>
        </Pressable>
        <Pressable style={styles.iconBtn} onPress={openContacts} hitSlop={8} accessibilityLabel="联系人与私聊">
          <Ionicons name="people-outline" size={18} color={colors.textDim} />
        </Pressable>
        <Pressable style={styles.iconBtn} onPress={reload} hitSlop={8} accessibilityLabel="刷新聊天历史">
          <Ionicons name="refresh-outline" size={18} color={colors.accent} />
        </Pressable>
        <Pressable style={styles.iconBtn} onPress={onClear} hitSlop={8}>
          <Ionicons name="trash-outline" size={17} color={colors.textDim} />
        </Pressable>
      </View>

      <FlatList
        ref={listRef}
        data={rows}
        keyExtractor={(r) => r.key}
        contentContainerStyle={{ paddingTop: spacing.s, paddingBottom: spacing.m, flexGrow: 1 }}
        keyboardShouldPersistTaps="handled"
        onScroll={(e) => {
          const { contentOffset, layoutMeasurement, contentSize } = e.nativeEvent;
          atBottom.current = contentSize.height - (contentOffset.y + layoutMeasurement.height) < 48;
        }}
        scrollEventThrottle={64}
        onContentSizeChange={() => {
          if (atBottom.current) listRef.current?.scrollToEnd({ animated: false });
        }}
        ListEmptyComponent={
          <View style={styles.empty}>
            <Ionicons name="chatbubbles-outline" size={34} color={colors.textFaint} />
            <Text style={styles.emptyText}>还没有消息</Text>
            <Text style={styles.emptyHint}>游戏里的公屏会实时出现在这里</Text>
          </View>
        }
        renderItem={({ item }) => {
          if (item.type === 'day') return <DayDivider label={item.label} />;
          return (
            <MessageGroup
              row={item}
              prefs={prefs}
              maxBubbleWidth={maxBubbleWidth}
              me={name}
              expanded={expandedKey === item.key}
              onToggleExpand={() => setExpandedKey((k) => (k === item.key ? null : item.key))}
            />
          );
        }}
      />

      {error ? <Text style={styles.gap} onPress={reload}>{error}</Text> : null}
      <View style={styles.inputBar}>
        <Pressable style={styles.plusBtn} hitSlop={8} onPress={openContacts} accessibilityLabel="联系人与私聊">
          <Ionicons name="add" size={19} color={colors.accent} />
        </Pressable>
        <TextInput
          style={styles.input}
          value={draft}
          onChangeText={setDraft}
          placeholder={online ? '说点什么…' : '连接断开，恢复后可发送'}
          placeholderTextColor={colors.textFaint}
          maxLength={MAX_TEXT}
          multiline
          returnKeyType="send"
          blurOnSubmit={false}
          onSubmitEditing={onSend}
        />
        <Pressable
          style={[styles.sendBtn, (!draft.trim() || busy || !online) && { opacity: 0.4 }]}
          onPress={onSend}
          disabled={!draft.trim() || busy || !online}
        >
          <Ionicons name="send" size={16} color={colors.bg} />
        </Pressable>
      </View>
    </KeyboardAvoidingView>
  );
}

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.l,
    paddingBottom: spacing.s,
    gap: spacing.s,
  },
  title: { color: colors.text, fontSize: 22, fontWeight: '800' },
  subtitle: { color: colors.textFaint, fontSize: 11, flexShrink: 1 },
  dot: { width: 6, height: 6, borderRadius: 3 },
  nameChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 8,
    paddingVertical: 5,
    borderRadius: radius.full,
    backgroundColor: colors.surface,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    maxWidth: 140,
  },
  nameText: { color: colors.text, fontSize: 12, fontWeight: '600' },
  iconBtn: { padding: 6 },
  empty: { flex: 1, alignItems: 'center', justifyContent: 'center', paddingBottom: 60, gap: 6 },
  emptyText: { color: colors.textDim, fontSize: 14, fontWeight: '600' },
  emptyHint: { color: colors.textFaint, fontSize: 11 },
  gap: { color: colors.warn, fontSize: 11, textAlign: 'center', paddingBottom: 6 },
  inputBar: {
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: spacing.s,
    paddingHorizontal: spacing.m,
    paddingVertical: spacing.s,
    borderTopWidth: StyleSheet.hairlineWidth,
    borderTopColor: colors.border,
    backgroundColor: colors.surface,
  },
  plusBtn: {
    width: 34,
    height: 34,
    borderRadius: 17,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: colors.surfaceAlt,
    marginBottom: 2,
  },
  input: {
    flex: 1,
    maxHeight: 96,
    minHeight: 38,
    paddingHorizontal: 12,
    paddingTop: 9,
    paddingBottom: 9,
    borderRadius: radius.m,
    backgroundColor: colors.surfaceAlt,
    color: colors.text,
    fontSize: 14,
  },
  sendBtn: {
    width: 38,
    height: 38,
    borderRadius: 19,
    backgroundColor: colors.accent,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));

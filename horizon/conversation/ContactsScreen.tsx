import React, { useEffect, useRef, useState } from 'react';
import { FlatList, Modal, ScrollView, StyleSheet, View } from 'react-native';
import { spacing, useTheme } from '../../src/ui/theme';
import { Card, EmptyState, GhostButton, PageHeader, PrimaryButton, SectionLabel, Segmented, StateNotice, StyledInput } from '../../src/ui/components';
import type { HorizonConn } from '../../src/net/conn';
import type { ChatMessage } from '../../src/net/chat-merge';
import { useChatStyle } from '../../src/ui/chatStyle';
import { chatDay, ChatDate, ChatMessageRow } from '../../src/ui/ChatMessages';
import { useConversation, useSession, useUnread } from './Provider';

type Props = { conn: HorizonConn; uuid: string; connected: boolean };

export function ChatScreen(props: Props) {
  const session = useSession();
  return <Contacts key={session.key} {...props} />;
}

function Contacts({ conn, uuid, connected }: Props) {
  const session = useSession();
  useUnread();
  const { colors } = useTheme();
  const mode = useChatStyle();
  const [scope, setScope] = useState<'public' | 'private'>('public');
  const [peerInput, setPeerInput] = useState('');
  const [peer, setPeer] = useState('');
  const channelKey = scope === 'public' ? 'public' : `private:${peer}`;
  const [error, setError] = useState('');
  const [unseen, setUnseen] = useState(false);
  const [expanded, setExpanded] = useState<string>();
  const [showContacts, setShowContacts] = useState(false);
  const [friendOp, setFriendOp] = useState('');
  const [requestId, setRequestId] = useState('');
  const [okMsg, setOkMsg] = useState('');
  const friendBusy = useRef(false);
  const atEnd = useRef(true);
  const list = useRef<FlatList<ChatMessage>>(null);
  const { messages, draft, setDraft, loading, sending, error: chatError, reload: loadHistory, send } =
    useConversation(scope, peer, !showContacts);
  const lastMessage = messages[messages.length - 1]?.key;
  useEffect(() => {
    setExpanded(undefined);
    atEnd.current = true;
    setUnseen(false);
  }, [channelKey]);
  useEffect(() => {
    if (!atEnd.current) setUnseen(true);
  }, [lastMessage]);

  const friendAction = async (op: string, p: Record<string, unknown>, done: string) => {
    if (friendBusy.current || !conn.isConnected) return;
    friendBusy.current = true;
    setError('');
    setOkMsg('');
    try {
      const res = await conn.req(op, { uuid, ...p });
      if (res.ok) {
        // 好友请求回包带 id，直接回填到接受输入框，省去手工抄写
        const id = Number(res.b?.id);
        setOkMsg(Number.isFinite(id) && id > 0 ? `${done}（请求 ID ${id}）` : done);
        if (Number.isFinite(id) && id > 0) setRequestId(String(id));
        // 保留输入以便连续操作：屏蔽后立刻解除需要同一 UUID，清空会让按钮变为不可用
        if (op === 'friend.accept') setFriendOp('');
      } else {
        setError(`${op}: ${res.m ?? '失败'}`);
      }
    } catch (e: any) {
      setError(e.message ?? String(e));
    } finally {
      friendBusy.current = false;
    }
  };

  const canOp = friendOp.trim() !== '' && connected;
  return (
    <View style={styles.wrap}>
      <PageHeader title="聊天" connected={connected} onRefresh={() => void loadHistory()} refreshing={loading} />
      <View style={styles.controls}>
        <View style={{ flex: 1 }}><Segmented value={scope} onChange={setScope} options={[
          { value: 'public', label: '公聊', icon: 'globe-outline' }, { value: 'private', label: '私聊', icon: 'lock-closed-outline' },
        ]} /></View>
        <GhostButton label="好友" icon="people-outline" onPress={() => { setOkMsg(''); setError(''); setShowContacts(true); }} />
      </View>
      {scope === 'private' && <View style={styles.controls}>
        <StyledInput value={peerInput} onChangeText={setPeerInput} placeholder="对方 UUID" style={{ flex: 1 }}
          onSubmitEditing={() => setPeer(peerInput.trim())} />
        <GhostButton label="打开会话" disabled={!peerInput.trim()} onPress={() => setPeer(peerInput.trim())} />
      </View>}
      {scope === 'private' && <ScrollView horizontal style={{ flexGrow: 0 }} keyboardShouldPersistTaps="handled">
        {session.unreadPeers().map(id => (
        <GhostButton key={id} label={id + ' · ' + session.channel(id).unread + ' 条未读'}
          onPress={() => { setPeerInput(id); setPeer(id); }} />
        ))}
      </ScrollView>}
      {scope === 'private' && peer && <SectionLabel text={`私聊对象 · ${peer}`} />}
      {!connected && <StateNotice>连接中断，保留已加载消息和草稿</StateNotice>}
      {!showContacts && chatError !== '' && <StateNotice tone="bad">{chatError}</StateNotice>}
      {loading && messages.length === 0 && <StateNotice tone="neutral" loading>正在读取聊天历史</StateNotice>}
      <FlatList key={channelKey} ref={list} data={messages} keyExtractor={(message) => message.key} style={{ flex: 1 }}
        keyboardShouldPersistTaps="handled" contentContainerStyle={{ paddingBottom: spacing.s }} scrollEventThrottle={32}
        onScroll={({ nativeEvent: { contentOffset, contentSize, layoutMeasurement } }) => {
          atEnd.current = contentSize.height - contentOffset.y - layoutMeasurement.height < 56;
          if (atEnd.current) setUnseen(false);
        }}
        onContentSizeChange={() => { if (messages.length > 0 && atEnd.current) list.current?.scrollToEnd({ animated: false }); }}
        renderItem={({ item, index }) => {
          const previous = messages[index - 1];
          const date = chatDay(item.ts);
          const newDay = Boolean(date && date !== chatDay(previous?.ts));
          const grouped = !newDay && previous?.from === item.from && previous.server === item.server
            && previous.team === item.team && previous.world === item.world && previous.name === item.name
            && (item.ts ?? 0) - (previous.ts ?? 0) <= ((item.ts ?? 0) >= 1e12 ? 60000 : 60);
          return <>{newDay && date && <ChatDate date={date} />}
            <ChatMessageRow message={item} mine={item.from === uuid} grouped={grouped} mode={mode}
              expanded={expanded === item.key} onToggle={() => setExpanded((key) => key === item.key ? undefined : item.key)} />
          </>;
        }}
        ListEmptyComponent={!loading && !chatError ? <EmptyState icon="chatbubble-ellipses-outline"
          title={connected ? '暂无消息' : '暂无已加载消息'} subtitle={scope === 'private' && !peer ? '输入对方 UUID 并打开会话' : undefined} /> : null} />
      {unseen && <GhostButton label="查看新消息" icon="arrow-down" onPress={() => {
        atEnd.current = true; setUnseen(false); list.current?.scrollToEnd({ animated: true });
      }} />}
      <View style={styles.controls}>
        <StyledInput key={channelKey} value={draft} onChangeText={setDraft}
          placeholder={scope === 'private' ? '输入私聊消息' : '输入公聊消息'} style={{ flex: 1 }} />
        <PrimaryButton label="发送" icon="send" loading={sending} disabled={!connected || !draft.trim() || (scope === 'private' && (!peer || peer !== peerInput.trim()))}
          onPress={() => void send()} />
      </View>
      <Modal visible={showContacts} onRequestClose={() => setShowContacts(false)} animationType="slide">
        <ScrollView style={[styles.wrap, { backgroundColor: colors.bg }]} keyboardShouldPersistTaps="handled">
          <PageHeader title="好友与屏蔽" connected={connected} />
          {error !== '' && <StateNotice tone="bad">{error}</StateNotice>}
          {okMsg !== '' && <StateNotice tone="neutral">{okMsg}</StateNotice>}
          <Card>
        <StyledInput value={friendOp} onChangeText={setFriendOp} placeholder="目标玩家 UUID" />
        <View style={styles.chipRow}>
          <GhostButton label="加好友" icon="person-add-outline" disabled={!canOp}
            onPress={() => void friendAction('friend.request', { to: friendOp.trim() }, '好友请求已发送')} />
          <GhostButton label="删好友" icon="person-remove-outline" tone="neutral" disabled={!canOp}
            onPress={() => void friendAction('friend.remove', { target: friendOp.trim() }, '已移除好友')} />
          <GhostButton label="屏蔽" icon="ban-outline" tone="bad" disabled={!canOp}
            onPress={() => void friendAction('block.set', { target: friendOp.trim(), blocked: true }, '已屏蔽')} />
          <GhostButton label="解除" icon="checkmark-circle-outline" tone="neutral" disabled={!canOp}
            onPress={() => void friendAction('block.set', { target: friendOp.trim(), blocked: false }, '已取消屏蔽')} />
        </View>
        <View style={{ marginTop: spacing.m }}>
          <StyledInput value={requestId} onChangeText={setRequestId} placeholder="好友请求 ID（接受）" />
        </View>
        <View style={{ marginTop: spacing.s }}>
          <GhostButton label="接受好友请求" icon="checkmark-done-outline" disabled={!/^\d+$/.test(requestId.trim())}
            onPress={() => void friendAction('friend.accept', { requestId: Number(requestId) }, '已接受好友请求')} />
        </View>
          </Card>
          <GhostButton label="返回聊天" icon="arrow-back" onPress={() => { setError(''); setShowContacts(false); }} />
        </ScrollView>
      </Modal>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { flex: 1, paddingHorizontal: spacing.l, paddingTop: spacing.m, paddingBottom: spacing.s },
  controls: { flexDirection: 'row', alignItems: 'center', gap: spacing.s, marginBottom: spacing.s },
  chipRow: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.s, marginTop: spacing.s },
});

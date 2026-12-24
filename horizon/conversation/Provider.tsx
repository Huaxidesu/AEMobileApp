import React, { createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useSyncExternalStore } from 'react';
import { useFocusEffect } from '@react-navigation/native';
import { useApp } from '../../src/ui/nav';
import { ChatSession, type ChatMemory } from './chat-session';

const ChatContext = createContext<ChatSession | null>(null);

export function ChatProvider({ children }: { children: React.ReactNode }) {
  const { conn, account, activeUuid, connected } = useApp();
  // 每条连接对应唯一服务器。连接临时中断由 HorizonConn 自行重订阅。
  const memory = useMemo<ChatMemory>(() => new Map(), [conn, account]);
  const session = useMemo(() => new ChatSession(conn, activeUuid, memory), [conn, activeUuid, memory]);
  useLayoutEffect(() => session.start(), [session]);
  useLayoutEffect(() => () => memory.clear(), [memory]);
  useEffect(() => {
    if (connected) void session.reload('');
  }, [session, connected]);
  return <ChatContext.Provider value={session}>{children}</ChatContext.Provider>;
}

export function useSession() {
  const session = useContext(ChatContext);
  if (!session) throw new Error('缺少 ChatProvider');
  return session;
}

export function useUnread(): number {
  const session = useSession();
  return useSyncExternalStore(session.subscribe, session.unread);
}

export function usePublicMessages() {
  const session = useSession();
  return useSyncExternalStore(session.subscribe, () => session.channel('').messages);
}

export function useConversation(scope: 'public' | 'private', target = '', visible = true) {
  const session = useSession();
  const { connected } = useApp();
  const peer = scope === 'public' ? '' : target.trim() || null;
  const state = useSyncExternalStore(session.subscribe, () => peer === null ? null : session.channel(peer));
  useFocusEffect(useCallback(() => {
    if (visible && peer !== null) return session.view(peer);
  }, [session, peer, visible]));
  useEffect(() => {
    if (connected && peer) void session.reload(peer);
  }, [session, peer, connected]);
  return {
    messages: state?.messages ?? [], draft: state?.draft ?? '', error: state?.error ?? '',
    loading: !!state?.loading, sending: !!state?.sending,
    setDraft: (value: string) => { if (peer !== null) session.draft(peer, value); },
    send: async () => peer !== null && session.send(peer),
    reload: async () => { if (peer !== null) await session.reload(peer); },
  };
}

import React, { useCallback, useState } from 'react';
import { useFocusEffect, useNavigation, type NavigationProp } from '@react-navigation/native';
import { useApp, type RootStackParamList } from '../../src/ui/nav';
import { pollMetrics, PUSH_SECONDS, updateMonitor, type MonitorState } from './metrics';
import MonitorView from './MonitorView';

export default function MonitorScreen() {
  const { account, activeUuid } = useApp();
  return <MonitorSession key={JSON.stringify([account, activeUuid])} />;
}

function MonitorSession() {
  const navigation = useNavigation<NavigationProp<RootStackParamList>>();
  const { conn, connected, activeUuid } = useApp();
  const [state, setState] = useState<MonitorState>({ nodes: [] });
  const { nodes, selection, error, received } = state;
  const selected = nodes.find(n => n.nodeId === selection) ?? nodes[0];

  useFocusEffect(useCallback(() => {
    if (!conn || !connected || !activeUuid) return;
    // 每次聚焦或重连创建独立的有效期，旧请求不能释放新请求的锁。
    let active = true;
    let pending = false;
    const current = () => active && conn.isConnected;
    const refresh = async () => {
      if (pending || !current()) return;
      pending = true;
      try {
        await pollMetrics(() => conn.req('metrics.network', {}), current, result => {
          const now = Date.now();
          setState(previous => updateMonitor(previous, result, now));
        });
      } finally {
        pending = false;
      }
    };
    void refresh();
    const timer = setInterval(refresh, PUSH_SECONDS * 1000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [conn, connected, activeUuid]));

  const notice = !connected || !conn ? '连接已中断'
    : error === 'FORBIDDEN' ? '无权读取网络监控'
    : error || (!received ? '连接中…' : !selected ? '暂无节点' : '');
  return (
    <MonitorView
      nodes={nodes}
      node={selected}
      select={id => setState(previous => ({ ...previous, selection: id }))}
      notice={notice}
      onManage={() => navigation.navigate('ServerTools')}
    />
  );
}

import { useCallback, useRef, useState } from 'react';
import { useFocusEffect, useNavigation } from '@react-navigation/native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { useApp } from '../../src/ui/nav';
import { inventorySession, selectionKey, type Row, type Snapshot } from './inventory';

const empty: Snapshot = { rows: [], devices: [], loading: true };

export function useInventory() {
  const { conn, account, activeUuid, connected } = useApp();
  const navigation = useNavigation<{ navigate: (route: 'Layout' | 'Devices') => void }>();
  const key = selectionKey(account, activeUuid);
  const session = useRef<ReturnType<typeof inventorySession> | null>(null);
  const [view, setView] = useState<{ key: string; conn: typeof conn; snapshot: Snapshot }>();
  const snapshot = view?.key === key && view.conn === conn ? view.snapshot : empty;
  const [picker, setPicker] = useState(false);
  const [detail, setDetail] = useState<Row | null>(null);
  const refresh = useCallback(() => {
    void session.current?.load(AsyncStorage.getItem(key));
  }, [key]);

  useFocusEffect(useCallback(() => {
    if (!conn || !connected || !activeUuid) return;
    const current = inventorySession(activeUuid, (op, p) => conn.req(op, p), (next) => {
      setView({ key, conn, snapshot: next });
      if (next.loading) {
        setDetail(null);
        setPicker(false);
        if (next.deviceId) void AsyncStorage.setItem(key, next.deviceId).catch(() => {});
      }
    });
    session.current = current;
    refresh();
    return () => {
      current.stop();
      session.current = null;
      setView(undefined);
      setDetail(null);
      setPicker(false);
    };
  }, [activeUuid, conn, connected, key, refresh]));

  const manage = () => {
    setPicker(false);
    navigation.navigate('Devices');
  };
  const select = (id: string) => session.current?.select(id);
  const online = !!(connected && conn && activeUuid);
  return {
    ...(online ? snapshot : { ...empty, loading: false, error: activeUuid ? '连接已断开' : '请先绑定身份' }),
    navigation, connected: online, refresh, picker, setPicker,
    detail: online && snapshot.rows.length ? detail : null, setDetail, manage, select,
  };
}

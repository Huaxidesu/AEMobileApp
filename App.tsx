import 'react-native-gesture-handler';
import './src/net/buffer-global';
import React, { useCallback, useEffect, useState } from 'react';
import { StatusBar } from 'react-native';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { NavigationContainer } from '@react-navigation/native';
import { createNativeStackNavigator } from '@react-navigation/native-stack';
import { HorizonConn, type Transport } from './src/net/conn';
import { RnTransport } from './src/net/transport-rn';
import { preauthOp } from './src/net/preauth';
import { normalizeIdentities, type PlayerIdentity } from './src/net/identity';
import { saveLastConn } from './src/ui/lastConn';
import { AppContext, type RootStackParamList } from './src/ui/nav';

import * as SecureStore from 'expo-secure-store';
import { GestureHandlerRootView } from 'react-native-gesture-handler';
import { SafeAreaProvider } from 'react-native-safe-area-context';
import { BindRoute, TeamRoute, SessionRoute, ServerToolsRoute, ProfileRoute, BqRoute, SettingsRoute, StorageRoute, ChatRoute, HomeRoute } from './src/ui/routes';
import { fatalText, loginFailText } from './src/authmsg';
import { ThemeProvider, useTheme } from './upstream/src/theme';
import { GridProvider } from './upstream/src/gridprefs';
import { ChatPrefsProvider } from './upstream/src/chatprefs';
import { QuantityProvider } from './upstream/src/quantityprefs';
import { CraftPrefsProvider } from './upstream/src/craftprefs';
import ChatStyleScreen from './upstream/src/screens/ChatStyleScreen';
import ChatAppearanceScreen from './upstream/src/screens/ChatAppearanceScreen';
import ThemeScreen from './upstream/src/screens/ThemeScreen';
import LayoutScreen from './upstream/src/screens/LayoutScreen';
import LoginScreen from './horizon/account/LoginScreen';
import { MainTabs, subHeader, navThemeFor } from './horizon/MainTabs';
import { BootOverlay } from './horizon/BootOverlay';
import { ChatProvider } from './horizon/conversation/ChatScreen';

const Stack = createNativeStackNavigator<RootStackParamList>();

async function restoreTheme() {
  if (await SecureStore.getItemAsync('ui.theme') !== null) return;
  const mode = await AsyncStorage.getItem('horizon.theme.mode');
  if (mode === 'dark' || mode === 'light') await SecureStore.setItemAsync('ui.theme', JSON.stringify({mode}));
}

export default function App() {
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let active = true;
    restoreTheme().catch(() => undefined).then(() => { if (active) setReady(true); });
    return () => { active = false; };
  }, []);
  if (!ready) return null;
  return <GestureHandlerRootView style={{flex:1}}><SafeAreaProvider>
    <ThemeProvider><GridProvider><ChatPrefsProvider><QuantityProvider><CraftPrefsProvider>
      <HorizonRoot />
    </CraftPrefsProvider></QuantityProvider></ChatPrefsProvider></GridProvider></ThemeProvider>
  </SafeAreaProvider></GestureHandlerRootView>;
}

function HorizonRoot() {
  const { colors } = useTheme();
  const [splash, setSplash] = useState(true);
  useEffect(() => {
    const timer = setTimeout(() => setSplash(false), 900);
    return () => clearTimeout(timer);
  }, []);
  const [conn, setConn] = useState<HorizonConn | null>(null);
  const [connected, setConnected] = useState(false);
  const [identities, setIdentities] = useState<PlayerIdentity[]>([]);
  const uuids = identities.map(({ uuid }) => uuid);
  const [account, setAccount] = useState('');
  const [selectedUuid, setActiveUuid] = useState('');
  const activeUuid = uuids.includes(selectedUuid) ? selectedUuid : (uuids[0] ?? '');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!conn) return undefined;
    setConnected(conn.isConnected);
    return conn.onConnectionChange(setConnected);
  }, [conn]);

  useEffect(() => () => conn?.close(), [conn]);

  const authenticate = useCallback(
    async (host: string, port: number, mode: 'login' | 'register', name: string, pass: string, tls: boolean) => {
      setBusy(true);
      setError('');
      let session: HorizonConn | undefined;
      // 预鉴权与会话共用同一 TLS 判定：后端 App 平面启用 TLS 时明文连接会被直接断开（契约 §9.1）
      const tlsOpts = tls ? { enabled: true } : undefined;
      try {
        const res = await preauthOp(new RnTransport() as Transport, host, port,
          mode === 'login' ? 'account.login' : 'account.register', { name, pass }, 15_000, tlsOpts);
        if (!res.ok || !res.b?.token) {
          // 失败原因按错误码分面翻译：凭据问题不能显示成连接问题
          setError(loginFailText(res.m ?? '鉴权失败'));
          return;
        }
        void saveLastConn({ host, port, name, tls });
        const c = session = new HorizonConn(new RnTransport() as Transport, {
          host, port, token: res.b.token, tls,
          onFatal: (code) => {
            // 终止性错误（指纹变化、帧标记降级、凭据失效）不自动重连，必须给出可操作提示
            setError(fatalText(code));
            setConn(null);
            setConnected(false);
          },
        });
        await c.start();
        const u = await c.req('account.uuids');
        setIdentities(normalizeIdentities(u.ok ? u.b?.uuids : res.b?.uuids));
        setAccount(name);
        setActiveUuid('');
        setConn(c);
        setConnected(true);
      } catch (e: any) {
        session?.close();
        // 预鉴权阶段的终止性错误（如服务端换证导致指纹不匹配）同样换成可操作文案
        const msg = String((e && e.message) ?? e ?? '');
        setError(loginFailText(msg || '未知异常'));
      } finally {
        setBusy(false);
      }
    },
    [],
  );

  /** 恢复码重设密码属预鉴权 op；成功后后端注销该账号全部会话。 */
  const resetPassword = useCallback(
    async (host: string, port: number, recoverCode: string, newPassword: string, tls: boolean) => {
      try {
        const res = await preauthOp(new RnTransport() as Transport, host, port,
          'account.resetPassword', { recoverCode, newPassword }, 15_000, tls ? { enabled: true } : undefined);
        return res.ok ? '' : loginFailText(res.m ?? '重设密码失败');
      } catch (e: any) {
        return loginFailText(String(e.message ?? e));
      }
    },
    [],
  );

  const disconnect = useCallback(() => {
    conn?.close();
    setConn(null);
    setConnected(false);
    setIdentities([]);
    setAccount('');
    setActiveUuid('');
  }, [conn]);


  return (
    <AppContext.Provider value={{conn, account, activeUuid, setActiveUuid, connected, uuids, identities, setIdentities, authenticate, resetPassword, disconnect, busy, error}}>
      <StatusBar barStyle={colors.isDark ? 'light-content' : 'dark-content'} backgroundColor={colors.bg} />
      <ChatProvider>
        <NavigationContainer theme={navThemeFor(colors)}>
          <Stack.Navigator screenOptions={{headerShown:false,contentStyle:{backgroundColor:colors.bg}}}>
            {!conn ? <Stack.Screen name="Login" component={LoginScreen} /> : (
              <Stack.Group navigationKey={activeUuid ? 'bound' : 'unbound'}>
                {activeUuid ? <Stack.Screen name="Main" component={MainTabs} /> : null}
                <Stack.Screen name="Profile" component={ProfileRoute} options={subHeader('服务器与账号', colors)} />
                <Stack.Screen name="Bind" component={BindRoute} options={subHeader('绑定游戏身份', colors)} />
                <Stack.Screen name="Session" component={SessionRoute} options={subHeader('登录会话', colors)} />
                <Stack.Screen name="Connection" component={SettingsRoute} options={subHeader('连接设置与证书', colors)} />
                {activeUuid ? <Stack.Group>
                  <Stack.Screen name="Overview" component={HomeRoute} options={subHeader('总览', colors)} />
                  <Stack.Screen name="Theme" component={ThemeScreen} options={subHeader('主题', colors)} />
                  <Stack.Screen name="Layout" component={LayoutScreen} options={subHeader('界面布局', colors)} />
                  <Stack.Screen name="ChatStyle" component={ChatStyleScreen} options={subHeader('聊天样式', colors)} />
                  <Stack.Screen name="ChatAppearance" component={ChatAppearanceScreen} options={subHeader('聊天外观', colors)} />
                  <Stack.Screen name="Devices" component={StorageRoute} options={subHeader('ME 设备', colors)} />
                  <Stack.Screen name="Contacts" component={ChatRoute} options={subHeader('联系人', colors)} />
                  <Stack.Screen name="Team" component={TeamRoute} options={subHeader('队伍', colors)} />
                  <Stack.Screen name="Bq" component={BqRoute} options={subHeader('BQ 同步', colors)} />
                  <Stack.Screen name="ServerTools" component={ServerToolsRoute} options={subHeader('服务器管理', colors)} />
                </Stack.Group> : null}
              </Stack.Group>
            )}
          </Stack.Navigator>
        </NavigationContainer>
      </ChatProvider>
      <BootOverlay visible={splash} status="" />
    </AppContext.Provider>
  );
}

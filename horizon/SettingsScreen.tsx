import React from 'react';
import { Alert, ScrollView, Switch, Text, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useApp, type RootStackParamList } from '../src/ui/nav';
import { SettingsGroup, SettingsRow, StatusDot } from '../upstream/src/components';
import { themedStyles, useTheme, spacing } from '../upstream/src/theme';
import { useGrid } from '../upstream/src/gridprefs';
import { APP_VERSION } from './version';

type Navigation = NativeStackNavigationProp<RootStackParamList>;
export function ProfileRoute() {
  const navigation = useNavigation<Navigation>();
  const { account, activeUuid, identities, setActiveUuid, disconnect } = useApp();
  return <ScrollView contentContainerStyle={{padding: spacing.l}}>
    <SettingsGroup title={account} footnote="切换身份后，物品、队伍与聊天会同步切换。">
      {identities.map(({uuid,name}) => <SettingsRow key={uuid} label={name || uuid}
        icon={uuid === activeUuid ? 'checkmark-circle' : 'person-outline'}
        value={uuid === activeUuid ? '当前身份' : null} onPress={() => setActiveUuid(uuid)} />)}
      <SettingsRow icon="link-outline" label="绑定游戏身份" divider={false} onPress={() => navigation.navigate('Bind')} />
    </SettingsGroup>
    <SettingsGroup title="连接与安全">
      <SettingsRow icon="shield-checkmark-outline" label="登录会话" onPress={() => navigation.navigate('Session')} />
      <SettingsRow icon="settings-outline" label="连接设置与证书" divider={false} onPress={() => navigation.navigate('Connection')} />
    </SettingsGroup>
    <SettingsGroup>
      <SettingsRow icon="log-out-outline" label="退出登录" tone="bad" divider={false}
        onPress={() => Alert.alert('退出登录', '退出当前账号？', [
          {text:'取消',style:'cancel'}, {text:'退出登录',style:'destructive',onPress:disconnect},
        ])} />
    </SettingsGroup>
  </ScrollView>;
}

export default function SettingsScreen() {
  const navigation = useNavigation<Navigation>();
  const insets = useSafeAreaInsets();
  const { colors, mode } = useTheme();
  const { account, activeUuid, identities, connected } = useApp();
  const character = identities.find(i => i.uuid === activeUuid)?.name || activeUuid;
  const { prefs, pageSize, setMode } = useGrid();
  const paged = prefs.mode === 'page';
  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: spacing.l + insets.top }]}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={styles.title}>设置</Text>
          {/* 版本号常驻标题行：玩家确认装的是哪一版不用再进「关于」 */}
          <Text style={styles.headerVersion}>v{APP_VERSION}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
          <StatusDot ok={connected} />
          <Text style={styles.subtitle}>
            {account} · {connected ? character : '连接中断'}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.l, paddingBottom: spacing.xxl }}>
        <SettingsGroup title="连接" footnote="在同一账号的多个游戏身份之间切换">
          <SettingsRow icon="person-circle" label="服务器与账号" detail={account} value={character} onPress={() => navigation.navigate('Profile')} />
          <SettingsRow icon="server" label="连接设置与证书" divider={false} onPress={() => navigation.navigate('Connection')} />
        </SettingsGroup>
        <SettingsGroup title="外观" footnote="主题与网格布局改完立刻生效，不用重启">
          <SettingsRow
            icon="grid-outline"
            label="界面布局"
            value={`${prefs.columns} 列 × ${prefs.rows} 行`}
            detail={paged ? `翻页 · 每页 ${pageSize} 个 · 物品页右上角也有同一个入口` : '无限下滑 · 物品页右上角也有同一个入口'}
            onPress={() => navigation.navigate('Layout')}
          />
          <SettingsRow
            icon="swap-vertical"
            label="翻页浏览"
            detail={paged ? '底部显示翻页条，点中间页码可跳到指定页' : '默认无限下滑，右下角一键到顶 / 到底'}
            onPress={() => setMode(paged ? 'scroll' : 'page')}
            right={
              <Switch
                value={paged}
                onValueChange={(v) => setMode(v ? 'page' : 'scroll')}
                trackColor={{ false: colors.surfaceHigh, true: colors.accent }}
                thumbColor={paged ? colors.bg : colors.textDim}
              />
            }
          />
          <SettingsRow
            icon="color-palette" label="主题" divider={false}
            value={mode === 'dark' ? '深色' : mode === 'light' ? '浅色' : '自定义'} onPress={() => navigation.navigate('Theme')} />
        </SettingsGroup>
        <SettingsGroup title="聊天">
          <SettingsRow icon="albums-outline" label="聊天样式" onPress={() => navigation.navigate('ChatStyle')} />
          <SettingsRow icon="text-outline" label="聊天外观" divider={false} onPress={() => navigation.navigate('ChatAppearance')} />
        </SettingsGroup>
        <SettingsGroup title="其他">
          <SettingsRow icon="information-circle-outline" label="关于" value={'v' + APP_VERSION} divider={false}
            onPress={() => Alert.alert('Horizon', '深空矩阵新视野 · v' + APP_VERSION)} />
        </SettingsGroup>
        <SettingsGroup title="Horizon">
          <SettingsRow icon="home-outline" label="总览" onPress={() => navigation.navigate('Overview')} />
          <SettingsRow icon="cube-outline" label="ME 设备" onPress={() => navigation.navigate('Devices')} />
          <SettingsRow icon="person-outline" label="联系人" onPress={() => navigation.navigate('Contacts')} />
          <SettingsRow icon="people-outline" label="队伍" onPress={() => navigation.navigate('Team')} />
          <SettingsRow icon="swap-horizontal-outline" label="BQ 同步" onPress={() => navigation.navigate('Bq')} />
          <SettingsRow icon="shield-checkmark-outline" label="服务器管理" divider={false} onPress={() => navigation.navigate('ServerTools')} />
        </SettingsGroup>
      </ScrollView>
    </View>
  );
}

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    paddingHorizontal: spacing.l,
    paddingTop: spacing.l,
    paddingBottom: spacing.s,
  },
  title: { color: colors.text, fontSize: 22, fontWeight: '800' },
  headerVersion: { color: colors.accent, fontSize: 12, fontWeight: '600', letterSpacing: 0.5 },
  subtitle: { color: colors.textFaint, fontSize: 11 },
}));

import React from 'react';
import { spacing } from './theme';
import { ProfileRoute } from '../../horizon/SettingsScreen';
export { ProfileRoute };
import { ScrollView, StyleSheet, View } from 'react-native';
import { useNavigation } from '@react-navigation/native';
import type { NativeStackNavigationProp } from '@react-navigation/native-stack';
import { HomeOverview } from './HomeOverview';
import { useApp, type RootStackParamList, type RootStackProps } from './nav';
import { EmptyState, PageHeader, SettingsGroup, SettingsRow } from './components';
import { TeamScreen } from './TeamScreen';
import { TeamOpsScreen } from './TeamOpsScreen';
import { TeamRosterScreen } from './TeamRosterScreen';
import { OfficialTeamScreen } from './OfficialTeamScreen';
import { ChatScreen } from '../../horizon/conversation/ContactsScreen';
import { MonitorScreen } from './MonitorScreen';
import { MeScreen } from './MeScreen';
import { BqScreen } from './BqScreen';
import { SettingsScreen } from './SettingsScreen';
import { SessionScreen } from './SessionScreen';
import { BindScreen } from './BindScreen';

function useRootNavigation() {
  return useNavigation<NativeStackNavigationProp<RootStackParamList>>();
}

export function HomeRoute() {
  const navigation = useRootNavigation();
  const { activeUuid } = useApp();
  return <HomeOverview key={activeUuid} navigation={navigation} />;
}

export function BindRoute({ navigation }: RootStackProps<'Bind'>): JSX.Element {
  const { conn, identities, setIdentities } = useApp();
  return <View style={styles.root}>{conn && <BindScreen conn={conn} onBound={(list, partial) => {
    if (list.length) {
      setIdentities(partial ? [...identities, ...list.filter(({ uuid }) => !identities.some((identity) => identity.uuid === uuid))] : list);
      if (navigation.canGoBack()) navigation.goBack();
    }
  }} />}</View>;
}

const bindingHint = '先在设置中绑定游戏身份';

export function TeamRoute(): JSX.Element {
  const { conn, activeUuid } = useApp();
  const [revision, refresh] = React.useReducer((value: number) => value + 1, 0);
  // 1.6.5：官方队伍投影/映射事件只重挂投影分区，避免整页重订阅队伍流
  const [officialRevision, bumpOfficial] = React.useReducer((value: number) => value + 1, 0);
  return (
    <ScrollView key={activeUuid} contentContainerStyle={styles.body}>
      {conn && activeUuid ? <>
        <SettingsGroup title="当前身份"><SettingsRow icon="person-outline" label={activeUuid} divider={false} /></SettingsGroup>
        <TeamScreen key={revision} conn={conn} uuid={activeUuid} onEvent={bumpOfficial} />
        <OfficialTeamScreen key={'official-' + officialRevision} conn={conn} uuid={activeUuid} />
        <TeamRosterScreen key={'roster-' + revision} conn={conn} uuid={activeUuid} />
        <TeamOpsScreen conn={conn} uuid={activeUuid} onChanged={refresh} />
      </> : <EmptyState icon="people-outline" title="未绑定身份" subtitle={bindingHint} />}
    </ScrollView>
  );
}

export function ChatRoute(): JSX.Element {
  const { conn, activeUuid, connected } = useApp();
  const navigation = useRootNavigation();
  return (
    <View style={styles.root}>
      {conn && activeUuid ? <ChatScreen key={activeUuid} conn={conn} uuid={activeUuid} connected={connected} /> : (
        <View style={styles.body}>
          <PageHeader title="聊天" connected={connected} />
          <SettingsGroup><SettingsRow icon="link-outline" label="绑定身份后使用聊天" divider={false} onPress={() => navigation.navigate('Bind')} /></SettingsGroup>
        </View>
      )}
    </View>
  );
}

export function ServerToolsRoute(): JSX.Element {
  const { conn, activeUuid, connected } = useApp();
  return <View style={styles.root}>{conn && <MonitorScreen key={activeUuid} conn={conn} uuid={activeUuid} connected={connected} management />}</View>;
}

export function StorageRoute(): JSX.Element {
  const { conn, activeUuid, connected } = useApp();
  const navigation = useRootNavigation();
  return <View style={styles.root}>
    {conn && activeUuid ? <MeScreen key={activeUuid} conn={conn} uuid={activeUuid} connected={connected} /> : (
      <View style={styles.body}>
        <PageHeader title="存储" connected={connected} />
        <SettingsGroup><SettingsRow icon="link-outline" label="绑定身份后查看存储" divider={false} onPress={() => navigation.navigate('Bind')} /></SettingsGroup>
      </View>
    )}
  </View>;
}

export function BqRoute(): JSX.Element {
  const { conn } = useApp();
  return <View style={styles.root}>{conn && <BqScreen conn={conn} />}</View>;
}

export function SettingsRoute(): JSX.Element {
  return <ScrollView contentContainerStyle={styles.body}><SettingsScreen /></ScrollView>;
}

export function SessionRoute(): JSX.Element {
  const { conn, disconnect } = useApp();
  return <View style={styles.root}>{conn && <SessionScreen conn={conn} onSelfRevoked={disconnect} />}</View>;
}

const styles = StyleSheet.create({
  root: { flex: 1 },
  body: { flexGrow: 1, paddingHorizontal: spacing.l, paddingTop: spacing.m, paddingBottom: spacing.xl },
});

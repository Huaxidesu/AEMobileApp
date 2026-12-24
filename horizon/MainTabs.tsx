// 由 integration/shell.cjs 从上游生成。
import React from 'react';
import { Text } from 'react-native';
import { DefaultTheme } from '@react-navigation/native';
import { createBottomTabNavigator } from '@react-navigation/bottom-tabs';
import { Ionicons } from '@expo/vector-icons';
import { useTheme, type Palette } from '../upstream/src/theme';
import ItemsScreen from './inventory/ItemsScreen';
import CraftScreen from './inventory/CraftScreen';
import LazyMonitor from './monitor/MonitorScreen';
import ChatScreen, { useUnread } from './conversation/ChatScreen';
import SettingsScreen from './SettingsScreen';

const Tabs = createBottomTabNavigator();

/** 设置子页共用的原生导航头（跟随当前主题） */
export const subHeader = (title: string, colors: Palette) => ({
  headerShown: true,
  headerTitle: title,
  headerStyle: { backgroundColor: colors.surface },
  headerTintColor: colors.text,
  headerTitleStyle: { color: colors.text, fontSize: 16, fontWeight: '700' as const },
  headerShadowVisible: false,
});

export function navThemeFor(colors: Palette) {
  return {
    ...DefaultTheme,
    dark: colors.isDark,
    colors: {
      ...DefaultTheme.colors,
      background: colors.bg,
      card: colors.surface,
      text: colors.text,
      border: colors.border,
      primary: colors.accent,
      notification: colors.accent,
    },
  };
}

const TAB_ICONS: Record<string, keyof typeof Ionicons.glyphMap> = {
  Items: 'grid',
  Craft: 'construct',
  Monitor: 'pulse',
  Chat: 'chatbubbles',
  Settings: 'settings',
};

export function MainTabs() {
  const { colors } = useTheme();
  const unread = useUnread();
  const guest = false;
  return (
    <Tabs.Navigator
      initialRouteName={guest ? 'Chat' : 'Items'}
      screenOptions={({ route }) => ({
        headerShown: false,
        tabBarActiveTintColor: colors.accent,
        tabBarInactiveTintColor: colors.textFaint,
        tabBarBadgeStyle: { backgroundColor: colors.bad, color: '#fff', fontSize: 10 },
        tabBarStyle: {
          backgroundColor: colors.surface,
          borderTopColor: colors.border,
          height: 62,
          paddingBottom: 8,
          paddingTop: 6,
        },
        tabBarLabel: ({ color }) => <Text style={{ color, fontSize: 10, fontWeight: '600' }}>{TAB_LABELS[route.name]}</Text>,
        tabBarIcon: ({ color, size }) => <Ionicons name={TAB_ICONS[route.name] ?? 'ellipse'} size={size - 2} color={color} />,
      })}
    >
      {guest ? null : <Tabs.Screen name="Items" component={ItemsScreen} />}
      {guest ? null : <Tabs.Screen name="Craft" component={CraftScreen} />}
      {guest ? null : <Tabs.Screen name="Monitor" component={LazyMonitor} />}
      <Tabs.Screen
        name="Chat"
        component={ChatScreen}
        options={{ tabBarBadge: unread > 0 ? (unread > 99 ? '99+' : unread) : undefined }}
      />
      <Tabs.Screen name="Settings" component={SettingsScreen} />
    </Tabs.Navigator>
  );
}

const TAB_LABELS: Record<string, string> = {
  Items: '物品',
  Craft: '合成',
  Monitor: '监控',
  Chat: '聊天',
  Settings: '设置',
};

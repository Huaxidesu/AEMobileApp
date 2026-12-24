// 从固定快照生成上游导航与启动动画，保留产品自己的连接生命周期。
const fs = require('node:fs');
const read = name => fs.readFileSync('upstream/' + name, 'utf8').replace(/\r\n/g, '\n');
const nav = read('src/navigation.tsx');
const app = read('App.tsx');
function section(text,start,end) {
  const a = text.indexOf(start), b = text.indexOf(end,a);
  if (a < 0 || b <= a) throw Error('上游结构变化，请检查 ' + start);
  return text.slice(a,b);
}
function output(name, text) {
  const path = 'horizon/' + name + '.tsx';
  const result = '// 由 integration/shell.cjs 从上游生成。\n' + text.trimEnd() + '\n';
  if (process.argv.includes('--check')) {
    require('node:assert/strict').equal(fs.readFileSync(path, 'utf8').replace(/\r\n/g, '\n'),result);
  } else fs.writeFileSync(path, result);
}
output('MainTabs', `import React from 'react';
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

` + section(nav, 'const Tabs =', 'function MainTabs()').replace('const subHeader', 'export const subHeader').replace('function navThemeFor', 'export function navThemeFor') +
  'export function MainTabs() {\n  const { colors } = useTheme();\n  const unread = useUnread();\n  const guest = false;\n  return (\n' +
  section(nav, '    <Tabs.Navigator', 'export default function RootNavigator'));
output('BootOverlay', `import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { useTheme, themedStyles, spacing } from '../upstream/src/theme';
import { APP_VERSION } from './version';
const BOOT_ICON_RISE = 108;
let bootIntroPlayed = false;
` + section(app, 'function BootOverlay(', 'function FailScreen(')
    .replace('function BootOverlay', 'export function BootOverlay')
    .replace('./assets/boot-icon.png', '../upstream/assets/boot-icon.png')
    .replace('>AEMobile<','>Horizon<') + app.slice(app.indexOf('const styles = themedStyles')));

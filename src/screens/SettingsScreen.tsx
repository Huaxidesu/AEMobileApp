// 设置总览：连接 / 内容 / 存储 / 关于。具体配置都在各自的子页里
import React, { useCallback, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Switch, Text, View } from 'react-native';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useConfig } from '../config';
import { useChat } from '../chat';
import { baseUrl } from '../api';
import { formatBytes, summarizeCache } from '../cache';
import { getInstalledInfo, getOnlinePackBytes } from '../iconpack';
import { BUILTIN_SERVERS, getServerListUrl, loadCachedServerList } from '../serverlist';
import { shortUrlLabel } from '../urlutil';
import { APP_VERSION } from '../appinfo';
import { themedStyles, useTheme, spacing } from '../theme';
import { SettingsGroup, SettingsRow, StatusDot } from '../components';
import { useGrid } from '../gridprefs';
import { useChatPrefs } from '../chatprefs';
import { useCraftPrefs } from '../craftprefs';
import { useCraftTracks } from '../crafttrack';
import { ensureNotifyPermission, keepAliveSupported } from '../nativekeep';

export default function SettingsScreen({ navigation }: any) {
  const { colors, mode } = useTheme();
  const { prefs, pageSize, setMode, setShowNames } = useGrid();
  const paged = prefs.mode === 'page';
  const { config, complete, accountName, guest } = useConfig();
  const { name: chatName } = useChat();
  const { prefs: chatPrefs } = useChatPrefs();
  const craftPrefsAll = useCraftPrefs();
  const { runningCount, tracks } = useCraftTracks();
  const insets = useSafeAreaInsets();
  const [cacheBytes, setCacheBytes] = useState<number | null>(null);
  const [cacheCount, setCacheCount] = useState(0);
  const [iconVersion, setIconVersion] = useState<string | null>(getInstalledInfo().version);
  const [packBytes, setPackBytes] = useState<number | null>(null);
  const [onlineLines, setOnlineLines] = useState(0);

  // 从子页返回时刷新：清理缓存、装完图标库、改了在线列表都会变
  useFocusEffect(
    useCallback(() => {
      let alive = true;
      summarizeCache().then((s) => {
        if (!alive) return;
        setCacheBytes(s.total);
        setCacheCount(s.count);
      });
      getOnlinePackBytes().then((b) => alive && setPackBytes(b));
      loadCachedServerList().then((hit) => alive && setOnlineLines(hit ? hit.entries.length : 0));
      setIconVersion(getInstalledInfo().version);
      return () => {
        alive = false;
      };
    }, []),
  );

  const net = config.mainnet;
  const mainnetText = net ? `DIM ${net.dimid} · (${net.x}, ${net.y}, ${net.z})` : '未选择主网';

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: spacing.l + insets.top }]}>
        <View style={{ flexDirection: 'row', alignItems: 'baseline', gap: 8 }}>
          <Text style={styles.title}>设置</Text>
          {/* 版本号常驻标题行：玩家确认装的是哪一版不用再进「关于」 */}
          <Text style={styles.headerVersion}>v{APP_VERSION}</Text>
        </View>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
          <StatusDot ok={complete} />
          <Text style={styles.subtitle}>
            {complete ? `${accountName} · ${baseUrl(config)}${guest ? ' · 仅聊天' : ''}` : '未配置服务器'}
          </Text>
        </View>
      </View>

      <ScrollView contentContainerStyle={{ padding: spacing.l, paddingBottom: spacing.xxl }}>
        <SettingsGroup
          title="连接"
          footnote={
            guest
              ? '仅聊天模式：只能看公屏。填上访问密码并选择主网后保存，即刻解锁物品 / 合成 / 监控'
              : '多账号：每个账号保存一套地址、密码与主网，切换即换服务器'
          }
        >
          <SettingsRow
            icon={guest ? 'eye-outline' : 'person-circle'}
            label="账号与主网"
            detail={
              complete
                ? `${accountName}\n${baseUrl(config)} · ${guest ? '仅聊天（免绑定码）' : mainnetText}`
                : '填写地址与密码后获取网络列表'
            }
            onPress={() => navigation.navigate('ServerSettings')}
          />
          <SettingsRow
            icon="server"
            label="服务器列表"
            value={`内置 ${BUILTIN_SERVERS.length} · 在线 ${onlineLines}`}
            detail={shortUrlLabel(getServerListUrl())}
            onPress={() => navigation.navigate('ServerList')}
            divider={false}
          />
        </SettingsGroup>

        <SettingsGroup
          title="合成"
          footnote={
            keepAliveSupported()
              ? '保活与提醒只影响本机：有订单在跟时保持连接，完成后发一条通知。若收不到提醒，请把本应用加入电池优化与自启动白名单'
              : '当前构建未带原生保活模块，只能在前台收到提醒'
          }
        >
          <SettingsRow
            icon="list"
            label="合成追踪"
            value={runningCount > 0 ? `进行中 ${runningCount}` : `共 ${tracks.length} 条`}
            detail="记录你自己下的订单，按合成 CPU 的状态判断完成"
            onPress={() => navigation.navigate('Tracks')}
          />
          <SettingsRow
            icon="pulse"
            label="AE 连接保活"
            detail={
              craftPrefsAll.prefs.keepAlive
                ? '有订单在跟时挂前台通知，锁屏也能收到完成提醒'
                : '关闭后 App 被系统回收就收不到提醒'
            }
            onPress={() => craftPrefsAll.setKeepAlive(!craftPrefsAll.prefs.keepAlive)}
            right={
              <Switch
                value={craftPrefsAll.prefs.keepAlive}
                onValueChange={(v) => craftPrefsAll.setKeepAlive(v)}
                trackColor={{ false: colors.surfaceHigh, true: colors.accent }}
                thumbColor={craftPrefsAll.prefs.keepAlive ? colors.bg : colors.textDim}
              />
            }
          />
          <SettingsRow
            icon="notifications-outline"
            label="完成提醒"
            detail={craftPrefsAll.prefs.notify ? '订单完成或未确认时发系统通知' : '关闭后只在追踪页里看结果'}
            onPress={async () => {
              const next = !craftPrefsAll.prefs.notify;
              if (next) {
                const ok = await ensureNotifyPermission();
                if (!ok) {
                  Alert.alert('通知权限未开启', '系统里关闭了本应用的通知权限，开了也不会弹出提醒。请到系统设置里允许通知。');
                }
              }
              craftPrefsAll.setNotify(next);
            }}
            divider={false}
            right={
              <Switch
                value={craftPrefsAll.prefs.notify}
                onValueChange={async (v) => {
                  if (v) await ensureNotifyPermission();
                  craftPrefsAll.setNotify(v);
                }}
                trackColor={{ false: colors.surfaceHigh, true: colors.accent }}
                thumbColor={craftPrefsAll.prefs.notify ? colors.bg : colors.textDim}
              />
            }
          />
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
            icon="text-outline"
            label="物品名称"
            detail={prefs.showNames ? '物品网格中每个图标下方显示名称' : '只显示图标与数量，搜索仍支持名称和拼音'}
            onPress={() => setShowNames(!prefs.showNames)}
            right={
              <Switch
                value={prefs.showNames}
                onValueChange={setShowNames}
                trackColor={{ false: colors.surfaceHigh, true: colors.accent }}
                thumbColor={prefs.showNames ? colors.bg : colors.textDim}
              />
            }
          />
          <SettingsRow
            icon="calculator"
            label="下单快捷键"
            value="三排数值"
            detail="合成下单页的 ×1 ×2 / +1 +64 / +1k +1M 等按钮，可自定义"
            onPress={() => navigation.navigate('QuantityKeys')}
          />
          <SettingsRow
            icon="color-palette"
            label="主题"
            value={mode === 'custom' ? '自定义' : mode === 'light' ? '浅色' : '深色'}
            detail="浅色 / 深色 / 自定义配色"
            onPress={() => navigation.navigate('Theme')}
            divider={false}
          />
        </SettingsGroup>

        <SettingsGroup title="内容">
          <SettingsRow
            icon="images"
            label="图标库"
            value={iconVersion ? `在线 ${iconVersion}` : '内置'}
            detail={packBytes ? `在线包占用 ${formatBytes(packBytes)} · 可换更新源` : '随安装包分发 · 可换更新源'}
            onPress={() => navigation.navigate('IconPack')}
            divider={false}
          />
        </SettingsGroup>

        <SettingsGroup title="聊天" footnote="手机发言在游戏里显示为 [HorizonApp][昵称]；游戏内公屏实时同步到手机，本地保留 7 天">
          <SettingsRow
            icon="chatbubbles-outline"
            label="聊天昵称"
            value={chatName || '未设置'}
            detail={chatName ? '点一下可以改，只影响显示' : '进聊天页时也可以设置'}
            onPress={() => navigation.navigate('ChatName')}
          />
          <SettingsRow
            icon="albums-outline"
            label="聊天样式"
            value={chatPrefs.styleMode === 'pills' ? '标签常驻' : '经典'}
            detail={
              chatPrefs.styleMode === 'pills'
                ? '名字在最前，队伍 / 服务器 / 世界一直显示'
                : '名字行只有队伍，点头像展开服务器和世界'
            }
            onPress={() => navigation.navigate('ChatStyle')}
          />
          <SettingsRow
            icon="text-outline"
            label="聊天外观"
            value={`${chatPrefs.fontSize}px · 头像 ${chatPrefs.avatarSize || '关'}`}
            detail={`气泡宽 ${chatPrefs.bubbleMaxWidth}% · ${
              chatPrefs.density === 'compact' ? '紧凑' : chatPrefs.density === 'cozy' ? '宽松' : '标准'
            }间距 · 可实时预览`}
            onPress={() => navigation.navigate('ChatAppearance')}
            divider={false}
          />
        </SettingsGroup>

        <SettingsGroup
          title="绑定码"
          footnote="绑定码泄露、换手机或怀疑被盗用时，在游戏里执行 /aemobile token reset；旧码会立刻失效，所有手机要用新码重连"
        >
          <SettingsRow
            icon="key-outline"
            label="重置绑定码"
            value="在游戏内执行"
            detail="/aemobile token reset"
            onPress={() =>
              Alert.alert(
                '重置绑定码',
                '为了安全，重置只能在游戏里执行。\n\n进入服务器后输入：/aemobile token reset\n\n聊天栏会显示新码，旧码和所有已连接的手机立即失效。',
                [{ text: '知道了' }],
              )
            }
            divider={false}
          />
        </SettingsGroup>

        <SettingsGroup title="存储">
          <SettingsRow
            icon="save"
            label="数据缓存"
            value={cacheBytes != null ? formatBytes(cacheBytes) : '—'}
            detail={`${cacheCount} 个文件 · 物品/合成/监控的离线副本，可清理`}
            onPress={() => navigation.navigate('CacheDetail')}
            divider={false}
          />
        </SettingsGroup>

        <SettingsGroup title="其他">
          <SettingsRow
            icon="information-circle-outline"
            label="关于"
            value={`v${APP_VERSION}`}
            onPress={() => navigation.navigate('About')}
            divider={false}
          />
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

// AEMobileApp 3.6.4：SetupScreen 的页头与卡片，ServerSettingsScreen 的登录表单与线路弹层。
import React, { useEffect, useRef, useState } from 'react';
import { Keyboard, Modal, ScrollView, Text, TouchableOpacity, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import AsyncStorage from '@react-native-async-storage/async-storage';
import { themedStyles, useTheme, radius, spacing } from '../../upstream/src/theme';
import {
  Chip, FieldLabel, GhostButton, PrimaryButton, SettingsGroup, SettingsRow, StyledInput,
} from '../../upstream/src/components';
import { useApp } from '../../src/ui/nav';
import { loadLastConn } from '../../src/ui/lastConn';
import { pinKey } from '../../src/net/tls-pin';
import { BUILTIN_DEFAULT_PORT, loginPrefill, parseDefaultLines, splitList } from '../../src/builddefaults';
import { loginAction, type LoginMode } from './loginForm';

// Expo 按字面量内联环境变量。只读构建期线路，不调用上游在线列表。
const lines = parseDefaultLines(
  splitList(process.env.EXPO_PUBLIC_DEFAULT_SERVER_HOSTS),
  splitList(process.env.EXPO_PUBLIC_DEFAULT_SERVER_NAMES),
  splitList(process.env.EXPO_PUBLIC_DEFAULT_SERVER_PORTS),
  splitList(process.env.EXPO_PUBLIC_DEFAULT_SERVER_TAGS),
  BUILTIN_DEFAULT_PORT,
);

export default function LoginScreen() {
  const { colors } = useTheme();
  const { authenticate, resetPassword, busy, error } = useApp();
  const [loaded, setLoaded] = useState(false);
  const [ip, setIp] = useState('');
  const [port, setPort] = useState('');
  const [name, setName] = useState('');
  const [pass, setPass] = useState('');
  const [tls, setTls] = useState(true);
  const [lineOpen, setLineOpen] = useState(false);
  const [prefilled, setPrefilled] = useState(false);
  const [resetOpen, setResetOpen] = useState(false);
  const [recoverCode, setRecoverCode] = useState('');
  const [newPass, setNewPass] = useState('');
  const [resetMsg, setResetMsg] = useState('');
  const [pinMsg, setPinMsg] = useState('');
  const [formError, setFormError] = useState('');
  const [pending, setPending] = useState<LoginMode | null>(null);
  const submitting = useRef(false);
  const disabled = busy || pending !== null;
  const currentLine = lines.find((line) => line.host === ip && line.port === port);

  useEffect(() => {
    let active = true;
    void loadLastConn().then((last) => {
      if (!active) return;
      const initial = loginPrefill(last, lines);
      if (initial) {
        setIp(initial.host);
        setPort(initial.port);
        setName(initial.name);
        setTls(initial.tls);
        setPrefilled(!!initial.line);
      }
      setLoaded(true);
    });
    return () => { active = false; };
  }, []);

  function changeEndpoint(host: string, nextPort: string) {
    setIp(host);
    setPort(nextPort);
    setPrefilled(false);
    setPinMsg('');
    setFormError('');
  }

  async function submit(mode: LoginMode) {
    if (busy || submitting.current) return;
    Keyboard.dismiss();
    const action = loginAction(mode, { host: ip, port, name, pass, tls, recoverCode, newPass });
    const showMessage = mode === 'reset' ? setResetMsg : mode === 'pin' ? setPinMsg : setFormError;
    if (action.error !== undefined) {
      showMessage(action.error);
      return;
    }
    submitting.current = true;
    setPending(mode);
    showMessage('');
    try {
      if (action.mode === 'pin') {
        await AsyncStorage.removeItem(pinKey(action.host, action.port));
        setPinMsg(`已重置 ${action.host}:${action.port} 的证书信任，下次连接重新记录指纹`);
      } else if (action.mode === 'reset') {
        const failure = await resetPassword(...action.args);
        setResetMsg(failure || '密码已重设；该账号全部会话已注销，请用新密码登录');
        if (!failure) {
          setRecoverCode('');
          setNewPass('');
          setPass('');
        }
      } else {
        await authenticate(...action.args);
      }
    } catch (e) {
      showMessage(mode === 'pin' ? '重置失败（本地存储不可用）' : e instanceof Error ? e.message : String(e));
    } finally {
      submitting.current = false;
      setPending(null);
    }
  }

  if (!loaded) return <View style={styles.screen} />;
  return (
    <SafeAreaView style={styles.screen} edges={['top', 'bottom']}>
      <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: spacing.l, paddingBottom: spacing.xxl }}>
        <View style={{ alignItems: 'center', gap: spacing.m, marginTop: spacing.xl, marginBottom: spacing.l }}>
          <Ionicons name="cube" size={56} color={colors.accent} />
          <Text style={styles.title}>Horizon</Text>
          <Text style={styles.subtitle}>深空矩阵新视野 · 移动端</Text>
        </View>

        <SettingsGroup title="登录">
          <View pointerEvents={disabled ? 'none' : 'auto'} style={{ padding: spacing.m, gap: spacing.m }}>
            <View>
              <FieldLabel text="账号名称" />
              <StyledInput value={name} onChangeText={setName} placeholder="账号名" autoCorrect={false} />
            </View>

            {lines.length > 0 && (
              <View>
                <FieldLabel text="线路" />
                <TouchableOpacity style={styles.lineRow} activeOpacity={0.7} onPress={() => setLineOpen(true)}>
                  <Ionicons name="git-branch" size={16} color={colors.accent2} />
                  <Text style={{ color: currentLine ? colors.text : colors.textDim, fontSize: 14, flex: 1 }} numberOfLines={1}>
                    {currentLine ? currentLine.name : '自定义地址'}
                  </Text>
                  {currentLine?.tag ? <Chip label={currentLine.tag} tone="neutral" /> : null}
                  <Ionicons name="chevron-down" size={16} color={colors.textFaint} />
                </TouchableOpacity>
              </View>
            )}
            {prefilled && currentLine && (
              <Text style={styles.cardBody}>
                已按构建期预置线路预填：{currentLine.name}{currentLine.tag ? ' · ' + currentLine.tag : ''}
              </Text>
            )}
            <View>
              <FieldLabel text="服务器地址（不带端口）" />
              <StyledInput value={ip} onChangeText={(v) => changeEndpoint(v, port)} placeholder="192.168.x.x" autoCorrect={false} />
            </View>
            <View>
              <FieldLabel text="端口（默认 44444）" />
              <StyledInput value={port} onChangeText={(v) => changeEndpoint(ip, v)} keyboardType="number-pad" />
            </View>
            <View>
              <FieldLabel text="密码" />
              <StyledInput value={pass} onChangeText={setPass} placeholder="密码" secure />
            </View>
          </View>
          <SettingsRow
            icon="shield-checkmark-outline"
            label="启用 TLS"
            detail="证书指纹首次信任"
            right={<Chip label={tls ? '安全' : '明文'} tone={tls ? 'ok' : 'warn'} />}
            onPress={() => setTls((v) => !v)}
            disabled={disabled}
          />
          <SettingsRow
            icon="refresh"
            label="重置已信任证书"
            onPress={() => void submit('pin')}
            divider={false}
            disabled={disabled}
          />
          {!!pinMsg && <Text style={[styles.cardBody, { padding: spacing.m }]}>{pinMsg}</Text>}
        </SettingsGroup>

        <View style={{ gap: spacing.s }}>
          {!!(formError || error) && (
            <View style={[styles.card, { backgroundColor: colors.badSoft, borderColor: colors.bad + '55' }]}>
              <Text accessibilityLiveRegion="polite" style={[styles.cardBody, { color: colors.bad }]}>{formError || error}</Text>
            </View>
          )}
          <PrimaryButton
            label="登录" icon="log-in-outline" onPress={() => void submit('login')}
            loading={pending === 'login' || (busy && !pending)} disabled={disabled}
          />
          <GhostButton
            label={pending === 'register' ? '注册中…' : '注册新账号'} icon="person-add-outline"
            onPress={() => void submit('register')} disabled={disabled}
          />
          <GhostButton
            label={resetOpen ? '收起重设密码' : '用恢复码重设密码'} icon={resetOpen ? 'chevron-up' : 'key-outline'}
            onPress={() => setResetOpen((v) => !v)} disabled={disabled}
          />
          {resetOpen && (
            <View style={styles.card} pointerEvents={disabled ? 'none' : 'auto'}>
              <Text style={styles.cardTitle}>重设密码</Text>
              <View>
                <FieldLabel text="恢复码" />
                <StyledInput value={recoverCode} onChangeText={setRecoverCode} placeholder="游戏内 /dsmnhmobile recover 生成的恢复码" />
              </View>
              <View>
                <FieldLabel text="新密码" />
                <StyledInput value={newPass} onChangeText={setNewPass} secure />
              </View>
              <GhostButton
                label={pending === 'reset' ? '处理中…' : '重设密码'} icon="key-outline"
                onPress={() => void submit('reset')} disabled={disabled}
              />
              {!!resetMsg && <Text accessibilityLiveRegion="polite" style={styles.cardBody}>{resetMsg}</Text>}
            </View>
          )}
        </View>
      </ScrollView>
      <Modal visible={lineOpen} transparent animationType="slide" onRequestClose={() => setLineOpen(false)}>
        <TouchableOpacity style={styles.mask} activeOpacity={1} onPress={() => setLineOpen(false)}>
          <View style={styles.sheet}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: spacing.m }}>
              <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700', flex: 1 }}>选择线路</Text>
            </View>
            <ScrollView style={{ maxHeight: 380 }}>
              {lines.map((line, i) => {
                const selected = line.host === ip && line.port === port;
                return (
                  <TouchableOpacity
                    key={`${line.host}:${line.port}:${i}`}
                    style={[styles.lineItem, selected && { borderColor: colors.accent, backgroundColor: colors.accentSoft }]}
                    onPress={() => {
                      changeEndpoint(line.host, line.port);
                      setLineOpen(false);
                    }}
                  >
                    <Ionicons name="server" size={18} color={selected ? colors.accent : colors.textDim} />
                    <View style={{ flex: 1 }}>
                      <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>
                        {line.name}
                      </Text>
                      <Text style={{ color: colors.textFaint, fontSize: 11, marginTop: 2 }} numberOfLines={1}>
                        {line.host}:{line.port}
                      </Text>
                    </View>
                    {line.tag ? <Chip label={line.tag} tone="neutral" /> : null}
                    {selected ? <Ionicons name="checkmark" size={18} color={colors.accent} /> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <Text style={{ color: colors.textFaint, fontSize: 11, marginTop: spacing.m, lineHeight: 16 }}>
              列表里没有的服务器，直接在上面「服务器地址」里手动填写。
            </Text>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  title: { color: colors.text, fontSize: 22, fontWeight: '700' },
  subtitle: { color: colors.textDim, fontSize: 13, textAlign: 'center', lineHeight: 20 },
  card: {
    backgroundColor: colors.surface,
    borderRadius: radius.m,
    padding: spacing.m,
    gap: spacing.m,
    borderWidth: 1,
    borderColor: colors.border,
  },
  cardTitle: { color: colors.text, fontSize: 15, fontWeight: '700' },
  cardBody: { color: colors.textDim, fontSize: 12, lineHeight: 18 },
  lineRow: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.m,
    paddingHorizontal: spacing.m,
    paddingVertical: 11,
  },
  lineItem: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.m,
    borderWidth: 1,
    borderColor: colors.border,
    borderRadius: radius.m,
    padding: spacing.m,
    marginBottom: spacing.s,
    backgroundColor: colors.surfaceAlt,
  },
  mask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.l,
    borderTopRightRadius: radius.l,
    padding: spacing.xl,
    paddingBottom: spacing.xxl,
  },
}));

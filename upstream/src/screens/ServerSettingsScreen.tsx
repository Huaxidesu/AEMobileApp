// 服务器与账号：多账号（连接预设）+ 线路选择 + 主网 + 保存
import React, { useEffect, useState } from 'react';
import { Alert, Modal, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useConfig } from '../config';
import { AENetwork, DEFAULT_PORT, authFailText, baseUrl, request, testConnection, normalizeToken } from '../api';
import {
  ServerAccount,
  accountLabel,
  accountSummary,
  createAccount,
  deleteAccount,
  getActiveAccount,
  getActiveAccountId,
  loadAccounts,
  setActiveAccountId,
  upsertAccount,
} from '../accounts';
import { ServerEntry, entryForHost, fetchServerList, loadCachedServerList, mergeServers } from '../serverlist';
import { readCache, serverKey, writeCache } from '../cache';
import { themedStyles, useTheme, radius, spacing, card } from '../theme';
import { Chip, FieldLabel, GhostButton, PrimaryButton, SettingsGroup, StatusDot, StyledInput } from '../components';
import { showToast } from '../toast';

export default function ServerSettingsScreen({ navigation }: any) {
  const { colors } = useTheme();
  const { reload } = useConfig();
  const insets = useSafeAreaInsets();

  const [accounts, setAccounts] = useState<ServerAccount[]>(() => loadAccounts());
  const [activeId, setActiveId] = useState<string>(() => getActiveAccountId());

  // 表单只服务于「当前编辑的账号」，切换账号时整体换掉
  const [name, setName] = useState('');
  // 协议固定 TCP（2.x 的 HTTP/HTTPS 选项已取消），字段只为兼容旧账号记录保留
  const [scheme] = useState('tcp');
  const [ip, setIp] = useState('');
  const [port, setPort] = useState(DEFAULT_PORT);
  const [token, setToken] = useState('');
  const [mainnet, setMainnet] = useState<AENetwork | null>(null);
  /** 当前账号是不是「游客（仅聊天）」：不填绑定码，只能看公屏 */
  const [guest, setGuest] = useState(false);

  const [lines, setLines] = useState<ServerEntry[]>(() => mergeServers([]));
  const [lineOpen, setLineOpen] = useState(false);
  const [refreshingLines, setRefreshingLines] = useState(false);
  const [networks, setNetworks] = useState<AENetwork[]>([]);
  const [pickerOpen, setPickerOpen] = useState(false);
  const [testing, setTesting] = useState(false);
  const [tested, setTested] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  // 网络列表与主网选择无关，按服务器指纹单独缓存
  const netKey = `networks:${serverKey({ scheme, ip, port, token, mainnet: null })}`;

  function applyForm(acc: ServerAccount) {
    setName(acc.name);
    setIp(acc.ip);
    setPort(acc.port);
    setToken(acc.token);
    setMainnet(acc.mainnet);
    setGuest(!!acc.guest);
    setTested(null);
  }

  /**
   * 表单 → 账号对象。
   *
   * **必须先展开原账号**：这个对象会整份覆盖存储里的账号，只列表单字段的话，
   * 聊天昵称（`chatName`）这类不在表单里的字段会被抹掉 —— 表现是「改完密码，
   * 进聊天页又要求重新设置昵称」（2026-11-01 实际发生过）。
   */
  function formAccount(): ServerAccount {
    const prev = loadAccounts().find((a) => a.id === activeId);
    return { ...(prev ?? ({} as ServerAccount)), id: activeId, name, scheme, ip, port, token, mainnet, guest, updatedAt: Date.now() };
  }

  useEffect(() => {
    applyForm(getActiveAccount());
    loadCachedServerList().then((hit) => {
      if (hit) setLines(mergeServers(hit.entries));
    });
    refreshLines(true);
  }, []);

  /** 拉一次在线线路；silent=true 时不打扰玩家（进入页面时的后台刷新） */
  async function refreshLines(silent = false) {
    setRefreshingLines(true);
    try {
      const entries = await fetchServerList();
      setLines(mergeServers(entries));
      if (!silent) showToast(`已更新 ${entries.length} 条在线线路`, 'ok');
    } catch (e: any) {
      if (!silent) showToast(e?.message ?? '获取在线线路失败', 'bad');
    } finally {
      setRefreshingLines(false);
    }
  }

  function switchAccount(target: ServerAccount) {
    if (target.id === activeId) return;
    // 切走前把当前表单落盘，避免修改密码未点保存即丢失
    upsertAccount(formAccount());
    setActiveAccountId(target.id);
    setActiveId(target.id);
    setAccounts(loadAccounts());
    applyForm(target);
    reload();
  }

  function addAccount() {
    upsertAccount(formAccount());
    const acc = createAccount({ scheme: 'tcp', port: DEFAULT_PORT, token: '', mainnet: null });
    setActiveAccountId(acc.id);
    setActiveId(acc.id);
    setAccounts(loadAccounts());
    applyForm(acc);
    reload();
    showToast('已新建账号，填好密码后保存', 'info');
  }

  function removeAccount() {
    if (accounts.length <= 1) {
      showToast('至少要保留一个账号', 'bad');
      return;
    }
    Alert.alert('删除账号', `确定删除「${accountLabel(accounts.find((a) => a.id === activeId) ?? accounts[0])}」吗？密码与主网会一起删除。`, [
      { text: '取消', style: 'cancel' },
      {
        text: '删除',
        style: 'destructive',
        onPress: () => {
          deleteAccount(activeId);
          const list = loadAccounts();
          const nextId = getActiveAccountId();
          setAccounts(list);
          setActiveId(nextId);
          applyForm(list.find((a) => a.id === nextId) ?? list[0]);
          reload();
          showToast('账号已删除', 'ok');
        },
      },
    ]);
  }

  async function openLinePicker() {
    setLineOpen(true);
    // 打开时同时用缓存里的在线列表刷新一次（在线源可能已更新）
    const hit = await loadCachedServerList();
    if (hit) setLines(mergeServers(hit.entries));
  }

  async function fetchNetworks() {
    if (!ip || !token) {
      showToast('请先填写服务器地址和密码', 'bad');
      return;
    }
    try {
      const resp = await request<AENetwork[]>({ scheme, ip, port, token, mainnet }, 'networks');
      if (!resp.succeed) {
        showToast(resp.message ?? '获取网络列表失败', 'bad');
        return;
      }
      const list = resp.body ?? [];
      if (list.length === 0) {
        showToast('你还没在 ME 控制器旁放置监控器', 'bad');
        return;
      }
      writeCache(netKey, list);
      setNetworks(list);
      setPickerOpen(true);
    } catch (e: any) {
      // 服务端给了失败码（密码不对、时钟偏差、封禁、游客受限）：地址明明是通的，
      // 报「无法连接服务器」会让玩家去查网络与防火墙，实际要换的是密码（2026-12-07 实际遇到）
      if (e?.xhrStatus === 401 || e?.code) {
        showToast(authFailText(e?.code), 'bad');
        return;
      }
      const hit = await readCache<AENetwork[]>(netKey);
      if (hit && hit.data.length > 0) {
        setNetworks(hit.data);
        setPickerOpen(true);
        showToast('连不上服务器，显示的是缓存的网络列表', 'bad');
      } else {
        showToast('无法连接服务器，先试试"测试连接"', 'bad');
      }
    }
  }

  async function runTest() {
    if (!ip) {
      showToast('请先填写服务器地址', 'bad');
      return;
    }
    setTesting(true);
    // 填了密码就连鉴权一起测：只测握手的话，绑定码错了也会显示「就绪」，
    // 玩家接着点获取网络列表才失败，看到的提示却是「无法连接服务器」
    const res = await testConnection(ip, port, guest ? '' : token);
    setTesting(false);
    if (!res.ok) {
      setTested(null);
      showToast('连接失败，请检查地址、端口和防火墙（mod 默认 44444）', 'bad');
      return;
    }
    const offset = res.offset ?? 0;
    const skew = Math.abs(offset) >= 30 ? `（已校正本机时钟偏差 ${Math.round(offset)} 秒）` : '';
    const ver = res.ver ? ` · mod ${res.ver}` : '';
    if (res.auth === 'failed') {
      // 地址是通的，问题在绑定码：显示「就绪」会误导玩家去查网络
      setTested(null);
      showToast(`服务器已连通${ver}，但${authFailText(res.code)}`, 'bad');
      return;
    }
    setTested('tcp');
    const tail = res.auth === 'ok' ? ' · 密码已验证' : '';
    showToast(`TCP 连接成功${ver}${tail}${skew}`, 'ok');
  }

  async function save() {
    if (!ip) {
      showToast('服务器地址不能为空', 'bad');
      return;
    }
    // 游客账号换了在线线路后没填绑定码：「保存设置」等价于继续以游客身份连接新线路，
    // 不能要求密码和主网，否则玩家选完线路无法保存
    if (guest && !token) {
      await enterGuest();
      return;
    }
    if (!token) {
      showToast('请填写访问密码', 'bad');
      return;
    }
    if (!mainnet) {
      showToast('请先获取并选择主网', 'bad');
      return;
    }
    setSaving(true);
    // 能走到这里说明密码和主网都已填写 —— 同时退出游客模式，解锁物品/合成/监控
    const acc = upsertAccount({ ...formAccount(), guest: false });
    setActiveAccountId(acc.id);
    setAccounts(loadAccounts());
    await reload();
    setSaving(false);
    showToast('设置已保存', 'ok');
    if (navigation.canGoBack()) navigation.goBack();
  }

  /**
   * 仅使用聊天功能：不填绑定码，只把地址存下来，进 App 只看公屏。
   *
   * 依赖服务端的「游客只读聊天」（`[chat] guest=true`）—— 没开的话连上就会被
   * 回 `GUEST_DISABLED`，聊天页会显示那句人话提示，不会静默失败。
   */
  async function enterGuest() {
    if (!ip) {
      showToast('先填服务器地址，或从「线路」里选一条', 'bad');
      return;
    }
    const acc = upsertAccount({ ...formAccount(), guest: true, token: '', mainnet: null });
    setActiveAccountId(acc.id);
    setAccounts(loadAccounts());
    setGuest(true);
    setToken('');
    setMainnet(null);
    await reload();
    showToast('已进入仅聊天模式，可看公屏并以服务器身份点歌', 'ok');
    // 首次配置时整棵导航树会切到主界面；从设置里进来必须自己回聊天页，
    // 否则玩家停留在表单上，看起来像「点了没反应」
    if (navigation.canGoBack()) navigation.navigate('Main', { screen: 'Chat' });
  }

  const currentLine = entryForHost(ip, port, lines);
  // 首次配置时这页是根路由；从设置里进来才需要返回按钮。用 canGoBack 判断，
  // 不能只看 complete——切换到还没配好的账号时它也会是 false。
  const isSetup = !navigation.canGoBack?.();

  return (
    <View style={styles.screen}>
      <ScrollView
        contentContainerStyle={{
          padding: spacing.l,
          // 首次配置时这页没有原生导航头，顶部要让出状态栏
          paddingTop: spacing.l + (isSetup ? insets.top : 0),
          paddingBottom: spacing.xxl,
        }}
      >
        {isSetup ? (
          <View style={{ marginBottom: spacing.l }}>
            <Text style={{ color: colors.text, fontSize: 22, fontWeight: '800' }}>连接服务器</Text>
            <Text style={{ color: colors.textFaint, fontSize: 11, marginTop: 2 }}>首次使用需要先完成这一步</Text>
          </View>
        ) : null}

        {isSetup ? (
          <View style={[card, { padding: spacing.l, marginBottom: spacing.l, borderColor: colors.accent }]}>
            <Text style={{ color: colors.accent, fontWeight: '700', fontSize: 14 }}>首次使用</Text>
            <Text style={{ color: colors.textDim, fontSize: 12, marginTop: 4, lineHeight: 18 }}>
              在游戏里的 ME 控制器旁放置「AE 监控器」，聊天栏会给出访问密码。选一条线路、填上密码，获取网络并选择主网即可。
              {'\n'}不想要物品/合成功能、也懒得去找绑定码？填好线路和地址后，可以直接
              <Text style={{ color: colors.accent, fontWeight: '600' }}> 仅使用聊天</Text>。
            </Text>
          </View>
        ) : null}

        {isSetup ? (
          <View style={{ marginBottom: spacing.l, gap: spacing.s }}>
            <GhostButton label="仅使用聊天功能（不用绑定码）" icon="chatbubbles-outline" onPress={enterGuest} />
            <Text style={{ color: colors.textFaint, fontSize: 11, lineHeight: 16, textAlign: 'center' }}>
              能收发服务器公屏聊天，也能以服务器身份点歌；没有物品 / 合成 / 监控。需要完整功能时再回来填绑定码即可。
            </Text>
          </View>
        ) : null}

        {guest ? (
          <View style={[card, { padding: spacing.m, marginBottom: spacing.l, borderColor: colors.warn }]}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
              <Ionicons name="eye-outline" size={14} color={colors.warn} />
              <Text style={{ color: colors.warn, fontWeight: '700', fontSize: 13 }}>仅聊天模式</Text>
            </View>
            <Text style={{ color: colors.textDim, fontSize: 11, marginTop: 4, lineHeight: 17 }}>
              当前账号没有绑定码：可看公屏聊天，并以服务器身份点歌（游戏里不显示点歌者）。填上访问密码并选择主网后保存，即刻解锁物品、合成与监控。
            </Text>
          </View>
        ) : null}

        {/* 账号 */}
        <SettingsGroup title="账号" footnote="每个账号保存一套地址、密码与主网，点一下即切换；保存后立刻生效">
          {accounts.map((acc, i) => {
            const active = acc.id === activeId;
            return (
              <TouchableOpacity
                key={acc.id}
                style={[styles.accRow, i < accounts.length - 1 && styles.divider]}
                activeOpacity={0.7}
                onPress={() => switchAccount(acc)}
              >
                <Ionicons
                  name={active ? 'radio-button-on' : 'radio-button-off'}
                  size={18}
                  color={active ? colors.accent : colors.textFaint}
                />
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: 14, fontWeight: '600' }} numberOfLines={1}>
                    {accountLabel(acc)}
                  </Text>
                  <Text style={{ color: colors.textFaint, fontSize: 11, marginTop: 2 }} numberOfLines={1}>
                    {accountSummary(acc)}
                  </Text>
                </View>
                {acc.guest ? <Chip label="仅聊天" tone="warn" /> : null}
                {active ? <Chip label="使用中" tone="accent" /> : null}
              </TouchableOpacity>
            );
          })}
          <View style={{ flexDirection: 'row', gap: spacing.s, padding: spacing.m }}>
            <View style={{ flex: 1 }}>
              <GhostButton label="新建账号" icon="add" onPress={addAccount} />
            </View>
            <View style={{ flex: 1 }}>
              <GhostButton label="删除当前" icon="trash" onPress={removeAccount} disabled={accounts.length <= 1} />
            </View>
          </View>
        </SettingsGroup>

        {/* 登录 */}
        <SettingsGroup title="登录">
          <View style={{ padding: spacing.m, gap: spacing.m }}>
            <View>
              <FieldLabel text="账号名称（可选，留空用线路名）" />
              <StyledInput value={name} onChangeText={setName} placeholder="例如 主号 / 小号" autoCorrect={false} />
            </View>

            <View>
              <FieldLabel text="线路" />
              <TouchableOpacity style={styles.lineRow} activeOpacity={0.7} onPress={openLinePicker}>
                <Ionicons name="git-branch" size={16} color={colors.accent2} />
                <Text style={{ color: currentLine ? colors.text : colors.textDim, fontSize: 14, flex: 1 }} numberOfLines={1}>
                  {currentLine ? currentLine.name : '自定义地址'}
                </Text>
                {currentLine?.tag ? <Chip label={currentLine.tag} tone="neutral" /> : null}
                <Ionicons name="chevron-down" size={16} color={colors.textFaint} />
              </TouchableOpacity>
            </View>

            {/* 从设置里进来时首次配置的顶部入口不在，选完在线线路后要能当场切游客 */}
            {isSetup ? null : (
              <View style={{ gap: spacing.s }}>
                <GhostButton
                  label={guest ? '以游客身份连接这条线路' : '仅使用聊天功能（不用绑定码）'}
                  icon="chatbubbles-outline"
                  onPress={enterGuest}
                />
                <Text style={{ color: colors.textFaint, fontSize: 11, lineHeight: 16 }}>
                  游客不需要绑定码：可看公屏并以服务器身份点歌。填上访问密码并选择主网后保存，即可解锁物品、合成与监控。
                </Text>
              </View>
            )}

            <View>
              <FieldLabel text="服务器地址（不带端口）" />
              <StyledInput value={ip} onChangeText={setIp} placeholder="例如 mc.dafeimao.net" autoCorrect={false} />
            </View>
            <View>
              <FieldLabel text="端口（mod 的 config 里 [server] port，默认 44444）" />
              <StyledInput value={port} onChangeText={setPort} keyboardType="number-pad" />
            </View>
            <View>
              <FieldLabel text="访问密码" />
              <StyledInput value={token} onChangeText={(v: string) => setToken(normalizeToken(v))} placeholder="放置监控器后聊天栏里的 26 位密码" secure />
            </View>

            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.m }}>
              <View style={{ flex: 1 }}>
                <GhostButton label={testing ? '测试中…' : '测试连接'} icon="pulse" onPress={runTest} disabled={testing} />
              </View>
              {tested ? (
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                  <StatusDot ok />
                  <Text style={{ color: colors.ok, fontSize: 12 }}>{tested.toUpperCase()} 就绪</Text>
                </View>
              ) : null}
            </View>
          </View>
        </SettingsGroup>

        {/* 主网 */}
        <SettingsGroup title="主网" footnote="监控器方块所在的 ME 网络，一般只有一个">
          <View style={{ padding: spacing.m, gap: spacing.m }}>
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.s }}>
              <Ionicons name="git-network" size={18} color={colors.accent2} />
              {mainnet && mainnet.x != null ? (
                <Text style={{ color: colors.text, fontSize: 14, flex: 1 }}>
                  DIM {mainnet.dimid} · ({mainnet.x}, {mainnet.y}, {mainnet.z})
                </Text>
              ) : (
                <Text style={{ color: colors.textFaint, fontSize: 14, flex: 1 }}>未选择</Text>
              )}
            </View>
            <GhostButton label="获取网络列表并选择" icon="download" onPress={fetchNetworks} />
            <Text style={{ color: colors.textFaint, fontSize: 11 }}>
              当前连接：{baseUrl({ scheme, ip, port, token, mainnet }) || '未配置'}
            </Text>
          </View>
        </SettingsGroup>

        <PrimaryButton
          label={saving ? '保存中…' : guest && !token ? '保存线路（仅聊天）' : '保存设置'}
          icon="checkmark"
          onPress={save}
          loading={saving}
        />
      </ScrollView>

      {/* 线路选择弹层 */}
      <Modal visible={lineOpen} transparent animationType="slide" onRequestClose={() => setLineOpen(false)}>
        <TouchableOpacity style={styles.mask} activeOpacity={1} onPress={() => setLineOpen(false)}>
          <View style={styles.sheet}>
            <View style={{ flexDirection: 'row', alignItems: 'center', marginBottom: spacing.m }}>
              <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700', flex: 1 }}>选择线路</Text>
              <TouchableOpacity onPress={() => refreshLines()} disabled={refreshingLines} style={styles.refreshBtn}>
                <Ionicons name="refresh" size={16} color={refreshingLines ? colors.textFaint : colors.accent} />
                <Text style={{ color: refreshingLines ? colors.textFaint : colors.accent, fontSize: 12, fontWeight: '600' }}>
                  {refreshingLines ? '获取中' : '更新在线列表'}
                </Text>
              </TouchableOpacity>
            </View>
            <ScrollView style={{ maxHeight: 380 }}>
              {lines.map((line) => {
                const selected = line.host === ip && line.port === port;
                return (
                  <TouchableOpacity
                    key={`${line.host}:${line.port}`}
                    style={[styles.lineItem, selected && { borderColor: colors.accent, backgroundColor: colors.accentSoft }]}
                    onPress={() => {
                      setIp(line.host);
                      setPort(line.port);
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
                    {line.source === 'online' ? <Chip label="在线" tone="accent2" /> : null}
                    {selected ? <Ionicons name="checkmark" size={18} color={colors.accent} /> : null}
                  </TouchableOpacity>
                );
              })}
            </ScrollView>
            <Text style={{ color: colors.textFaint, fontSize: 11, marginTop: spacing.m, lineHeight: 16 }}>
              列表里没有的服务器，直接在上面「服务器地址」里手动填写。在线列表的地址可在设置 → 服务器列表里改。
            </Text>
          </View>
        </TouchableOpacity>
      </Modal>

      {/* 主网选择弹层 */}
      <Modal visible={pickerOpen} transparent animationType="slide" onRequestClose={() => setPickerOpen(false)}>
        <TouchableOpacity style={styles.mask} activeOpacity={1} onPress={() => setPickerOpen(false)}>
          <View style={styles.sheet}>
            <Text style={{ color: colors.text, fontSize: 16, fontWeight: '700', marginBottom: spacing.m }}>选择主网（一般只有一个）</Text>
            <ScrollView style={{ maxHeight: 360 }}>
              {networks.map((n, i) => (
                <TouchableOpacity
                  key={i}
                  style={[styles.lineItem, mainnet === n && { borderColor: colors.accent, backgroundColor: colors.accentSoft }]}
                  onPress={() => {
                    setMainnet(n);
                    setPickerOpen(false);
                  }}
                >
                  <Ionicons name="git-network" size={18} color={colors.accent2} />
                  <Text style={{ color: colors.text, fontSize: 14, flex: 1 }}>
                    DIM {n.dimid} · ({n.x}, {n.y}, {n.z})
                  </Text>
                  {mainnet === n ? <Ionicons name="checkmark" size={18} color={colors.accent} /> : null}
                </TouchableOpacity>
              ))}
            </ScrollView>
          </View>
        </TouchableOpacity>
      </Modal>
    </View>
  );
}

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  divider: { borderBottomWidth: 1, borderBottomColor: colors.border },
  accRow: { flexDirection: 'row', alignItems: 'center', gap: spacing.m, paddingHorizontal: spacing.m, paddingVertical: 12 },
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
  refreshBtn: { flexDirection: 'row', alignItems: 'center', gap: 4, paddingVertical: 4, paddingHorizontal: 6 },
  mask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.surface,
    borderTopLeftRadius: radius.l,
    borderTopRightRadius: radius.l,
    padding: spacing.xl,
    paddingBottom: spacing.xxl,
  },
}));

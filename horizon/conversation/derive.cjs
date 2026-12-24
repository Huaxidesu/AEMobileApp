// node horizon/conversation/derive.cjs [--check]。升级前核对取用范围和哈希。
const fs = require('node:fs');
const path = require('node:path');
const { createHash } = require('node:crypto');
function source(name, expected) {
  const text = fs.readFileSync(path.join(__dirname, '../../upstream/src', name), 'utf8').replaceAll('\r', '');
  const hash = createHash('sha256').update(text).digest('hex');
  if (hash !== expected) throw Error(name + ' 已变更，请核对上游差异：' + hash);
  const lines = text.split('\n');
  return (a, b = a) => lines.slice(a - 1, b).join('\n');
}
function emit(name, ...parts) {
  const output = '// 从 AEMobileApp 3.6.4 派生，修改 derive.cjs 后重新生成。\n' + parts.join('\n').trimEnd() + '\n';
  const file = path.join(__dirname, name);
  if (process.argv.includes('--check')) {
    if (fs.readFileSync(file, 'utf8').replaceAll('\r', '') !== output) throw Error(name + ' 未同步');
  } else fs.writeFileSync(file, output);
}
const group = source('chatgroup.ts', '7e8cfe2e6a41a88045c3239d0486c2b6911d633fcec03ac7c8a4499e0ca53894');
const view = source('chatview.tsx', 'e5bc1311cf8ab952b9516cee648190fd4397a219263be43610eb806e326c7789');
const page = source('screens/ChatScreen.tsx', '033ca6d623417e996410b9636d8c7d74eacb10bae1345687b730cf4306b0400d');

// 用消息键与 UUID 取代 boot、seq 和昵称，保留五分钟窗口与日期分隔规则。
emit('chatgroup.ts',
  "import type { ChatMessage } from '../../src/net/chat-merge';",
  `type ChatLike = ChatMessage & { name: string; ts: number; srv?: string; teamColor?: string };`,
  group(30, 31), group(33, 36), group(38, 77), group(79, 83),
  `export function conversationRows(messages: ChatMessage[], uuid: string) {
  const msgs: ChatLike[] = [];
  for (const m of messages) {
    if (!m.ts) continue;
    msgs.push({ ...m, ts: m.ts < 1e12 ? m.ts * 1000 : m.ts, name: m.name || m.from, srv: m.server });
  }
  return buildRows(msgs, uuid);
}

function buildRows(msgs: ChatLike[], uuid: string): ChatRow[] {
  const now = Date.now();`,
  group(98, 102), group(112, 118), group(134, 135),
  '    const ident = JSON.stringify([m.from, srv, world, m.team, m.name, m.teamColor, m.teamSource]);',
  group(138, 145), '      key: m.key,', group(147), '      mine: m.from === uuid,', group(150, 200));

// 不推断上游类别与结构化附件。SkinHead 省略 kind 时仅展示本地头像。
emit('chatview.tsx',
  [view(10, 14), view(17, 18), view(20, 40)].join('\n').replaceAll("from './", "from '../../upstream/src/"),
  "import type { ChatRow } from './chatgroup';",
  view(84, 114), view(160, 269), view(271, 274),
  view(278, 279).replace('isPlayer && ', ''),
  view(282, 322).replace(' kind={row.kind} badge={isApp}', ''), view(331, 337),
  view(339, 342), view(346, 347), view(356, 362),
  view(367, 370), '              key={m.key}', view(372, 390),
  view(392, 404).replace('text={bodyText}', 'text={m.text}'), view(418, 421), view(424, 500));

// 保留页头、列表与输入栏。联系人使用 Horizon 入口，不加载上游网络模块。
emit('ChatScreen.tsx',
  page(9, 24), [page(26), page(31), page(52)].join('\n').replaceAll("from '../", "from '../../upstream/src/"),
  `import { useApp } from '../../src/ui/nav';
import { conversationRows, type ChatRow } from './chatgroup';
import { DayDivider, MessageGroup } from './chatview';
import { useConversation, useSession } from './Provider';
export { ChatProvider, usePublicMessages, useUnread } from './Provider';

const MAX_TEXT = 200;
type Props = { navigation: { navigate(route: 'Contacts'): void } };

export default function ChatScreen(props: Props) {
  const session = useSession();
  return <PublicChat key={session.key} {...props} />;
}

function PublicChat({ navigation }: Props) {`,
  page(64, 67),
  `  const session = useSession();
  const { identities, activeUuid, connected: online } = useApp();
  const name = identities.find(i => i.uuid === activeUuid)?.name || activeUuid;
  const { messages, draft, setDraft, send, sending: busy, error, reload } = useConversation('public');
  const [expandedKey, setExpandedKey] = useState<string | null>(null);
  const listRef = useRef<FlatList<ChatRow>>(null);
  const atBottom = useRef(true);
  useFocusEffect(useCallback(() => {
    const frame = requestAnimationFrame(() => listRef.current?.scrollToEnd({ animated: false }));
    return () => cancelAnimationFrame(frame);
  }, []));
  const rows = useMemo(() => conversationRows(messages, activeUuid), [messages, activeUuid]);
  const maxBubbleWidth = Math.round((win.width * prefs.bubbleMaxWidth) / 100);
  const openContacts = () => navigation.navigate('Contacts');
  const onSend = async () => { if (await send()) atBottom.current = true; };
  const onClear = () => Alert.alert('清空聊天记录', '仅清除本次会话的公聊显示，重新加载后可恢复。', [
    { text: '取消', style: 'cancel' },
    { text: '清空', style: 'destructive', onPress: () => session.clearPublic() },
  ]);
  const statusText = online ? '已连接' : '未连接';`,
  page(360, 373).replace("status === 'error'", 'error'), page(375, 377),
  `        <Pressable style={styles.nameChip} onPress={openContacts}>
          <SkinHead name={name} size={18} />
          <Text style={styles.nameText} numberOfLines={1}>{name}</Text>
        </Pressable>
        <Pressable style={styles.iconBtn} onPress={openContacts} hitSlop={8} accessibilityLabel="联系人与私聊">
          <Ionicons name="people-outline" size={18} color={colors.textDim} />
        </Pressable>
        <Pressable style={styles.iconBtn} onPress={reload} hitSlop={8} accessibilityLabel="刷新聊天历史">
          <Ionicons name="refresh-outline" size={18} color={colors.accent} />
        </Pressable>`,
  page(394, 404), page(406, 422), page(424, 436),
  `      {error ? <Text style={styles.gap} onPress={reload}>{error}</Text> : null}
      <View style={styles.inputBar}>
        <Pressable style={styles.plusBtn} hitSlop={8} onPress={openContacts} accessibilityLabel="联系人与私聊">
          <Ionicons name="add" size={19} color={colors.accent} />
        </Pressable>
        <TextInput`,
  page(528, 530).replace('onChangeText={onChangeText}', 'onChangeText={setDraft}'),
  `          placeholder={online ? '说点什么…' : '连接断开，恢复后可发送'}`,
  page(538, 556).replaceAll('cmdBusy', '!online'), page(598, 627), page(639, 669), page(681, 688), '}));');


// 物品详情 + 发起合成计划（服务端分片模拟，边算边回进度）
import React, { useMemo, useRef, useState } from 'react';
import { Alert, ScrollView, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSQLiteContext } from 'expo-sqlite';
import { useConfig } from '../config';
import { CraftPlan, formatItemCount, request } from '../api';
import { resolveItem } from '../db';
import { themedStyles, useTheme, radius, spacing, card } from '../theme';
import { Chip, FieldLabel, ItemIcon, PrimaryButton, GhostButton, Segmented, StyledInput } from '../components';
import { showToast } from '../toast';
import { applyOp, formatShort, isValidQuantity, parseQuantity } from '../quantity';
import { useQuantityPrefs } from '../quantityprefs';
import { useCraftPrefs } from '../craftprefs';
import { liteToWire } from '../craftopts';
import { buildPlanParams } from '../craftrequest';
import { canGenerateCraftPlan } from '../craftguard';

/** 轻量合成的说明：正文里太长，改成点标题弹窗查看 */
const LITE_HELP = [
  '「跟随网络」与游戏内合成面板的开关是同一个，读 AE2 维护的网络默认值。',
  '',
  '开启后由 AE2 的快速计划计算，大订单可以秒级出结果。',
  '',
  '代价是它是近似算法：不支持替换、不支持通道样板、同一产物有多个样板时只取一份，结果可能与完整计划不同。',
].join('\n');

export default function ItemDetailScreen({ route, navigation }: any) {
  const { colors } = useTheme();
  const db = useSQLiteContext();
  const { config } = useConfig();
  const { prefs: qtyPrefs } = useQuantityPrefs();
  const { prefs: craftPrefs, setLite } = useCraftPrefs();
  const raw = route.params.item as { item_name?: string; name?: string; meta: number; nbt?: string; count: number; craftable: boolean };
  const itemName = raw.name ?? raw.item_name ?? '';
  /** 只有服务端明确标记为可合成的条目才开放计划入口；缺失或 false 一律拒绝。 */
  const canCraft = canGenerateCraftPlan(raw);
  const resolved = useMemo(() => resolveItem(db, { name: itemName, meta: raw.meta, nbt: raw.nbt }), [raw]);
  const isFluid = resolved.isFluid === true;
  const isEssentia = resolved.isEssentia === true;
  /** 输入框留空即按 1 计；三种类型共用同一套按钮与同一套解析规则 */
  const [countText, setCountText] = useState('');
  const [calculating, setCalculating] = useState(false);
  const [resolvedCount, setResolvedCount] = useState(0);
  /** 用户中途返回：结果回来时直接丢弃，不要再跳页 */
  const abandonedRef = useRef(false);

  const count = parseQuantity(countText);
  const countValid = isValidQuantity(countText);

  /** 点一下按钮就按当前值运算并写回，空串按 1 参与运算 */
  function pressOp(kind: 'mul' | 'add', value: number) {
    setCountText((current) => applyOp(current, { kind, value }));
  }

  function opRow(values: number[], kind: 'mul' | 'add', prefix: string) {
    return (
      <View style={styles.opRow}>
        {values.map((value, index) => (
          <TouchableOpacity
            key={prefix + String(index)}
            style={styles.quick}
            onPress={() => pressOp(kind, value)}
            activeOpacity={0.7}
          >
            <Text style={styles.quickText}>
              {kind === 'mul' ? '×' : '+'}
              {formatShort(value)}
            </Text>
          </TouchableOpacity>
        ))}
      </View>
    );
  }

  async function generate() {
    // 不可合成的流体、源质或物品仍可打开详情查看信息，但绝不能进入合成计划流程。
    // 线上旧版服务端对不可合成目标也可能返回「已拥有」的伪计划，因此必须在客户端先拦截。
    if (!canCraft) {
      showToast('该条目当前不可合成，无法生成合成计划', 'bad');
      return;
    }
    if (!countValid) {
      showToast('数量写法看不懂，请重新输入（可用的后缀是 k / m / g / t）', 'bad');
      return;
    }
    setCalculating(true);
    setResolvedCount(0);
    abandonedRef.current = false;
    try {
      // 服务端分片执行模拟，每片回一条进度（body 是 "SIMULATING - resolved: N"）
      const resp = await request<CraftPlan>(
        config,
        'plan',
        buildPlanParams(config, {
          item: resolved.original_name ?? resolved.name,
          meta: resolved.original_meta ?? resolved.meta,
          nbt: resolved.nbt ?? '',
          count,
          // 轻量合成三态：-1 跟随网络默认（与游戏内面板一致），0 关闭，1 开启
          lite: liteToWire(craftPrefs.lite),
        }),
        (body) => {
          const m = /resolved:s*(d+)/.exec(String(body));
          if (m) setResolvedCount(parseInt(m[1], 10));
        },
      );
      if (abandonedRef.current) return;
      if (!resp.succeed) {
        // 3.0.0 起服务端 populatePlan 用 IAEStackList，流体配方不再抛 ClassCastException，
        // 所以这里不再有「涉及流体 = 已知限制」的说法；只对其他类型错误作后备处理，不把 Java 堆栈展示给玩家
        const rawMsg = resp.message ?? '生成合成计划失败';
        const msg = /cannot be cast to|ClassCastException/.test(rawMsg)
          ? '服务端计算这个配方时出错了（内部类型错误），请把这条反馈给服务器管理员'
          : rawMsg;
        showToast(msg, 'bad');
        return;
      }
      const plan = resp.body;
      plan.plan.sort((a, b) => b.missing - a.missing);
      navigation.navigate('PlanReview', {
        plan,
        request: {
          item: resolved.original_name ?? resolved.name,
          meta: resolved.original_meta ?? resolved.meta,
          nbt: resolved.nbt ?? '',
          count,
          lite: liteToWire(craftPrefs.lite),
          dname: resolved.dname,
          icon: resolved.icon,
        },
      });
    } catch {
      if (!abandonedRef.current) showToast('获取合成计划失败，请检查连接', 'bad');
    } finally {
      if (!abandonedRef.current) setCalculating(false);
    }
  }

  function goBack() {
    if (calculating) {
      Alert.alert('注意', '返回将放弃正在生成的合成计划', [
        { text: '继续等待', style: 'cancel' },
        { text: '放弃', style: 'destructive', onPress: () => { abandonedRef.current = true; setCalculating(false); navigation.goBack(); } },
      ]);
    } else {
      navigation.goBack();
    }
  }

  return (
    <View style={styles.screen}>
      <ScrollView contentContainerStyle={{ padding: spacing.l, gap: spacing.m }}>
        <View style={[card, { alignItems: 'center', padding: spacing.xl, gap: spacing.m }]}>
          <ItemIcon uri={resolved.icon} size={80} fluid={resolved.isFluid} fluidColor={resolved.fluidColor} tint={resolved.aspectTint} />
          <Text style={{ color: colors.text, fontSize: 20, fontWeight: '700', textAlign: 'center' }}>{resolved.dname ?? resolved.name}</Text>
          <View style={{ flexDirection: 'row', gap: spacing.s, flexWrap: 'wrap', justifyContent: 'center' }}>
            <Chip label={`当前存量 ${formatItemCount(raw.count)}${isFluid ? ' mB' : ''}`} tone="accent" icon="cube-outline" />
            {canCraft ? <Chip label="可合成" tone="ok" icon="hammer" /> : <Chip label="不可合成" tone="neutral" />}
            {isFluid ? <Chip label="流体" tone="accent2" icon="water" /> : null}
            {isEssentia ? <Chip label="源质要素" tone="accent2" icon="flask" /> : null}
          </View>
          <Text style={{ color: colors.textFaint, fontSize: 11 }}>
            {resolved.original_name ? `${resolved.original_name} → ` : ''}
            {resolved.name}:{resolved.meta}
          </Text>
        </View>

        {canCraft ? (
          <View style={{ gap: spacing.s }}>
          <FieldLabel text={isFluid ? '合成数量（mB）' : isEssentia ? '合成数量（个）' : '合成数量'} />
          <StyledInput
            value={countText}
            onChangeText={setCountText}
            keyboardType="default"
            placeholder="留空按 1 计，可输入 1k / 1m 这类写法"
            right={
              countText ? (
                <TouchableOpacity onPress={() => setCountText('')} style={styles.clear} activeOpacity={0.7}>
                  <Ionicons name="close-circle" size={18} color={colors.textFaint} />
                </TouchableOpacity>
              ) : null
            }
          />
          <Text style={{ color: countValid ? colors.textDim : colors.bad, fontSize: 12 }}>
            {countValid
              ? `实际下单 ${formatItemCount(count)}${isFluid ? ' mB' : isEssentia ? ' 个' : ' 件'}`
              : '看不懂这个写法，会按 1 计。可用后缀：k / m / g / t'}
          </Text>

          {opRow(qtyPrefs.mul, 'mul', 'mul')}
          {opRow(qtyPrefs.addSmall, 'add', 'add')}
          {opRow(qtyPrefs.addLarge, 'add', 'big')}

          <View style={{ gap: 4, marginTop: spacing.s }}>
            {/* 说明太长，正文里不显示，点标题看解释 */}
            <TouchableOpacity
              activeOpacity={0.7}
              onPress={() => Alert.alert('轻量合成', LITE_HELP, [{ text: '知道了' }])}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', marginTop: spacing.m, marginBottom: spacing.s }}
            >
              <Text style={{ color: colors.textDim, fontSize: 12 }}>轻量合成</Text>
              <Ionicons name="help-circle-outline" size={14} color={colors.textFaint} />
            </TouchableOpacity>
            <Segmented
              options={[
                { key: 'auto', label: '跟随网络' },
                { key: 'on', label: '开启' },
                { key: 'off', label: '关闭' },
              ]}
              value={craftPrefs.lite}
              onChange={setLite}
            />
          </View>

          {isEssentia ? (
            <Text style={{ color: colors.textFaint, fontSize: 11 }}>
              源质要素走神秘时代的要素样板（比如 Aer = 2 个风之碎片），能不能下单看服务器里有没有对应样板。
            </Text>
          ) : null}
          </View>
        ) : (
          <View style={[card, { gap: spacing.s, padding: spacing.l }]}>
            <Text style={{ color: colors.text, fontSize: 15, fontWeight: '700' }}>当前不可合成</Text>
            <Text style={{ color: colors.textDim, fontSize: 13, lineHeight: 20 }}>
              这个条目没有可用的合成样板，不能生成或提交合成计划。
            </Text>
          </View>
        )}

        {calculating ? (
          <View style={[card, { gap: spacing.s, alignItems: 'center', padding: spacing.xl }]}>
            <Text style={{ color: colors.accent, fontSize: 15, fontWeight: '700' }}>正在计算合成计划…</Text>
            <Text style={{ color: colors.textDim, fontSize: 13 }}>已解析 {resolvedCount} 个步骤</Text>
          </View>
        ) : canCraft ? (
          <View style={{ flexDirection: 'row', gap: spacing.s }}>
            <View style={{ flex: 1 }}>
              <GhostButton label="返回" icon="chevron-back" onPress={goBack} />
            </View>
            <View style={{ flex: 2 }}>
              <PrimaryButton label="生成合成计划" icon="arrow-forward" onPress={generate} disabled={resolved.name === ''} />
            </View>
          </View>
        ) : (
          <GhostButton label="返回" icon="chevron-back" onPress={goBack} />
        )}
      </ScrollView>
    </View>
  );
}

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  opRow: { flexDirection: 'row', gap: spacing.s },
  quick: {
    flex: 1,
    alignItems: 'center',
    paddingVertical: 9,
    borderRadius: radius.s,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  quickText: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  clear: { paddingHorizontal: 4 },
}));

// 下单页快捷按钮的数值：三排各四个，改完立刻生效。数值本身是纯数据，存 quantityprefs。
import React, { useState } from 'react';
import { ScrollView, Text, View } from 'react-native';
import { themedStyles, useTheme, spacing, radius, card } from '../theme';
import { FieldLabel, GhostButton, StyledInput } from '../components';
import { formatShort, isValidQuantity, parseQuantity } from '../quantity';
import {
  DEFAULT_QUANTITY_PREFS,
  QUANTITY_ROW_LABELS,
  useQuantityPrefs,
  type QuantityRow,
} from '../quantityprefs';

const ROWS: QuantityRow[] = ['mul', 'addSmall', 'addLarge'];

const HINTS: Record<QuantityRow, string> = {
  mul: '对输入框里的数量做乘法，点一次算一次。默认 1 / 2 / 10 / 100。',
  addSmall: '小额加法，用来补零头。默认 1 / 64 / 100 / 1000。输入框为空时从 0 起算。',
  addLarge: '大额加法，适合后期成批下单。默认 1k / 1M / 1G / 1T。输入框为空时从 0 起算。',
};

export default function QuantityKeysScreen() {
  const { colors } = useTheme();
  const { prefs, setSlot, reset } = useQuantityPrefs();
  /** 输入过程中的原始文本：解析得出来才写回偏好，免得删到一半就被改回默认值 */
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  const keyOf = (row: QuantityRow, index: number) => row + ':' + String(index);

  function onChange(row: QuantityRow, index: number, text: string) {
    setDrafts((prev) => ({ ...prev, [keyOf(row, index)]: text }));
    const trimmed = text.trim();
    // 空串等于「还没输完」，此时不写回，等玩家补上数字
    if (!trimmed || !isValidQuantity(trimmed)) return;
    setSlot(row, index, parseQuantity(trimmed));
  }

  const displayOf = (row: QuantityRow, index: number) =>
    drafts[keyOf(row, index)] ?? String(prefs[row][index]);

  return (
    <ScrollView style={styles.screen} contentContainerStyle={{ padding: spacing.l, gap: spacing.m }}>
      <Text style={styles.intro}>
        这三个数值表只影响下单页的快捷按钮，不会改动服务器。每一格都可以填后缀写法，
        例如 1k、1m、1.5m；留空按 1 计。
      </Text>

      {ROWS.map((row) => (
        <View key={row} style={[card, { padding: spacing.m, gap: spacing.s }]}>
          <FieldLabel text={QUANTITY_ROW_LABELS[row]} />
          <Text style={styles.hint}>{HINTS[row]}</Text>
          <View style={styles.grid}>
            {prefs[row].map((value, index) => {
              const preview = (row === 'mul' ? '×' : '+') + formatShort(value);
              return (
                <View key={row + index} style={styles.cell}>
                  <StyledInput
                    value={displayOf(row, index)}
                    onChangeText={(t) => onChange(row, index, t)}
                    placeholder={String(DEFAULT_QUANTITY_PREFS[row][index])}
                    keyboardType="default"
                  />
                  <Text style={styles.preview}>{preview}</Text>
                </View>
              );
            })}
          </View>
        </View>
      ))}

      <Text style={styles.hint}>
        按钮上显示的是缩略写法：k = 千，M = 百万，G = 十亿，T = 万亿。
      </Text>

      <View style={{ marginTop: spacing.s }}>
        <GhostButton label="恢复默认数值" icon="refresh" onPress={() => { setDrafts({}); reset(); }} />
      </View>
      <View style={{ height: spacing.xl }} />
    </ScrollView>
  );
}

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  intro: { color: colors.textDim, fontSize: 12, lineHeight: 18 },
  hint: { color: colors.textFaint, fontSize: 11, lineHeight: 16 },
  grid: { flexDirection: 'row', gap: spacing.s },
  cell: { flex: 1, gap: 4 },
  preview: { color: colors.accent, fontSize: 11, fontWeight: '700', textAlign: 'center' },
}));

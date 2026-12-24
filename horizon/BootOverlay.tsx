// 由 integration/shell.cjs 从上游生成。
import React, { useEffect, useRef, useState } from 'react';
import { ActivityIndicator, Animated, Easing, Image, StyleSheet, Text, View } from 'react-native';
import { useTheme, themedStyles, spacing } from '../upstream/src/theme';
import { APP_VERSION } from './version';
const BOOT_ICON_RISE = 108;
let bootIntroPlayed = false;
export function BootOverlay({ visible, status }: { visible: boolean; status: string }) {
  const { colors } = useTheme();
  const [mounted, setMounted] = useState(true);
  /** 0 = 图标居中；1 = 图标已上移到位 */
  const intro = useRef(new Animated.Value(bootIntroPlayed ? 1 : 0)).current;
  /** 图标自身的「放大」：系统 splash 那一下之后由这里接手，避免中间断掉 */
  const pop = useRef(new Animated.Value(bootIntroPlayed ? 1 : 0)).current;
  /** 文字单独一条曲线：等图标让开位置再淡入，否则中途会压在图标上 */
  const textIn = useRef(new Animated.Value(bootIntroPlayed ? 1 : 0)).current;
  const fade = useRef(new Animated.Value(1)).current;

  useEffect(() => {
    if (bootIntroPlayed) return;
    bootIntroPlayed = true;
    Animated.parallel([
      Animated.timing(pop, {
        toValue: 1,
        duration: 300,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(intro, {
        toValue: 1,
        duration: 520,
        easing: Easing.out(Easing.cubic),
        useNativeDriver: true,
      }),
      Animated.timing(textIn, {
        toValue: 1,
        duration: 340,
        delay: 260,
        easing: Easing.out(Easing.quad),
        useNativeDriver: true,
      }),
    ]).start();
  }, [intro, pop, textIn]);

  useEffect(() => {
    if (visible) {
      setMounted(true);
      fade.setValue(1);
      return;
    }
    Animated.timing(fade, { toValue: 0, duration: 200, useNativeDriver: true }).start(({ finished }) => {
      if (finished) setMounted(false);
    });
  }, [visible, fade]);

  if (!mounted) return null;

  const iconY = intro.interpolate({ inputRange: [0, 1], outputRange: [0, -BOOT_ICON_RISE] });
  const iconScale = pop.interpolate({ inputRange: [0, 1], outputRange: [0.86, 1] });
  const textY = textIn.interpolate({ inputRange: [0, 1], outputRange: [10, 0] });

  return (
    <Animated.View style={[styles.boot, { opacity: fade }]} pointerEvents="none">
      <Animated.View style={{ transform: [{ translateY: iconY }, { scale: iconScale }] }}>
        <Image source={require('../upstream/assets/boot-icon.png')} style={styles.bootIcon} resizeMode="contain" />
      </Animated.View>
      <Animated.View style={[styles.bootText, { opacity: textIn, transform: [{ translateY: textY }] }]}>
        <Text style={styles.bootTitle}>Horizon</Text>
        {/* 版本号放在启动页：玩家升级后第一眼就能确认装的是哪一版 */}
        <Text style={styles.bootVersion}>v{APP_VERSION}</Text>
        <Text style={styles.bootSub}>GTNH AE 网络监控</Text>
        <ActivityIndicator color={colors.accent} style={{ marginTop: spacing.m }} />
        <Text style={styles.bootStatus}>{status}</Text>
      </Animated.View>
    </Animated.View>
  );
}

/** 库打不开时的兜底页：给出原因和重试，而不是留一块黑屏 */
const styles = themedStyles((colors) => ({
  root: { flex: 1 },
  container: { flex: 1, backgroundColor: colors.bg },
  boot: {
    ...StyleSheet.absoluteFillObject,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
  },
  bootIcon: { width: 128, height: 128 },
  // 图标上移到位后底边在 centerY-44，文字从 centerY+10 开始排，留 54dp 空档
  bootText: {
    position: 'absolute',
    left: 0,
    right: 0,
    top: '50%',
    marginTop: 10,
    alignItems: 'center',
    gap: 4,
  },
  bootTitle: { color: colors.text, fontSize: 22, fontWeight: '800', letterSpacing: 2 },
  bootVersion: { color: colors.accent, fontSize: 12, fontWeight: '600', letterSpacing: 1, marginTop: 2 },
  bootSub: { color: colors.textFaint, fontSize: 11, letterSpacing: 1 },
  bootStatus: { color: colors.textFaint, fontSize: 11, marginTop: 2, letterSpacing: 0.5 },
  fail: {
    flex: 1,
    backgroundColor: colors.bg,
    alignItems: 'center',
    justifyContent: 'center',
    padding: spacing.l,
    gap: spacing.m,
  },
  failTitle: { color: colors.text, fontSize: 17, fontWeight: '700' },
  failBody: { color: colors.textDim, fontSize: 12, lineHeight: 18, textAlign: 'center' },
  failBtn: {
    paddingHorizontal: spacing.l,
    paddingVertical: spacing.s,
    borderRadius: 8,
    backgroundColor: colors.surface,
    borderWidth: 1,
    borderColor: colors.border,
  },
  failBtnText: { color: colors.text, fontSize: 13, fontWeight: '600' },
  failHint: { color: colors.textFaint, fontSize: 11, lineHeight: 17, textAlign: 'center' },
}));

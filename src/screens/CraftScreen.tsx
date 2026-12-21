// 合成监控：CPU 列表 + 运行中任务详情 + 取消
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Alert, FlatList, Modal, StyleSheet, Text, TouchableOpacity, View } from 'react-native';
import { useSQLiteContext } from 'expo-sqlite';
import { useFocusEffect } from '@react-navigation/native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Ionicons } from '@expo/vector-icons';
import { useConfig } from '../config';
import { CraftingCPUInfo, CraftTaskItem, formatItemCount, openStream, parseFrame, request } from '../api';
import type { Stream } from '../net/conn';
import { CpuAccumulator, TaskAccumulator, frameError } from '../frames';
import {
  CPU_SORT_LABELS,
  arrangeCpuTasks,
  cpuProgress,
  nextCpuSortBy,
  sortCpus,
  toggleCpuSortDir,
} from '../cpulogic';
import { useCraftPrefs } from '../craftprefs';
import { resolveItem } from '../db';
import { formatAgo, readCache, scopeKey, writeCache } from '../cache';
import { themedStyles, useTheme, radius, spacing, card } from '../theme';
import { Chip, EmptyState, ItemIcon, PrimaryButton, StatusDot, ProgressBar, CenterLoading } from '../components';
import { showToast } from '../toast';
import { useAppActive } from '../useAppActive';

export default function CraftScreen() {
  const { colors } = useTheme();
  const db = useSQLiteContext();
  const { config } = useConfig();
  const { prefs: craftPrefs, setCpuSortBy, setCpuSortDir } = useCraftPrefs();
  const insets = useSafeAreaInsets();
  /** App 切后台时暂停 CPU 列表推送，回前台再续订 */
  const appActive = useAppActive();
  const [cpus, setCpus] = useState<CraftingCPUInfo[]>([]);
  const [connected, setConnected] = useState(false);
  const [detailCpu, setDetailCpu] = useState<CraftingCPUInfo | null>(null);
  /** 当前列表来自缓存的写入时间；收到实时帧后清空 */
  const [cachedAt, setCachedAt] = useState<number | null>(null);
  const esRef = useRef<Stream | null>(null);
  const liveRef = useRef(false);

  const cacheKey = `cpus:${scopeKey(config)}`;
  const sortedCpus = useMemo(
    () => sortCpus(cpus, craftPrefs.cpuSortBy, craftPrefs.cpuSortDir),
    [cpus, craftPrefs.cpuSortBy, craftPrefs.cpuSortDir],
  );
  const automationFallback = craftPrefs.cpuSortBy === 'automation' && cpus.some((c) => c.allowMode == null);

  // 先读缓存：离线打开也能看到上次的 CPU 列表，联网后由 SSE 覆盖
  useEffect(() => {
    let alive = true;
    liveRef.current = false;
    readCache<CraftingCPUInfo[]>(cacheKey).then((hit) => {
      if (!alive || !hit || liveRef.current) return;
      setCpus(hit.data);
      setCachedAt(hit.at);
    });
    return () => {
      alive = false;
    };
  }, [cacheKey]);

  const accRef = useRef(new CpuAccumulator());
  /** 旧服务端回填 NBT 时同一时刻只允许一个请求在途 */
  const hydratingRef = useRef(false);

  /**
   * 旧服务端（≤3.7.9）的 cpus 增量帧不带 NBT，用一次 cpusOnce 完整快照回填当前任务。
   * 只合并 item/meta 仍一致的记录，剩余量始终以流里的增量帧为准。
   */
  async function pumpHydration() {
    const acc = accRef.current;
    if (hydratingRef.current || !config.mainnet || !acc.hasHydration()) return;
    hydratingRef.current = true;
    const ids = acc.takeHydration();
    try {
      const resp = await request<CraftingCPUInfo[]>(config, 'cpusOnce', { ...config.mainnet });
      if (resp.succeed && Array.isArray(resp.body)) {
        acc.markHydration(ids);
        if (accRef.current === acc && acc.hydrate(resp.body) && esRef.current) {
          const list = acc.list();
          setCpus(list);
          setConnected(true);
          writeCache(cacheKey, list, 20000);
        }
      } else {
        acc.markHydration(ids);
      }
    } catch {
      // 失败时保留待回填标记，下一帧（含心跳）到达时再试
      acc.markHydration(ids);
    } finally {
      hydratingRef.current = false;
    }
  }

  const connect = useCallback(() => {
    esRef.current?.close();
    if (!config.mainnet) return;
    const { dimid, x, y, z } = config.mainnet;
    const es: Stream = openStream(config, 'cpus', {
      x, y, z, dimid,
      sid: accRef.current.sid || undefined,
    });
    esRef.current = es;
    es.addEventListener('message', (ev: any) => {
      const frame = parseFrame(ev.data);
      if (!frame) return;
      if (frameError(frame)) {
        es.close();
        setConnected(false);
        return;
      }
      const kind = accRef.current.apply(frame);
      setConnected(true);
      // 旧服务端增量帧缺少 NBT：立即回填；失败则等下一帧再试
      if (accRef.current.hasHydration() && !hydratingRef.current) void pumpHydration();
      if (kind === 'heartbeat') return;
      const list = accRef.current.list();
      liveRef.current = true;
      setCpus(list);
      setCachedAt(null);
      // 5s 一帧，限 20s 一次写盘
      writeCache(cacheKey, list, 20000);
    });
    // 断线重连由 net/conn.ts 统一处理（重连后自动续订）
    es.addEventListener('error', () => setConnected(false));
    // pumpHydration 只读取 config/cacheKey 与稳定 setter，随本回调一并更新
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config, cacheKey]);

  // 只在本页可见时连：SSE 每 5s 推一次 CPU 列表，切走就断
  useFocusEffect(
    useCallback(() => {
      if (!appActive) return;
      connect();
      return () => {
        esRef.current?.close();
        esRef.current = null;
      };
    }, [connect, appActive]),
  );

  return (
    <View style={styles.screen}>
      <View style={[styles.header, { paddingTop: spacing.l + insets.top }]}>
        <View>
          <Text style={styles.title}>合成监控</Text>
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: 2 }}>
            <StatusDot ok={connected} />
            <Text style={styles.subtitle}>
              {connected
                ? `${cpus.filter((c) => c.item).length} 台 CPU 运行中`
                : cachedAt
                ? `离线缓存 · ${formatAgo(cachedAt)}`
                : '连接中…'}
            </Text>
          </View>
        </View>
        <TouchableOpacity onPress={connect} style={styles.refresh}>
          <Ionicons name="refresh" size={20} color={connected ? colors.textDim : colors.accent} />
        </TouchableOpacity>
      </View>

      <View style={styles.toolbar}>
        <TouchableOpacity
          style={styles.segBtn}
          onPress={() => setCpuSortBy(nextCpuSortBy(craftPrefs.cpuSortBy))}
          accessibilityRole="button"
          accessibilityLabel={`CPU 排序类型：${CPU_SORT_LABELS[craftPrefs.cpuSortBy]}，点击切换`}
        >
          <Ionicons
            name={craftPrefs.cpuSortDir === 'asc' ? 'arrow-up' : 'arrow-down'}
            size={13}
            color={colors.accent}
          />
          <Text style={[styles.segText, { color: colors.accent }]}>{CPU_SORT_LABELS[craftPrefs.cpuSortBy]}</Text>
        </TouchableOpacity>
        <TouchableOpacity
          style={styles.segBtn}
          onPress={() => setCpuSortDir(toggleCpuSortDir(craftPrefs.cpuSortDir))}
          accessibilityRole="button"
          accessibilityLabel={`CPU 排序方向：${craftPrefs.cpuSortDir === 'asc' ? '升序' : '降序'}，点击切换`}
        >
          <Ionicons name="swap-vertical" size={13} color={colors.textDim} />
          <Text style={styles.segText}>{craftPrefs.cpuSortDir === 'asc' ? '升序' : '降序'}</Text>
        </TouchableOpacity>
      </View>
      {automationFallback ? (
        <View style={styles.sortHint}>
          <Ionicons name="information-circle-outline" size={13} color={colors.textFaint} />
          <Text style={styles.sortHintText}>当前服务端未上报自动化模式，按“全部允许”排序</Text>
        </View>
      ) : null}

      <FlatList
        data={sortedCpus}
        keyExtractor={(c) => String(c.idx)}
        contentContainerStyle={{ padding: spacing.l, gap: spacing.m }}
        ListEmptyComponent={!connected ? <CenterLoading text="正在获取 CPU 状态…" /> : <EmptyState icon="hardware-chip-outline" title="没有合成 CPU" subtitle="检查主网设置，或在 ME 网络里加装合成 CPU" />}
        renderItem={({ item: cpu }) => {
          const busy = cpu.item != null;
          const progress = cpuProgress(cpu);
          const resolved = busy ? resolveItem(db, { name: cpu.item!, meta: cpu.meta, nbt: cpu.nbt ?? undefined }) : null;
          return (
            <TouchableOpacity
              style={[card, { padding: spacing.m }]}
              activeOpacity={busy ? 0.7 : 1}
              onPress={() => busy && setDetailCpu(cpu)}
            >
              <View style={{ flexDirection: 'row', alignItems: 'center', gap: spacing.m }}>
                {busy ? <ItemIcon uri={resolved?.icon ?? null} size={38} /> : <View style={idleStyles.idleBox}><Ionicons name="cafe" size={22} color={colors.textFaint} /></View>}
                <View style={{ flex: 1 }}>
                  <Text style={{ color: colors.text, fontSize: 14, fontWeight: '700' }} numberOfLines={1}>
                    #{cpu.idx} {cpu.cpuName}
                  </Text>
                  {busy ? (
                    <Text style={{ color: colors.textDim, fontSize: 12 }} numberOfLines={1}>
                      {resolved?.dname ?? cpu.item} · 剩余 {formatItemCount(cpu.remainingCount)}
                    </Text>
                  ) : (
                    <Text style={{ color: colors.textFaint, fontSize: 12 }}>空闲中</Text>
                  )}
                  {/* 容量与并行度：下单时要靠这两个判断能否容纳 / 运行速度 */}
                  <Text style={{ color: colors.textFaint, fontSize: 10, marginTop: 2 }} numberOfLines={1}>
                    容量 {formatItemCount(cpu.storage)} · 并行 {cpu.parallelism}
                  </Text>
                </View>
                {busy ? <Chip label="运行中" tone="accent" icon="pulse" /> : <Chip label="空闲" tone="neutral" />}
              </View>
              {busy && progress != null ? (
                <View style={{ marginTop: spacing.m }}>
                  <ProgressBar ratio={progress} tone={colors.accent2} />
                </View>
              ) : null}
            </TouchableOpacity>
          );
        }}
      />

      {detailCpu ? (
        <CraftDetailModal
          cpu={detailCpu}
          onClose={() => {
            setDetailCpu(null);
            connect();
          }}
        />
      ) : null}
    </View>
  );
}

function CraftDetailModal({ cpu, onClose }: { cpu: CraftingCPUInfo; onClose: () => void }) {
  const { colors } = useTheme();
  const db = useSQLiteContext();
  const { config } = useConfig();
  const { prefs: craftPrefs, setHideStored } = useCraftPrefs();
  const appActive = useAppActive();
  const [tasks, setTasks] = useState<CraftTaskItem[] | null>(null);
  const [dead, setDead] = useState(false);
  const esRef = useRef<Stream | null>(null);

  const cacheKey = `details:${scopeKey(config)}#${cpu.idx}`;

  // 先铺上次的明细：连不上时至少能看到任务构成，而不是一直转圈
  useEffect(() => {
    let alive = true;
    setTasks(null);
    readCache<CraftTaskItem[]>(cacheKey).then((hit) => {
      if (!alive || !hit) return;
      setTasks((prev) => prev ?? hit.data);
    });
    return () => {
      alive = false;
    };
  }, [cacheKey]);

  useEffect(() => {
    if (!config.mainnet || !appActive) return;
    const { dimid, x, y, z } = config.mainnet;
    const taskAcc = new TaskAccumulator();
    let disposed = false;
    let refreshing = false;
    let pendingRefresh = false;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    /** 旧服务端（≤3.7.9）的 details 增量帧不带 NBT，用 detailsOnce 整表替换，避免幽灵重复行 */
    const refreshDetails = () => {
      if (disposed) return;
      pendingRefresh = true;
      if (refreshing) return;
      refreshing = true;
      pendingRefresh = false;
      request<CraftTaskItem[]>(config, 'detailsOnce', { ...config.mainnet!, cpuid: cpu.idx })
        .then((resp) => {
          if (disposed) return;
          if (!resp.succeed || !Array.isArray(resp.body)) {
            pendingRefresh = true;
            return;
          }
          taskAcc.seed(resp.body);
          const list = taskAcc.list();
          setTasks(list);
          setDead(false);
          writeCache(cacheKey, list, 20000);
        })
        .catch(() => {
          if (!disposed) pendingRefresh = true;
        })
        .finally(() => {
          refreshing = false;
          if (!disposed && pendingRefresh && !retryTimer) {
            retryTimer = setTimeout(() => {
              retryTimer = null;
              refreshDetails();
            }, 1500);
          }
        });
    };
    const es: Stream = openStream(config, 'details', {
      x, y, z, dimid,
      cpuid: cpu.idx,
    });
    esRef.current = es;
    es.addEventListener('message', (ev: any) => {
      const frame = parseFrame(ev.data);
      if (!frame) return;
      if (frameError(frame)) {
        setDead(true);
        es.close();
        return;
      }
      const kind = taskAcc.apply(frame);
      const needRefresh = taskAcc.takeRefreshNeeded();
      if (needRefresh) refreshDetails();
      if (kind === 'heartbeat') {
        setDead(false);
        return;
      }
      // 旧格式增量帧不就地改表，等 detailsOnce 的整表结果
      if (needRefresh) {
        setDead(false);
        return;
      }
      const list = taskAcc.list();
      setTasks(list);
      setDead(false);
      // 5s 一帧，限 20s 一次写盘
      writeCache(cacheKey, list, 20000);
    });
    es.addEventListener('error', () => setDead(true));
    return () => {
      disposed = true;
      if (retryTimer) clearTimeout(retryTimer);
      es.close();
    };
  }, [cpu.idx, cacheKey, appActive]);

  const sent = useMemo(() => (tasks ?? []).reduce((s, t) => s + t.numberSent, 0), [tasks]);
  const remaining = useMemo(() => (tasks ?? []).reduce((s, t) => s + t.numberRemainingToCraft, 0), [tasks]);
  const ratio = sent + remaining > 0 ? sent / (sent + remaining) : 0;
  const visibleTasks = useMemo(
    () => arrangeCpuTasks(tasks ?? [], craftPrefs.hideStored),
    [tasks, craftPrefs.hideStored],
  );

  function cancel() {
    Alert.alert('取消合成', `确定取消 CPU #${cpu.idx} 上的任务吗？已合成的部分会保留。`, [
      { text: '继续合成', style: 'cancel' },
      {
        text: '取消任务',
        style: 'destructive',
        onPress: async () => {
          try {
            await request(config, 'cancel', { ...(config.mainnet ?? {}), cpuid: cpu.idx });
            showToast('任务已取消', 'ok');
          } catch {
            showToast('取消失败', 'bad');
          }
          onClose();
        },
      },
    ]);
  }

  return (
    <Modal visible transparent animationType="slide" onRequestClose={onClose}>
      <View style={styles.mask}>
        <View style={styles.sheet}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
            <View style={{ flex: 1 }}>
              <Text style={{ color: colors.text, fontSize: 17, fontWeight: '800' }}>
                #{cpu.idx} {cpu.cpuName}
              </Text>
              <Text style={{ color: colors.textFaint, fontSize: 11, marginTop: 2 }}>
                容量 {formatItemCount(cpu.storage)} · 并行 {cpu.parallelism}
              </Text>
            </View>
            <TouchableOpacity onPress={onClose}>
              <Ionicons name="close" size={22} color={colors.textDim} />
            </TouchableOpacity>
          </View>

          <View style={{ gap: 6, marginTop: spacing.m }}>
            <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
              <Text style={{ color: colors.textDim, fontSize: 12 }}>已合成 {formatItemCount(sent)}</Text>
              <Text style={{ color: colors.textDim, fontSize: 12 }}>剩余 {formatItemCount(remaining)}</Text>
            </View>
            <ProgressBar ratio={ratio} height={8} />
          </View>

          <View style={styles.detailToolbar}>
            <Text style={{ color: colors.textFaint, fontSize: 11 }}>正在合成、计划合成置顶</Text>
            <TouchableOpacity
              style={[styles.segBtn, craftPrefs.hideStored && styles.segBtnActive]}
              onPress={() => setHideStored(!craftPrefs.hideStored)}
              accessibilityRole="checkbox"
              accessibilityState={{ checked: craftPrefs.hideStored }}
              accessibilityLabel="隐藏已储存物品"
            >
              <Ionicons
                name={craftPrefs.hideStored ? 'eye-off' : 'eye-outline'}
                size={13}
                color={craftPrefs.hideStored ? colors.accent : colors.textDim}
              />
              <Text style={[styles.segText, craftPrefs.hideStored && { color: colors.accent }]}>隐藏已储存物品</Text>
            </TouchableOpacity>
          </View>

          <FlatList
            style={{ marginTop: spacing.m, flexGrow: 0 }}
            data={visibleTasks}
            keyExtractor={(t, i) => `${t.name}:${t.meta}:${t.nbt ?? ''}:${i}`}
            ListEmptyComponent={
              dead || tasks === null ? (
                <CenterLoading text={dead ? '任务已结束或连接断开' : '正在获取任务明细…'} />
              ) : craftPrefs.hideStored && tasks.length > 0 ? (
                <EmptyState
                  icon="eye-off-outline"
                  title="没有正在合成或计划合成的物品"
                  subtitle="关闭「隐藏已储存物品」可查看全部现存内容"
                />
              ) : (
                <EmptyState icon="checkmark-circle-outline" title="这台 CPU 空闲了" />
              )
            }
            renderItem={({ item: t }) => {
              const r = resolveItem(db, t);
              return (
                <View style={[card, { flexDirection: 'row', alignItems: 'center', gap: spacing.m, padding: spacing.m, marginTop: spacing.s }]}>
                  <ItemIcon uri={r.icon} size={32} />
                  <View style={{ flex: 1 }}>
                    <Text style={{ color: colors.text, fontSize: 13 }} numberOfLines={1}>
                      {r.dname ?? t.name}
                    </Text>
                    <View style={{ flexDirection: 'row', gap: 10 }}>
                      {t.numberPresent > 0 ? <Text style={{ color: colors.textDim, fontSize: 11 }}>已储存 {formatItemCount(t.numberPresent)}</Text> : null}
                      {t.numberSent > 0 ? <Text style={{ color: colors.accent, fontSize: 11, fontWeight: '600' }}>合成中 {formatItemCount(t.numberSent)}</Text> : null}
                      {t.missing > 0 ? <Text style={{ color: colors.bad, fontSize: 11, fontWeight: '600' }}>缺失 {formatItemCount(t.missing)}</Text> : null}
                      {t.numberRemainingToCraft > 0 ? <Text style={{ color: colors.textDim, fontSize: 11 }}>剩余 {formatItemCount(t.numberRemainingToCraft)}</Text> : null}
                    </View>
                  </View>
                </View>
              );
            }}
          />

          <View style={{ marginTop: spacing.l }}>
            <PrimaryButton label="取消该任务" tone="bad" icon="stop" onPress={cancel} />
          </View>
        </View>
      </View>
    </Modal>
  );
}

const idleStyles = themedStyles((colors) => ({
  idleBox: {
    width: 38,
    height: 38,
    borderRadius: radius.s,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
  },
}));

const styles = themedStyles((colors) => ({
  screen: { flex: 1, backgroundColor: colors.bg },
  header: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    paddingHorizontal: spacing.l,
    paddingTop: spacing.l,
    paddingBottom: spacing.s,
  },
  title: { color: colors.text, fontSize: 22, fontWeight: '800' },
  subtitle: { color: colors.textFaint, fontSize: 11 },
  refresh: {
    width: 38,
    height: 38,
    borderRadius: radius.m,
    backgroundColor: colors.surfaceAlt,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: colors.border,
  },
  toolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.s,
    paddingHorizontal: spacing.l,
    paddingBottom: spacing.s,
  },
  segBtn: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: 8,
    paddingVertical: 7,
    borderRadius: radius.full,
    backgroundColor: colors.surfaceAlt,
    borderWidth: 1,
    borderColor: colors.border,
  },
  segBtnActive: { backgroundColor: colors.accentSoft, borderColor: colors.accent },
  segText: { color: colors.textDim, fontSize: 12, fontWeight: '600' },
  sortHint: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 5,
    paddingHorizontal: spacing.l,
    paddingBottom: spacing.s,
  },
  sortHintText: { color: colors.textFaint, fontSize: 11, flex: 1 },
  detailToolbar: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: spacing.s,
    marginTop: spacing.m,
  },
  mask: { flex: 1, backgroundColor: 'rgba(0,0,0,0.55)', justifyContent: 'flex-end' },
  sheet: {
    backgroundColor: colors.bg,
    borderTopLeftRadius: radius.l,
    borderTopRightRadius: radius.l,
    padding: spacing.xl,
    paddingBottom: spacing.xxl,
    maxHeight: '85%',
  },
}));

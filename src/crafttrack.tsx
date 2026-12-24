// 合成追踪：记录自己下的订单，靠 CPU 列表流判断完成，并在完成时提醒。
// 记录写在本机文件里（documentDirectory），杀掉 App 再进来还在。
import React, { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState } from 'react';
import * as FileSystem from 'expo-file-system';
import { useConfig } from './config';
import { useCraftPrefs } from './craftprefs';
import { CraftingCPUInfo, openStream, parseFrame } from './api';
import type { Stream } from './net/conn';
import { CpuAccumulator, frameError } from './frames';
import { advanceTrack, type TrackState } from './crafttracklogic';
import { postAlert, startKeepAlive, stopKeepAlive } from './nativekeep';

export interface CraftTrack {
  id: string;
  /** 下单的注册名与 meta（判定「这台 CPU 在做同一种东西」） */
  item: string;
  meta: number;
  nbt?: string | null;
  dname: string | null;
  icon: string | null;
  count: number;
  cpuIdx: number;
  cpuName: string;
  startedAt: number;
  state: TrackState;
  seenBusy: boolean;
  misses: number;
  /** 连续看到目标 CPU 空闲的帧数：极快的订单可能一帧都抓不到运行状态 */
  idleFrames?: number;
  finishedAt?: number;
}

/** 最多保留多少条历史，超出丢最旧的已结束记录 */
const MAX_TRACKS = 40;
const FILE = (FileSystem.documentDirectory ?? '') + 'craft-tracks.json';

function loadTracks(): CraftTrack[] {
  // 同步读不到（RN 的文件 API 是异步的），所以先用空列表，挂载后再异步补齐
  return [];
}

async function readTracks(): Promise<CraftTrack[]> {
  try {
    const info = await FileSystem.getInfoAsync(FILE);
    if (!info.exists) return [];
    const raw = await FileSystem.readAsStringAsync(FILE);
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as CraftTrack[]) : [];
  } catch {
    return [];
  }
}

async function writeTracks(tracks: CraftTrack[]): Promise<void> {
  try {
    await FileSystem.writeAsStringAsync(FILE, JSON.stringify(tracks));
  } catch {
    // 写不下就只在本次运行里有效
  }
}

function trim(tracks: CraftTrack[]): CraftTrack[] {
  if (tracks.length <= MAX_TRACKS) return tracks;
  // 先丢最旧的已结束记录，还在跑的保住
  const finished = tracks.filter((t) => t.state !== 'running').sort((a, b) => a.startedAt - b.startedAt);
  const drop = new Set<string>();
  let over = tracks.length - MAX_TRACKS;
  for (const t of finished) {
    if (over <= 0) break;
    drop.add(t.id);
    over--;
  }
  return tracks.filter((t) => !drop.has(t.id));
}

interface TrackCtx {
  tracks: CraftTrack[];
  /** 还在跑的条数 */
  runningCount: number;
  addTrack: (input: Omit<CraftTrack, 'id' | 'startedAt' | 'state' | 'seenBusy' | 'misses'>) => void;
  removeTrack: (id: string) => void;
  clearFinished: () => void;
}

const Ctx = createContext<TrackCtx | null>(null);

export function CraftTrackProvider({ children }: { children: React.ReactNode }) {
  const { config } = useConfig();
  const { prefs: craftPrefs } = useCraftPrefs();
  const [tracks, setTracks] = useState<CraftTrack[]>(loadTracks);
  /** 网络回调里拿的是快照，用 ref 保证判据是最新的 */
  const tracksRef = useRef<CraftTrack[]>(tracks);
  const streamRef = useRef<Stream | null>(null);
  const accRef = useRef(new CpuAccumulator());
  const keepAliveRef = useRef(false);

  useEffect(() => {
    tracksRef.current = tracks;
    void writeTracks(tracks);
  }, [tracks]);

  // 首次读取本机记录
  useEffect(() => {
    let alive = true;
    readTracks().then((list) => {
      if (!alive || list.length === 0) return;
      // 上次没退干净的「运行中」: CPU 可能早就换人了，标成失败并说明原因
      setTracks((prev) => (prev.length > 0 ? prev : list));
    });
    return () => {
      alive = false;
    };
  }, []);

  const runningCount = useMemo(() => tracks.filter((t) => t.state === 'running').length, [tracks]);

  const addTrack = useCallback((input: Omit<CraftTrack, 'id' | 'startedAt' | 'state' | 'seenBusy' | 'misses'>) => {
    const track: CraftTrack = {
      ...input,
      id: String(Date.now()) + '-' + Math.random().toString(36).slice(2, 7),
      startedAt: Date.now(),
      state: 'running',
      seenBusy: false,
      misses: 0,
      idleFrames: 0,
    };
    setTracks((prev) => trim([track, ...prev]));
  }, []);

  const removeTrack = useCallback((id: string) => {
    setTracks((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const clearFinished = useCallback(() => {
    setTracks((prev) => prev.filter((t) => t.state === 'running'));
  }, []);

  // 保活：有订单在跟且开关打开时挂前台服务，订单都结束就撤掉
  useEffect(() => {
    const want = craftPrefs.keepAlive && runningCount > 0;
    if (want === keepAliveRef.current) return;
    keepAliveRef.current = want;
    if (want) {
      void startKeepAlive('HorizonApp 正在跟踪合成', runningCount + ' 个订单进行中');
    } else {
      void stopKeepAlive();
    }
  }, [craftPrefs.keepAlive, runningCount]);

  // CPU 列表流：只在有订单在跟的时候连
  useEffect(() => {
    if (runningCount === 0 || !config.mainnet) {
      streamRef.current?.close();
      streamRef.current = null;
      return;
    }
    const { dimid, x, y, z } = config.mainnet;
    accRef.current = new CpuAccumulator();
    const es = openStream(config, 'cpus', { x, y, z, dimid });
    streamRef.current = es;
    es.addEventListener('message', (ev: any) => {
      const frame = parseFrame(ev.data);
      if (!frame) return;
      if (frameError(frame)) return;
      if (accRef.current.apply(frame) === 'heartbeat') return;
      const cpus = accRef.current.list();
      const current = tracksRef.current;
      if (current.every((t) => t.state !== 'running')) return;
      const finished: CraftTrack[] = [];
      const next = current.map((track) => {
        if (track.state !== 'running') return track;
        const cpu: CraftingCPUInfo | undefined = cpus.find((c) => c.idx === track.cpuIdx);
        const probe = cpu ? { item: cpu.item, meta: cpu.meta, remainingCount: cpu.remainingCount } : null;
        const advanced = advanceTrack(track, probe);
        if (advanced.state === 'running') {
          if (
        advanced.seenBusy === track.seenBusy &&
        advanced.misses === track.misses &&
        (advanced.idleFrames ?? 0) === (track.idleFrames ?? 0)
      ) {
        return track;
      }
          return { ...track, ...advanced };
        }
        const updated: CraftTrack = { ...track, ...advanced, finishedAt: Date.now() };
        finished.push(updated);
        return updated;
      });
      if (finished.length === 0 && next.every((t, i) => t === current[i])) return;
      setTracks(next);
      if (finished.length > 0 && craftPrefs.notify) {
        for (const t of finished) {
          const name = t.dname ?? t.item;
          const ok = t.state === 'done';
          void postAlert(
            ok ? '合成完成' : '合成未确认',
            ok ? name + ' ×' + t.count + ' 已完成' : name + ' 在 CPU #' + t.cpuIdx + ' 上没看到任务，请进游戏确认',
          );
        }
      }
    });
    es.addEventListener('error', () => {
      // 连接异常由 net/conn.ts 统一重连，这里不动订单状态
    });
    return () => {
      es.close();
      streamRef.current = null;
    };
  }, [runningCount, config.mainnet, craftPrefs.notify, config]);

  const value = useMemo<TrackCtx>(
    () => ({ tracks, runningCount, addTrack, removeTrack, clearFinished }),
    [tracks, runningCount, addTrack, removeTrack, clearFinished],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

export function useCraftTracks(): TrackCtx {
  const ctx = useContext(Ctx);
  return (
    ctx ?? {
      tracks: [],
      runningCount: 0,
      addTrack: () => {},
      removeTrack: () => {},
      clearFinished: () => {},
    }
  );
}

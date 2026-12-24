// metrics.network 的历史摘要没有时间轴，曲线只使用本次会话收到的实际帧。
export const PUSH_SECONDS = 5;
const MAX_POINTS = 180;
const GAP_MS = 15000;
const STALE_MS = 30000;

type Values = { mspt?: number; tps?: number; max?: number };
export type World = { id: number; d: string; p?: number; pm: boolean; tick?: Values & { mspt: number; tps: number } };
type Frame = Values & { t: number; receivedAt: number; players?: number; dims: World[]; gap: boolean };
export interface NetworkNode {
  nodeId: number;
  name: string;
  offline: boolean;
  frame?: Frame;
  samples: Frame[];
}

type Point = { t: number; v: number; max?: number };
function record(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}
function metric(value: unknown) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}
function count(value: unknown) {
  return Number.isSafeInteger(value) ? metric(value) : undefined;
}
function tpsOf(mspt: number) {
  return mspt <= 50 ? 20 : 1000 / mspt;
}

function worlds(input: unknown): World[] {
  const dims = new Map<number, World>();
  if (!Array.isArray(input)) return [];
  for (const raw of input) {
    if (!record(raw) || typeof raw.id !== 'number' || !Number.isSafeInteger(raw.id)) continue;
    const id = raw.id;
    const d = (typeof raw.name === 'string' && raw.name.trim()) || 'DIM' + id;
    const mspt = metric(raw.mspt);
    const tick = mspt == null ? undefined : { mspt, tps: metric(raw.tps) ?? tpsOf(mspt), max: metric(raw.max) };
    dims.set(id, { id, d, p: count(raw.players), pm: raw.pm === 1 || d.startsWith('PERSONAL_DIM_'), tick });
  }
  return [...dims.values()];
}

export function applyNetwork(previous: NetworkNode[], incoming: unknown[], now = Date.now()): NetworkNode[] {
  const cached = new Map(previous.map(node => [node.nodeId, node]));
  const next = new Map<number, NetworkNode>();
  for (const row of incoming) {
    if (!record(row)) continue;
    const nodeId = count(row.nodeId);
    if (nodeId == null) continue;
    const old = next.get(nodeId) ?? cached.get(nodeId);
    const name = (typeof row.name === 'string' && row.name.trim()) || '节点 ' + nodeId;
    const raw = record(row.frame) ? row.frame : undefined;
    const at = count(raw?.at);
    const node: NetworkNode = { nodeId, name, offline: true, frame: old?.frame, samples: old?.samples ?? [] };
    next.set(nodeId, node);
    if (row.offline || !raw || !at || at > 8640000000000 || (raw.nodeId != null && raw.nodeId !== nodeId)) continue;
    const t = at * 1000;
    if (old?.frame && t <= old.frame.t) {
      // 用本机首次收到该帧的时间判定停滞，避免手机与服务端时钟偏差。
      node.offline = old.offline || now - old.frame.receivedAt > STALE_MS;
      continue;
    }
    node.offline = false;
    node.frame = { t, receivedAt: now, gap: !!old?.offline, dims: worlds(raw.dims), mspt: metric(raw.mspt),
      max: metric(raw.max), tps: metric(raw.tps), players: count(raw.players) };
    node.samples = [...node.samples, node.frame].slice(-MAX_POINTS);
  }
  return [...next.values()];
}

export function chartSeries(node: NetworkNode | undefined, dim: number | null, unit: 'mspt' | 'tps',
  range: '5m' | '15m', now: number): (Point | null)[] {
  const cutoff = now - (range === '5m' ? 5 : 15) * 60000;
  const points: (Point | null)[] = [];
  let last = 0;
  let gap = false;
  let hasLine = false;
  for (const frame of node?.samples ?? []) {
    const { t } = frame;
    if (t < cutoff) continue;
    const values = dim == null ? frame : frame.dims.find(w => w.id === dim)?.tick;
    const v = values?.[unit];
    if (v == null) {
      gap = true;
      continue;
    }
    if (last) {
      if (frame.gap || gap || t - last > GAP_MS) points.push(null);
      else hasLine = true;
    }
    const max = values?.max;
    points.push(max == null ? { t, v } : { t, v, max: unit === 'mspt' ? max : tpsOf(max) });
    last = t;
    gap = false;
  }
  return hasLine ? points : [];
}

type Reply = { ok: boolean; b?: unknown; m?: string };
type Result = { nodes: unknown[] } | { error: string };

export interface MonitorState {
  nodes: NetworkNode[];
  selection?: number;
  error?: string;
  received?: boolean;
}

export function updateMonitor(state: MonitorState, result: Result, now = Date.now()): MonitorState {
  if ('error' in result) {
    return result.error === 'FORBIDDEN' ? { nodes: [], error: result.error } : { ...state, error: result.error };
  }
  const nodes = applyNetwork(state.nodes, result.nodes, now);
  const selection = nodes.some(n => n.nodeId === state.selection) ? state.selection : nodes[0]?.nodeId;
  return { nodes, selection, received: true };
}

export async function pollMetrics(request: () => Promise<Reply>, current: () => boolean,
  commit: (result: Result) => void) {
  let result: Result;
  try {
    const reply = await request();
    result = reply.ok && record(reply.b) && Array.isArray(reply.b.nodes)
      ? { nodes: reply.b.nodes }
      : { error: reply.m || '无法读取网络监控' };
  } catch (cause) {
    result = { error: cause instanceof Error ? cause.message : String(cause) };
  }
  if (current()) commit(result);
}

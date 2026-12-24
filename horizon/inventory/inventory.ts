export type Device = { deviceId: string; nodeId?: number; owner?: string };
type Stack = { item?: string; displayName?: string; meta?: number; count: number; craftable?: boolean };
export type Response = {
  ok: boolean;
  m?: string;
  b?: { devices?: Device[]; items?: Stack[]; pending?: boolean; queryId?: string; error?: string };
};

function row(stack: Stack, index: number) {
  const name = stack.item || '';
  const res = {
    name, meta: stack.meta, dname: stack.displayName || name || '未知物品',
    isFluid: name === 'ae2fc:fluid_drop', isEssentia: name === 'thaumicenergistics:essentia',
    craftable: stack.craftable,
  };
  return {
    name, meta: stack.meta ?? 0, res, mod: name.split(':')[0],
    key: `${name}|${stack.meta}|${index}`, count: stack.count, craftable: stack.craftable === true,
  };
}

export type Row = ReturnType<typeof row>;
export type Snapshot = {
  devices: Device[];
  deviceId?: string;
  rows: Row[];
  loading: boolean;
  error?: string;
};

export function selectionKey(account: string, uuid: string) {
  return 'horizon.inventory.' + JSON.stringify([account, uuid]);
}

function failure(code?: string) {
  switch (code) {
    case 'FORBIDDEN': return '没有访问此设备的权限';
    case 'NODE_OFFLINE': return '设备所在节点离线';
    case 'BAD_PARAMS:queryId': return '查询已过期，请刷新重试';
    default: return '查询失败，请刷新重试';
  }
}

function schedule(fn: () => void, ms: number) {
  const timer = setTimeout(fn, ms);
  return () => clearTimeout(timer);
}

export function inventorySession(
  uuid: string,
  request: (op: 'me.list' | 'me.query', payload: object) => Promise<Response>,
  publish: (state: Snapshot) => void,
  later = schedule,
) {
  // 每次聚焦单独持有连接与身份，同一会话内再以序号隔离设备选择与刷新。
  let serial = 0;
  let devices: Device[] = [];
  let cancelPoll: (() => void) | undefined;
  let cancelDeadline: (() => void) | undefined;

  function stop() {
    serial++;
    cancelPoll?.();
    cancelDeadline?.();
  }

  function select(deviceId: string) {
    if (!devices.some((d) => d.deviceId === deviceId)) return;
    stop();
    const current = serial;
    publish({ devices, deviceId, rows: [], loading: true });
    function finish(rows: Row[], error?: string) {
      if (current !== serial) return;
      stop();
      publish({ devices, deviceId, rows, error, loading: false });
    }
    async function query(queryId?: string) {
      if (current !== serial) return;
      try {
        const { ok, b, m } = await request('me.query', queryId ? { queryId } : { uuid, deviceId });
        if (current !== serial) return;
        if (!ok) {
          if (m === 'FORBIDDEN') devices = devices.filter((d) => d.deviceId !== deviceId);
          return finish([], failure(m));
        }
        if (b?.error) return finish([], '设备暂不可用，请检查 ME 网络');
        if (b?.pending) {
          const next = b.queryId || queryId;
          if (!next) return finish([], failure());
          cancelPoll = later(() => void query(next), 1000);
          return;
        }
        if (!Array.isArray(b?.items)) return finish([], failure());
        finish(b.items.map(row));
      } catch {
        finish([], failure());
      }
    }
    cancelDeadline = later(() => finish([], failure('BAD_PARAMS:queryId')), 30000);
    void query();
  }

  async function load(saved: Promise<string | null>) {
    stop();
    const current = serial;
    devices = [];
    publish({ devices, rows: [], loading: true });
    try {
      const [{ ok, b, m }, preferred] = await Promise.all([request('me.list', { uuid }), saved.catch(() => null)]);
      if (current !== serial) return;
      if (!ok || !Array.isArray(b?.devices)) {
        publish({ devices, rows: [], loading: false, error: failure(m) });
        return;
      }
      devices = b.devices.filter((d) => d.deviceId);
      const id = devices.length === 1 ? devices[0].deviceId : devices.find((d) => d.deviceId === preferred)?.deviceId;
      if (id) select(id);
      else publish({ devices, rows: [], loading: false });
    } catch {
      if (current !== serial) return;
      publish({ devices, rows: [], loading: false, error: failure() });
    }
  }
  return { load, select, stop };
}

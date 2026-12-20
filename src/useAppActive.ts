// App 前后台状态：切后台、锁屏或进入非活动状态时返回 false，用于暂停非必要的数据订阅。
import { useEffect, useState } from 'react';
import { AppState } from 'react-native';

/** active 之外的 inactive/background 都视为不可见；启动瞬间 currentState 可能为 null，按可见处理避免漏订阅。 */
function isVisibleState(state: string | null | undefined): boolean {
  return state !== 'background' && state !== 'inactive';
}

export function useAppActive(): boolean {
  const [active, setActive] = useState(() => isVisibleState(AppState.currentState));
  useEffect(() => {
    setActive(isVisibleState(AppState.currentState));
    const sub = AppState.addEventListener('change', (state) => setActive(isVisibleState(state)));
    return () => sub.remove();
  }, []);
  return active;
}

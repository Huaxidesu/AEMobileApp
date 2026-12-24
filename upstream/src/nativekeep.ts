// 原生保活与通知桥。缺少原生模块（开发环境 / 网页）时全部降级为空操作，
// 界面照常能用，只是拿不到后台提醒。
import { NativeModules, PermissionsAndroid, Platform } from 'react-native';

interface KeepAliveNative {
  start(title: string, body: string): Promise<boolean>;
  stop(): Promise<boolean>;
  notify(title: string, body: string): Promise<boolean>;
}

const bridge = (NativeModules as any).AeKeepAlive as KeepAliveNative | undefined;

/** 这个安装包有没有带原生桥（debug 包与正式包都带，网页版没有） */
export function keepAliveSupported(): boolean {
  return bridge != null;
}

export async function startKeepAlive(title: string, body: string): Promise<void> {
  if (!bridge) return;
  try {
    await bridge.start(title, body);
  } catch {
    // 系统拒绝（例如后台启动限制）时静默失败：保活只是尽力而为
  }
}

export async function stopKeepAlive(): Promise<void> {
  if (!bridge) return;
  try {
    await bridge.stop();
  } catch {
    // 同上
  }
}

/** 发一条本地提醒；返回是否真的发出去了（没有通知权限时为 false） */
export async function postAlert(title: string, body: string): Promise<boolean> {
  if (!bridge) return false;
  try {
    return await bridge.notify(title, body);
  } catch {
    return false;
  }
}

/** Android 13 起通知要用户授权；已授权或系统更老时直接返回 true */
export async function ensureNotifyPermission(): Promise<boolean> {
  if (Platform.OS !== 'android') return false;
  if (Number(Platform.Version) < 33) return true;
  try {
    const result = await PermissionsAndroid.request('android.permission.POST_NOTIFICATIONS' as any);
    return result === PermissionsAndroid.RESULTS.GRANTED;
  } catch {
    return false;
  }
}

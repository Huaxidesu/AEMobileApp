// 应用元信息：版本号取自原生 PackageManager（打包时写进 APK 的 versionName）；
// 仓库地址集中在此，换仓库只改这一处
//
// 不要用 expo-constants 的 expoConfig.version：那个值来自构建期缓存的 assets/app.config，
// 改了 app.config.js 它不会跟着变。2026-12-11 实测 APK 是 3.6.4、界面却显示 3.6.0，
// 根因就是这份缓存停在 11 月 3 日生成的内容上。
import { NativeModules } from 'react-native';
import Constants from 'expo-constants';

const nativeVersion: string | undefined = NativeModules?.AeAppInfo?.versionName;

/** 兜底顺序：原生 PackageManager → expoConfig（开发态）→ 占位 */
export const APP_VERSION =
  (nativeVersion && String(nativeVersion).trim()) ||
  Constants.expoConfig?.version ||
  '0.0.0';

/** 手机端仓库 */
export const REPO_APP = 'https://github.com/Huaxidesu/AEMobileApp';

/** 服务端 mod 仓库 */
export const REPO_MOD = 'https://github.com/Huaxidesu/AEMobile';

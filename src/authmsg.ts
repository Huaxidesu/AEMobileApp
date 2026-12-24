// 鉴权失败码 → 人话。
//
// 单独成模块是为了能直接单测：这里只做字符串映射，不 import 任何原生模块，
// 也不依赖服务端状态。设置页（测试连接、获取网络列表）与物品页共用同一套措辞，
// 避免同一种失败在两处说法不一致。
//
// AUTH_FAILED 的措辞要同时覆盖两种成因：密码抄错，以及服务端还没登记这枚码
// （重启后玩家尚未上线、监控器所在区块未加载，见 HorizonApp 的 MonitorRegistry）。
export function authFailText(code?: string): string {
  if (code === 'CLOCK') return '本机时钟与服务端相差过大，请校准时间后重试';
  if (code === 'BANNED') return '失败次数过多，已被临时封禁，请一分钟后再试';
  if (code === 'GUEST_DISABLED') return '这台服务器没开放游客聊天，请向服主要绑定码';
  if (code === 'GUEST_FULL') return '游客名额已满，稍后再试，或向服主要绑定码';
  return '访问密码未通过验证：请核对绑定码，或在游戏里执行 /aemobile token reset 获取新码';
}

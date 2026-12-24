> **停止开发声明**
> 本分支是已停止开发的旧 Horizon 实现，仅作历史存档与最低限度参考。
> 代码质量低下，仅供最低限度参考；请勿继续修复、扩展、合并进主分支或用于部署。
> 当前开发与维护请查看本仓库主分支。

# HorizonMobile

Horizon 生态的 Android App（深空矩阵新视野）。底座迁移自 AEMobileApp（原仓库保留于个人账号）。

## 当前状态（契约 1.6.0 协议栈 + App 面）

- `src/net/`：帧编解码（len 含 type+flags，残留切 4+len）、HORIZON HMAC（noble）、
  HorizonConn 多路复用（单数据泵 + 单飞重连）、预鉴权层、可选 TLS 与 `flags 0x02` 逐帧绑定、
  证书指纹固定；RnTransport（react-native-tcp-socket）与 NodeTransport（测试）双传输。
- `src/ui/`：Expo 51 / RN 0.74.3，NativeStack 六路由 + AppContext。
  登录屏含注册/登录/恢复码重设密码；队伍屏覆盖契约 team 域 15 个 op（含 `team.invite`）；
  聊天屏含公开/私聊/好友/屏蔽；监控屏含 `metrics.network`、`rank.sync`（带 `uuid`）与
  `admin.opSet`；ME 屏含 `me.list/share/unshare` 与 `me.query` 轮询；BQ 屏覆盖同步前二次确认并
  显示来源/目标服；会话屏、绑定屏、设置屏（含 `account.uuids` 与证书信任重置）、关于屏齐备。
- `mock/`：契约 mock 后端；`test/e2e.ts` 25 步覆盖握手、订阅流、重连、
  聊天/队伍/ME/榜单域、TLS 绑定与降级剥离、指纹固定；`test/cross-lang.ts` 为对真后端的跨语言探针。
- `src/builddefaults.ts` / `src/authmsg.ts`：构建期预置线路的解析与登录屏预填（纯函数，可在 Node 单测）；
  失败文案按失败面分域翻译（账号与参数、连接与信任、网络与时序），凭据类提示不再表述成连接问题。
- `src-app-legacy/`：旧底座参照（含归档入口 AppEntry.legacy.tsx）。

## 测试与验收

```
npm install          # expo 51 基线
npm run typecheck    # tsc --noEmit（含 .tsx 与 App.tsx）
npm test             # tsc(tsconfig.test) + 协议单测 14 + 预置线路 11 + 失败文案 6 + e2e 25 步
node dist-test/test/cross-lang.js <App 平面端口>   # 真后端运行时执行跨语言探针
```

`dist-test/` 为测试编译产物，不进仓库；`npm test` 自动重建。

## 环境与账号

- 一个 Horizon 网络对应一个后端；登录屏填写后端地址与端口，并预填上次成功连接的地址；
  本地没有连接记录时改用构建期预置线路的第一条（见「构建期注入」）。
- 无绑定身份时，在游戏内执行 `/dsmnhmobile bind` 取得绑定码后于绑定屏输入。
- App 平面默认 TLS，证书指纹按首次连接信任（TOFU）固定：首次连接记录服务端指纹，之后不一致
  即断开且不自动重连；换证书或换后端时在设置页「重置已信任证书」。详见协议契约 §9.1。
- `rankings.apply` 的落地目标为待复核项（SU 排行榜只读），当前写入 vanilla scoreboard 侧栏。

## 构建期注入（预置线路）

定制包可在打包时把后端线路编入 App，新装用户首次打开即预填后端地址与端口。

| 变量 | 含义 |
|---|---|
| `EXPO_PUBLIC_DEFAULT_SERVER_HOSTS` | 主机列表，逗号分隔，决定线路条数 |
| `EXPO_PUBLIC_DEFAULT_SERVER_PORTS` | 端口列表，按位置对应；缺项回退 44444 |
| `EXPO_PUBLIC_DEFAULT_SERVER_NAMES` | 名称列表，按位置对应；缺项回退主机名 |
| `EXPO_PUBLIC_DEFAULT_SERVER_TAGS` | 说明列表，按位置对应；缺项时 IPv6 字面量自动标注「IPv6 线」 |

```bash
EXPO_PUBLIC_DEFAULT_SERVER_HOSTS="mc61.example.net,mc62.example.net" \
EXPO_PUBLIC_DEFAULT_SERVER_NAMES="一服,二服" \
EXPO_PUBLIC_DEFAULT_SERVER_PORTS="44444,44444" \
EXPO_PUBLIC_DEFAULT_SERVER_TAGS=",游戏端口 55555" \
npx expo run:android
```

`EXPO_PUBLIC_` 前缀的变量在打包时编入包体，运行时不读取环境变量。主机为空的位置直接丢弃，
各数组按位置与主机一一对应。登录屏只在本地没有上次连接记录时按第一条预填（TLS 默认启用），
有上次记录时行为不变；预填来源显示在地址栏下方。解析规则见 `src/builddefaults.ts`。

## 构建与发版

- Expo Go / dev-client 可直接运行（`app.config.js`：包名 `com.dsmnh.mobile.app`，版本 0.1.0）。
- 原生构建、签名与渠道发布由维护者执行；EAS projectId 沿自底座，发布前需人工确认。

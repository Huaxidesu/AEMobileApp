package dev.youtiao.aemonitor

import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule

/**
 * 版本号桥：直接读 Android 的 PackageManager，取打包时写进 APK 的真实版本。
 *
 * 不能用 expo-constants 的 expoConfig.version —— 那个值来自构建期缓存的
 * assets/app.config，仓库里的 app.config.js 改了它也不会跟着变，实测长期停在旧值
 * （2026-12-11 排查：APK 实际 3.6.4，界面显示 3.6.0，缓存文件还是 11 月 3 日生成的）。
 * PackageManager 读的是 AndroidManifest 里的 versionName，与「设置 → 应用信息」
 * 里显示的完全一致，不存在缓存问题。
 */
class AppInfoModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

    override fun getName(): String = "AeAppInfo"

    override fun getConstants(): MutableMap<String, Any> {
        val out = HashMap<String, Any>()
        try {
            val pm = ctx.packageManager
            val info = pm.getPackageInfo(ctx.packageName, 0)
            out["versionName"] = info.versionName ?: ""
            @Suppress("DEPRECATION")
            out["versionCode"] = info.versionCode
        } catch (t: Throwable) {
            out["versionName"] = ""
            out["versionCode"] = 0
        }
        return out
    }
}

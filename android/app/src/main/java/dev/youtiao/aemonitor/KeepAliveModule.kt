package dev.youtiao.aemonitor

import android.content.Intent
import android.os.Build
import androidx.core.app.NotificationManagerCompat
import com.facebook.react.bridge.Promise
import com.facebook.react.bridge.ReactApplicationContext
import com.facebook.react.bridge.ReactContextBaseJavaModule
import com.facebook.react.bridge.ReactMethod

/**
 * 前后台与通知桥：启动/停止连接保活服务，以及发一条本地提醒。
 * 业务判断都在 JS 侧，这里只做 Android 侧的动作。
 */
class KeepAliveModule(private val ctx: ReactApplicationContext) : ReactContextBaseJavaModule(ctx) {

    override fun getName(): String = "AeKeepAlive"

    private var alertSeq = 5200

    @ReactMethod
    fun start(title: String, body: String, promise: Promise) {
        try {
            ensureChannels(ctx)
            val intent = Intent(ctx, KeepAliveService::class.java).apply {
                putExtra("title", title)
                putExtra("body", body)
            }
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                ctx.startForegroundService(intent)
            } else {
                ctx.startService(intent)
            }
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("keepalive_start_failed", t)
        }
    }

    @ReactMethod
    fun stop(promise: Promise) {
        try {
            ctx.stopService(Intent(ctx, KeepAliveService::class.java))
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("keepalive_stop_failed", t)
        }
    }

    /** 发一条一次性提醒（合成完成 / 失败）。没有通知权限时静默失败，由 JS 侧决定是否提示玩家 */
    @ReactMethod
    fun notify(title: String, body: String, promise: Promise) {
        try {
            ensureChannels(ctx)
            if (!NotificationManagerCompat.from(ctx).areNotificationsEnabled()) {
                promise.resolve(false)
                return
            }
            val manager = NotificationManagerCompat.from(ctx)
            manager.notify(alertSeq++, buildAlert(ctx, KeepAliveService.CHANNEL_ALERT, title, body, ongoing = false))
            promise.resolve(true)
        } catch (t: Throwable) {
            promise.reject("notify_failed", t)
        }
    }
}

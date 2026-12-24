package dev.dsmnh.horizon.app

import android.app.Notification
import android.app.NotificationChannel
import android.app.NotificationManager
import android.app.PendingIntent
import android.app.Service
import android.content.Intent
import android.content.pm.ServiceInfo
import android.os.Build
import android.os.IBinder
import androidx.core.app.NotificationCompat

/**
 * AE 连接保活：只有一个职责——让 App 进程不被系统回收，从而让 JS 侧的 TCP 长连接活着，
 * 合成完成时才能收到提醒。通知本身不承载业务，也不读服务器。
 */
class KeepAliveService : Service() {

    companion object {
        /** 常驻通知（低优先级，不发声） */
        const val CHANNEL_KEEPALIVE = "aemobile-keepalive"
        /** 合成完成等一次性提醒（默认优先级） */
        const val CHANNEL_ALERT = "aemobile-alert"
        const val NOTIFICATION_ID = 4211
    }

    override fun onBind(intent: Intent?): IBinder? = null

    override fun onCreate() {
        super.onCreate()
        ensureChannels(this)
    }

    override fun onStartCommand(intent: Intent?, flags: Int, startId: Int): Int {
        val title = intent?.getStringExtra("title") ?: "HorizonApp"
        val body = intent?.getStringExtra("body") ?: "正在跟踪合成任务"
        val notification = buildAlert(this, CHANNEL_KEEPALIVE, title, body, ongoing = true)
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(NOTIFICATION_ID, notification, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC)
        } else {
            startForeground(NOTIFICATION_ID, notification)
        }
        // START_STICKY：被系统杀掉后仍会重建，重建时按空 Intent 走默认文案
        return START_STICKY
    }

    override fun onDestroy() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.N) {
            stopForeground(STOP_FOREGROUND_REMOVE)
        } else {
            @Suppress("DEPRECATION")
            stopForeground(true)
        }
        super.onDestroy()
    }
}

/** 建好两个通知渠道；重复创建是幂等的 */
fun ensureChannels(context: android.content.Context) {
    if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return
    val manager = context.getSystemService(NotificationManager::class.java) ?: return
    val keepAlive = NotificationChannel(
        KeepAliveService.CHANNEL_KEEPALIVE,
        "连接保活",
        NotificationManager.IMPORTANCE_LOW,
    ).apply {
        description = "跟踪合成任务时保持连接"
        setShowBadge(false)
    }
    val alert = NotificationChannel(
        KeepAliveService.CHANNEL_ALERT,
        "合成提醒",
        NotificationManager.IMPORTANCE_DEFAULT,
    ).apply {
        description = "合成完成或失败时提醒"
    }
    manager.createNotificationChannel(keepAlive)
    manager.createNotificationChannel(alert)
}

/** 组装一条通知；点击回到 App */
fun buildAlert(
    context: android.content.Context,
    channel: String,
    title: String,
    body: String,
    ongoing: Boolean,
): Notification {
    val launch = context.packageManager.getLaunchIntentForPackage(context.packageName)
    val pending = if (launch != null) {
        PendingIntent.getActivity(
            context,
            0,
            launch,
            PendingIntent.FLAG_UPDATE_CURRENT or PendingIntent.FLAG_IMMUTABLE,
        )
    } else {
        null
    }
    return NotificationCompat.Builder(context, channel)
        .setContentTitle(title)
        .setContentText(body)
        .setSmallIcon(android.R.drawable.stat_sys_download_done)
        .setPriority(NotificationCompat.PRIORITY_LOW)
        .setOngoing(ongoing)
        .setAutoCancel(!ongoing)
        .apply { if (pending != null) setContentIntent(pending) }
        .build()
}

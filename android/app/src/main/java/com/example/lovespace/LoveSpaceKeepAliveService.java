package com.example.lovespace;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.ServiceInfo;
import android.media.AudioAttributes;
import android.media.RingtoneManager;
import android.net.Uri;
import android.os.Build;
import android.os.IBinder;

import androidx.core.app.NotificationCompat;

import org.json.JSONArray;
import org.json.JSONObject;

import java.io.BufferedReader;
import java.io.InputStreamReader;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.concurrent.Executors;
import java.util.concurrent.ScheduledExecutorService;
import java.util.concurrent.TimeUnit;

/**
 * LoveSpace 原生后台常驻消息守护服务（像 QQ 一样，锁屏/退后台/关界面也能秒弹悬浮横幅通知）
 */
public class LoveSpaceKeepAliveService extends Service {
    public static final String PREFS_NAME = "lovespace_native_push";
    public static final String KEY_SERVER = "server_url";
    public static final String KEY_TOKEN = "auth_token";
    public static final String KEY_SECRET = "client_secret";
    public static final String KEY_FOREGROUND = "app_foreground";

    private static final String CHANNEL_KEEPALIVE = "lovespace_keepalive_silent_v5";
    private static final String CHANNEL_POPUP = "lovespace_popup_heads_up_v5";
    private static final int KEEPALIVE_NOTIF_ID = 90001;

    private ScheduledExecutorService scheduler;

    @Override
    public void onCreate() {
        super.onCreate();
        ensureChannels();
        Notification ongoing = new NotificationCompat.Builder(this, CHANNEL_KEEPALIVE)
                .setSmallIcon(R.mipmap.ic_launcher)
                .setContentTitle("LoveSpace · 树洞守护中")
                .setContentText("正在静默守护你们的消息与纪念日提醒")
                .setPriority(NotificationCompat.PRIORITY_MIN)
                .setOngoing(true)
                .setSilent(true)
                .setContentIntent(buildOpenAppIntent())
                .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(KEEPALIVE_NOTIF_ID, ongoing, ServiceInfo.FOREGROUND_SERVICE_TYPE_DATA_SYNC);
        } else {
            startForeground(KEEPALIVE_NOTIF_ID, ongoing);
        }

        scheduler = Executors.newSingleThreadScheduledExecutor();
        scheduler.scheduleWithFixedDelay(this::pollOnce, 4, 12, TimeUnit.SECONDS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        if (scheduler != null) {
            scheduler.shutdownNow();
            scheduler = null;
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private PendingIntent buildOpenAppIntent() {
        Intent launch = new Intent(this, MainActivity.class);
        launch.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        return PendingIntent.getActivity(this, 0, launch, flags);
    }

    private void ensureChannels() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
        if (nm == null) return;

        NotificationChannel silent = new NotificationChannel(
                CHANNEL_KEEPALIVE,
                "LoveSpace · 后台常驻连接",
                NotificationManager.IMPORTANCE_MIN
        );
        silent.setDescription("保持后台连接以便未打开软件时也能实时收到对方消息");
        silent.setShowBadge(false);
        silent.setSound(null, null);
        nm.createNotificationChannel(silent);

        NotificationChannel popup = new NotificationChannel(
                CHANNEL_POPUP,
                "LoveSpace · 实时消息弹窗提醒",
                NotificationManager.IMPORTANCE_HIGH
        );
        popup.setDescription("对方发来树洞消息、想你了、宠爱券和纪念日时顶部悬浮弹窗");
        popup.enableVibration(true);
        popup.setVibrationPattern(new long[]{0, 180, 100, 180});
        popup.setLockscreenVisibility(Notification.VISIBILITY_PUBLIC);
        Uri soundUri = RingtoneManager.getDefaultUri(RingtoneManager.TYPE_NOTIFICATION);
        AudioAttributes audioAttr = new AudioAttributes.Builder()
                .setUsage(AudioAttributes.USAGE_NOTIFICATION)
                .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                .build();
        popup.setSound(soundUri, audioAttr);
        nm.createNotificationChannel(popup);
    }

    private void pollOnce() {
        try {
            SharedPreferences prefs = getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            // 前台打开 APP 时由 WebSocket 实时接管，避免重复弹窗
            if (prefs.getBoolean(KEY_FOREGROUND, false)) return;

            String serverUrl = prefs.getString(KEY_SERVER, "");
            String token = prefs.getString(KEY_TOKEN, "");
            String secret = prefs.getString(KEY_SECRET, "");
            if (serverUrl == null || serverUrl.isEmpty() || token == null || token.isEmpty()) return;

            URL url = new URL(serverUrl.replaceAll("/+$", "") + "/api/notifications/pull");
            HttpURLConnection conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(8000);
            conn.setReadTimeout(8000);
            conn.setRequestProperty("Authorization", "Bearer " + token);
            conn.setRequestProperty("X-LoveSpace-Client", secret != null ? secret : "");

            int code = conn.getResponseCode();
            if (code != 200) {
                conn.disconnect();
                return;
            }
            BufferedReader br = new BufferedReader(new InputStreamReader(conn.getInputStream(), StandardCharsets.UTF_8));
            StringBuilder sb = new StringBuilder();
            String line;
            while ((line = br.readLine()) != null) sb.append(line);
            br.close();
            conn.disconnect();

            JSONObject json = new JSONObject(sb.toString());
            JSONArray list = json.optJSONArray("notifications");
            if (list == null || list.length() == 0) return;

            NotificationManager nm = (NotificationManager) getSystemService(Context.NOTIFICATION_SERVICE);
            if (nm == null) return;

            for (int i = 0; i < list.length(); i++) {
                JSONObject item = list.optJSONObject(i);
                if (item == null) continue;
                int id = item.optInt("id", (int) (System.currentTimeMillis() % 100000));
                String title = item.optString("title", "LoveSpace");
                String body = item.optString("body", "收到一条新的心动消息");

                Notification notif = new NotificationCompat.Builder(this, CHANNEL_POPUP)
                        .setSmallIcon(R.mipmap.ic_launcher)
                        .setContentTitle(title)
                        .setContentText(body)
                        .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                        .setCategory(NotificationCompat.CATEGORY_MESSAGE)
                        .setPriority(NotificationCompat.PRIORITY_MAX)
                        .setDefaults(NotificationCompat.DEFAULT_ALL)
                        .setVisibility(NotificationCompat.VISIBILITY_PUBLIC)
                        .setAutoCancel(true)
                        .setContentIntent(buildOpenAppIntent())
                        .build();

                nm.notify(20000 + (Math.abs(id) % 40000), notif);
            }
        } catch (Exception ignored) {
        }
    }
}

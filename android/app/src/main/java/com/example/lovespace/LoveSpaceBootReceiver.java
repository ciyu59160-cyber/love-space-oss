package com.example.lovespace;

import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.os.Build;

/**
 * 手机重启后自动恢复 LoveSpace 后台常驻消息弹窗守护
 */
public class LoveSpaceBootReceiver extends BroadcastReceiver {
    @Override
    public void onReceive(Context context, Intent intent) {
        if (intent == null) return;
        String action = intent.getAction();
        if (Intent.ACTION_BOOT_COMPLETED.equals(action) || Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            SharedPreferences prefs = context.getSharedPreferences(LoveSpaceKeepAliveService.PREFS_NAME, Context.MODE_PRIVATE);
            String token = prefs.getString(LoveSpaceKeepAliveService.KEY_TOKEN, "");
            if (token != null && !token.isEmpty()) {
                Intent svc = new Intent(context, LoveSpaceKeepAliveService.class);
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    context.startForegroundService(svc);
                } else {
                    context.startService(svc);
                }
            }
        }
    }
}

package com.example.lovespace;

import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.PowerManager;
import android.provider.Settings;
import android.webkit.JavascriptInterface;
import android.webkit.WebView;

import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        if (getBridge() != null && getBridge().getWebView() != null) {
            WebView wv = getBridge().getWebView();
            wv.addJavascriptInterface(new LoveSpaceNativeBridge(), "LoveSpaceNative");
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        setForegroundFlag(true);
    }

    @Override
    public void onPause() {
        super.onPause();
        setForegroundFlag(false);
    }

    private void setForegroundFlag(boolean fg) {
        SharedPreferences prefs = getSharedPreferences(LoveSpaceKeepAliveService.PREFS_NAME, Context.MODE_PRIVATE);
        prefs.edit().putBoolean(LoveSpaceKeepAliveService.KEY_FOREGROUND, fg).apply();
    }

    private class LoveSpaceNativeBridge {
        @JavascriptInterface
        public void configurePush(String serverUrl, String token, String secret) {
            SharedPreferences prefs = getSharedPreferences(LoveSpaceKeepAliveService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit()
                    .putString(LoveSpaceKeepAliveService.KEY_SERVER, serverUrl != null ? serverUrl : "")
                    .putString(LoveSpaceKeepAliveService.KEY_TOKEN, token != null ? token : "")
                    .putString(LoveSpaceKeepAliveService.KEY_SECRET, secret != null ? secret : "")
                    .apply();
            Intent svc = new Intent(MainActivity.this, LoveSpaceKeepAliveService.class);
            try {
                if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                    startForegroundService(svc);
                } else {
                    startService(svc);
                }
            } catch (Exception ignored) {
            }
        }

        @JavascriptInterface
        public void setForeground(boolean isForeground) {
            setForegroundFlag(isForeground);
        }

        @JavascriptInterface
        public void stopPush() {
            SharedPreferences prefs = getSharedPreferences(LoveSpaceKeepAliveService.PREFS_NAME, Context.MODE_PRIVATE);
            prefs.edit().remove(LoveSpaceKeepAliveService.KEY_TOKEN).apply();
            stopService(new Intent(MainActivity.this, LoveSpaceKeepAliveService.class));
        }

        @JavascriptInterface
        public boolean isIgnoringBatteryOptimizations() {
            if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return true;
            PowerManager pm = (PowerManager) getSystemService(Context.POWER_SERVICE);
            return pm != null && pm.isIgnoringBatteryOptimizations(getPackageName());
        }

        @JavascriptInterface
        public void requestIgnoreBatteryOptimizations() {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                try {
                    Intent i = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
                    i.setData(Uri.parse("package:" + getPackageName()));
                    startActivity(i);
                } catch (Exception e) {
                    try {
                        startActivity(new Intent(Settings.ACTION_IGNORE_BATTERY_OPTIMIZATION_SETTINGS));
                    } catch (Exception ignored) {}
                }
            }
        }
    }
}

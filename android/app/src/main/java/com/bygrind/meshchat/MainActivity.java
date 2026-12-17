package com.bygrind.meshchat;

import android.Manifest;
import android.annotation.SuppressLint;
import android.app.NotificationManager;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.os.PowerManager;
import android.provider.Settings;
import android.view.KeyEvent;
import android.view.WindowManager;

import androidx.annotation.NonNull;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import com.getcapacitor.BridgeActivity;

import java.util.ArrayList;
import java.util.List;

public class MainActivity extends BridgeActivity {
    private static final int PERMISSIONS_REQUEST_CODE = 4401;
    private static final String PREFS_NAME = "mesh_chat_native_prefs";
    private static final String KEY_ASKED_BATTERY_OPT = "asked_battery_opt";
    private static final String KEY_ASKED_FULLSCREEN_ALERT = "asked_fullscreen_alert";
    private static final long HARDWARE_PTT_HOLD_MS = 220L;
    private static volatile boolean inForeground = false;

    public static boolean isInForeground() {
        return inForeground;
    }

    private final Handler pttHandler = new Handler(Looper.getMainLooper());
    private int activeVolumeKey = 0;
    private boolean hardwarePttPressed = false;
    private final Runnable startHoldPttRunnable = () -> {
        if (activeVolumeKey != 0 && !hardwarePttPressed && MeshForegroundService.isRadioOnline()) {
            hardwarePttPressed = true;
            MeshBridgePlugin.emitHardwarePtt(true);
        }
    };

    @Override
    public void onCreate(Bundle savedInstanceState) {
        // Permanent Anti-Capture Shield: block screenshots & screen recordings natively
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        registerPlugin(MeshBridgePlugin.class);
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        if (getBridge() != null && getBridge().getWebView() != null) {
            getBridge().getWebView().getSettings().setMediaPlaybackRequiresUserGesture(false);
        }
        requestMeshPermissions();
    }

    @Override
    public void onResume() {
        super.onResume();
        inForeground = true;
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        try {
            AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
            if (am != null && am.getMode() != AudioManager.MODE_NORMAL) {
                am.setMode(AudioManager.MODE_NORMAL);
            }
        } catch (Exception ignored) {
            // Ignore mode reset error
        }
        if (MeshForegroundService.hasRequiredPermissions(this)) {
            startMeshServiceSafe(false);
        } else {
            MeshForegroundService.emitCurrentStatusSnapshot(this);
        }
        MeshBridgePlugin.refreshNavIfTracking();
    }

    @Override
    public void onPause() {
        inForeground = false;
        pttHandler.removeCallbacks(startHoldPttRunnable);
        activeVolumeKey = 0;
        if (hardwarePttPressed) {
            hardwarePttPressed = false;
            MeshBridgePlugin.emitHardwarePtt(false);
        }
        super.onPause();
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        int keyCode = event.getKeyCode();
        if (keyCode == KeyEvent.KEYCODE_VOLUME_UP || keyCode == KeyEvent.KEYCODE_VOLUME_DOWN) {
            boolean micGranted = ContextCompat.checkSelfPermission(this, Manifest.permission.RECORD_AUDIO)
                == PackageManager.PERMISSION_GRANTED;
            if (micGranted && MeshForegroundService.isRadioOnline()) {
                if (event.getAction() == KeyEvent.ACTION_DOWN) {
                    if (event.getRepeatCount() == 0 && activeVolumeKey == 0) {
                        activeVolumeKey = keyCode;
                        pttHandler.removeCallbacks(startHoldPttRunnable);
                        pttHandler.postDelayed(startHoldPttRunnable, HARDWARE_PTT_HOLD_MS);
                    }
                    return true;
                }
                if (event.getAction() == KeyEvent.ACTION_UP) {
                    pttHandler.removeCallbacks(startHoldPttRunnable);
                    boolean wasPtt = hardwarePttPressed;
                    activeVolumeKey = 0;
                    if (wasPtt) {
                        hardwarePttPressed = false;
                        MeshBridgePlugin.emitHardwarePtt(false);
                    } else {
                        AudioManager am = (AudioManager) getSystemService(AUDIO_SERVICE);
                        if (am != null) {
                            am.adjustStreamVolume(
                                AudioManager.STREAM_MUSIC,
                                keyCode == KeyEvent.KEYCODE_VOLUME_UP
                                    ? AudioManager.ADJUST_RAISE
                                    : AudioManager.ADJUST_LOWER,
                                AudioManager.FLAG_SHOW_UI
                            );
                        }
                    }
                    return true;
                }
            }
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    public void onRequestPermissionsResult(
        int requestCode,
        @NonNull String[] permissions,
        @NonNull int[] grantResults
    ) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == PERMISSIONS_REQUEST_CODE) {
            if (MeshForegroundService.hasRequiredPermissions(this)) {
                startMeshServiceSafe(true);
            } else {
                MeshForegroundService.emitCurrentStatusSnapshot(this);
            }
            requestBatteryOptimizationExemptionIfNeeded();
            requestFullScreenAmberIntentIfNeeded();
            MeshBridgePlugin.refreshNavIfTracking();
        }
    }

    public void ensurePermissionsAndMesh() {
        if (MeshForegroundService.hasRequiredPermissions(this)) {
            startMeshServiceSafe(true);
            MeshForegroundService.forceMeshReconnect();
        } else {
            requestMeshPermissions();
        }
    }

    private void startMeshServiceSafe(boolean forceRestart) {
        if (!MeshForegroundService.hasRequiredPermissions(this)) {
            MeshForegroundService.emitCurrentStatusSnapshot(this);
            return;
        }
        try {
            Intent serviceIntent = new Intent(this, MeshForegroundService.class);
            ContextCompat.startForegroundService(this, serviceIntent);
            if (forceRestart) {
                MeshForegroundService.forceMeshReconnect();
            } else {
                MeshForegroundService.restartDiscoveryIfNeeded();
            }
        } catch (Exception ignored) {
            MeshForegroundService.emitCurrentStatusSnapshot(this);
        }
    }

    private void requestMeshPermissions() {
        List<String> needed = new ArrayList<>();
        addIfMissing(needed, Manifest.permission.RECORD_AUDIO);
        addIfMissing(needed, Manifest.permission.CAMERA);
        addIfMissing(needed, Manifest.permission.ACCESS_COARSE_LOCATION);
        addIfMissing(needed, Manifest.permission.ACCESS_FINE_LOCATION);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            addIfMissing(needed, Manifest.permission.BLUETOOTH_SCAN);
            addIfMissing(needed, Manifest.permission.BLUETOOTH_ADVERTISE);
            addIfMissing(needed, Manifest.permission.BLUETOOTH_CONNECT);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            addIfMissing(needed, Manifest.permission.POST_NOTIFICATIONS);
            addIfMissing(needed, Manifest.permission.NEARBY_WIFI_DEVICES);
        }

        if (!needed.isEmpty()) {
            ActivityCompat.requestPermissions(
                this,
                needed.toArray(new String[0]),
                PERMISSIONS_REQUEST_CODE
            );
        } else {
            startMeshServiceSafe(false);
            requestBatteryOptimizationExemptionIfNeeded();
            requestFullScreenAmberIntentIfNeeded();
        }
    }

    @SuppressLint("BatteryLife")
    private void requestBatteryOptimizationExemptionIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm == null || pm.isIgnoringBatteryOptimizations(getPackageName())) {
            return;
        }
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (prefs.getBoolean(KEY_ASKED_BATTERY_OPT, false)) {
            return;
        }
        prefs.edit().putBoolean(KEY_ASKED_BATTERY_OPT, true).apply();

        try {
            Intent intent = new Intent(Settings.ACTION_REQUEST_IGNORE_BATTERY_OPTIMIZATIONS);
            intent.setData(Uri.parse("package:" + getPackageName()));
            startActivity(intent);
        } catch (Exception ignored) {
            // Some custom OEM ROMs block direct battery exemption intents
        }
    }

    private void requestFullScreenAmberIntentIfNeeded() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.UPSIDE_DOWN_CAKE) return;
        NotificationManager nm = (NotificationManager) getSystemService(NOTIFICATION_SERVICE);
        if (nm == null || nm.canUseFullScreenIntent()) {
            return;
        }
        SharedPreferences prefs = getSharedPreferences(PREFS_NAME, MODE_PRIVATE);
        if (prefs.getBoolean(KEY_ASKED_FULLSCREEN_ALERT, false)) {
            return;
        }
        prefs.edit().putBoolean(KEY_ASKED_FULLSCREEN_ALERT, true).apply();
        try {
            Intent intent = new Intent(Settings.ACTION_MANAGE_APP_USE_FULL_SCREEN_INTENT);
            intent.setData(Uri.parse("package:" + getPackageName()));
            startActivity(intent);
        } catch (Exception ignored) {
            // Optional OEM permission screen
        }
    }

    private void addIfMissing(List<String> list, String permission) {
        if (ContextCompat.checkSelfPermission(this, permission) != PackageManager.PERMISSION_GRANTED) {
            list.add(permission);
        }
    }
}

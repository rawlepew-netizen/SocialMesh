package com.bygrind.meshchat;

import android.content.Context;
import android.content.Intent;
import android.content.pm.PackageInfo;
import android.content.pm.PackageManager;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraManager;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.os.SystemClock;
import android.provider.Settings;

import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSArray;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.BufferedInputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.Locale;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

@CapacitorPlugin(name = "MeshBridge")
public class MeshBridgePlugin extends Plugin {

    private static volatile WeakReference<MeshBridgePlugin> activeInstance =
        new WeakReference<>(null);
    private static volatile JSObject lastStatus = null;

    private final NativeRadioRecorder nativeRecorder = new NativeRadioRecorder();
    private NativeNavigationTracker navTracker;
    private AudioFocusRequest activeAudioFocusRequest;
    private final ExecutorService updateExecutor = Executors.newSingleThreadExecutor();
    private final Handler sosHandler = new Handler(Looper.getMainLooper());
    private volatile boolean sosActive = false;
    private volatile boolean torchLoop = true;
    private long[] activeTorchTimings = new long[0];
    private int sosStepIdx = 0;
    private long nextTorchDeadlineMs = 0L;
    // Morse SOS (... --- ...): alternating [ON ms, OFF ms] steps
    private static final long[] SOS_TIMINGS_MS = new long[] {
        260, 260, 260, 260, 260, 780,
        780, 260, 780, 260, 780, 780,
        260, 260, 260, 260, 260, 1820
    };
    private final Runnable sosLoopRunnable = new Runnable() {
        @Override
        public void run() {
            if (!sosActive || activeTorchTimings == null || activeTorchTimings.length == 0) {
                sosActive = false;
                setHardwareTorch(false);
                return;
            }
            if (sosStepIdx >= activeTorchTimings.length) {
                if (torchLoop) {
                    sosStepIdx = 0;
                } else {
                    sosActive = false;
                    setHardwareTorch(false);
                    return;
                }
            }
            boolean turnOn = (sosStepIdx % 2) == 0;
            setHardwareTorch(turnOn);
            long stepMs = activeTorchTimings[sosStepIdx];
            sosStepIdx++;
            if (nextTorchDeadlineMs <= 0L) {
                nextTorchDeadlineMs = SystemClock.uptimeMillis();
            }
            nextTorchDeadlineMs += stepMs;
            long target = Math.max(SystemClock.uptimeMillis() + 12L, nextTorchDeadlineMs);
            sosHandler.postAtTime(this, target);
        }
    };
    private final AudioManager.OnAudioFocusChangeListener legacyFocusListener = focusChange -> {
        // Focus changes handled transparently by WebView / Native player
    };

    public static void emitIncomingPacket(String packetJson) {
        if (packetJson == null || packetJson.isEmpty()) return;
        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin == null || plugin.getBridge() == null) return;
        JSObject data = new JSObject();
        data.put("packetJson", packetJson);
        plugin.getBridge().executeOnMainThread(() -> plugin.notifyListeners("meshPacket", data));
    }

    public static void emitPlaybackState(String packetId, boolean playing) {
        if (packetId == null || packetId.isEmpty()) return;
        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin == null || plugin.getBridge() == null) return;
        JSObject data = new JSObject();
        data.put("packetId", packetId);
        data.put("playing", playing);
        plugin.getBridge().executeOnMainThread(() -> plugin.notifyListeners("nativePlaybackState", data));
    }

    public static void emitPlaybackFallback(String packetId, String base64) {
        if (packetId == null || packetId.isEmpty() || base64 == null || base64.isEmpty()) return;
        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin == null || plugin.getBridge() == null) return;
        JSObject data = new JSObject();
        data.put("packetId", packetId);
        data.put("base64", base64);
        plugin.getBridge().executeOnMainThread(() -> plugin.notifyListeners("nativePlaybackFallback", data));
    }

    public static void emitMicLevel(double level) {
        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin == null || plugin.getBridge() == null) return;
        JSObject data = new JSObject();
        data.put("level", level);
        plugin.getBridge().executeOnMainThread(() -> plugin.notifyListeners("nativeMicLevel", data));
    }

    public static void emitMeshStatus(
        int connectedPeers,
        int discoveredPeers,
        boolean isAdvertising,
        boolean isDiscovering,
        boolean permissionsGranted,
        boolean bluetoothEnabled,
        boolean locationEnabled,
        String lastError,
        int cachedPackets,
        boolean radioOffline
    ) {
        JSObject data = new JSObject();
        data.put("connectedPeers", connectedPeers);
        data.put("discoveredPeers", discoveredPeers);
        data.put("isAdvertising", isAdvertising);
        data.put("isDiscovering", isDiscovering);
        data.put("permissionsGranted", permissionsGranted);
        data.put("bluetoothEnabled", bluetoothEnabled);
        data.put("locationEnabled", locationEnabled);
        data.put("lastError", lastError != null ? lastError : "");
        data.put("cachedPackets", cachedPackets);
        data.put("radioOffline", radioOffline);
        lastStatus = data;

        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin == null || plugin.getBridge() == null) return;
        plugin.getBridge().executeOnMainThread(() -> plugin.notifyListeners("meshStatus", data));
    }

    public static void emitHardwarePtt(boolean pressed) {
        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin == null || plugin.getBridge() == null) return;
        JSObject data = new JSObject();
        data.put("pressed", pressed);
        plugin.getBridge().executeOnMainThread(() -> plugin.notifyListeners("hardwarePtt", data));
    }

    public static void emitPacketAck(String packetId) {
        if (packetId == null || packetId.isEmpty()) return;
        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin == null || plugin.getBridge() == null) return;
        JSObject data = new JSObject();
        data.put("packetId", packetId);
        plugin.getBridge().executeOnMainThread(() -> plugin.notifyListeners("meshAck", data));
    }

    public static void emitNavTelemetry(
        boolean hasFix,
        double lat,
        double lng,
        double accuracyM,
        double altitudeM,
        boolean hasBarometer,
        boolean hasHeading,
        double headingDeg,
        double speedMps
    ) {
        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin == null || plugin.getBridge() == null) return;
        JSObject data = new JSObject();
        data.put("hasFix", hasFix);
        data.put("lat", lat);
        data.put("lng", lng);
        data.put("accuracyM", accuracyM);
        data.put("altitudeM", altitudeM);
        data.put("hasBarometer", hasBarometer);
        data.put("hasHeading", hasHeading);
        data.put("headingDeg", headingDeg);
        data.put("speedMps", speedMps);
        plugin.getBridge().executeOnMainThread(() -> plugin.notifyListeners("navTelemetry", data));
    }

    public static void refreshNavIfTracking() {
        MeshBridgePlugin plugin = activeInstance.get();
        if (plugin != null && plugin.navTracker != null) {
            plugin.navTracker.refreshIfTracking();
        }
    }

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        if (navTracker == null && getContext() != null) {
            navTracker = new NativeNavigationTracker(getContext());
        }
        MeshForegroundService.emitCurrentStatusSnapshot(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        stopSosLoopInternal();
        if (navTracker != null) {
            navTracker.stop();
        }
        nativeRecorder.cancelRecording();
        abandonAudioFocusInternal();
        updateExecutor.shutdownNow();
        activeInstance = new WeakReference<>(null);
        super.handleOnDestroy();
    }

    @PluginMethod
    public void startForegroundMesh(PluginCall call) {
        Context context = getContext();
        if (!MeshForegroundService.hasRequiredPermissions(context)) {
            MeshForegroundService.emitCurrentStatusSnapshot(context);
            call.resolve();
            return;
        }
        try {
            Intent serviceIntent = new Intent(context, MeshForegroundService.class);
            ContextCompat.startForegroundService(context, serviceIntent);
            MeshForegroundService.restartDiscoveryIfNeeded();
            call.resolve();
        } catch (Exception e) {
            MeshForegroundService.emitCurrentStatusSnapshot(context);
            call.reject("No se pudo iniciar servicio mesh en segundo plano", e);
        }
    }

    @PluginMethod
    public void getMeshStatus(PluginCall call) {
        MeshForegroundService.emitCurrentStatusSnapshot(getContext());
        JSObject snapshot = lastStatus;
        call.resolve(snapshot != null ? snapshot : new JSObject());
    }

    @PluginMethod
    public void reconnectNativeMesh(PluginCall call) {
        Context context = getContext();
        if (!MeshForegroundService.hasRequiredPermissions(context)) {
            if (getActivity() instanceof MainActivity) {
                getActivity().runOnUiThread(() -> ((MainActivity) getActivity()).ensurePermissionsAndMesh());
            }
            MeshForegroundService.emitCurrentStatusSnapshot(context);
            call.resolve();
            return;
        }
        try {
            Intent serviceIntent = new Intent(context, MeshForegroundService.class);
            ContextCompat.startForegroundService(context, serviceIntent);
            MeshForegroundService.forceMeshReconnect();
            call.resolve();
        } catch (Exception e) {
            MeshForegroundService.emitCurrentStatusSnapshot(context);
            call.reject("No se pudo reconectar la malla P2P", e);
        }
    }

    @PluginMethod
    public void broadcastMeshPacket(PluginCall call) {
        String packetJson = call.getString("packetJson");
        if (packetJson != null && !packetJson.isEmpty()) {
            MeshForegroundService.broadcastPacketJson(packetJson);
        }
        call.resolve();
    }

    @PluginMethod
    public void syncRadioState(PluginCall call) {
        String deviceId = call.getString("deviceId", "");
        String bandId = call.getString("bandId", "public");
        boolean vibrationOnly = Boolean.TRUE.equals(call.getBoolean("vibrationOnly", false));
        boolean radioOffline = Boolean.TRUE.equals(call.getBoolean("radioOffline", false));
        String privateBandsJson = call.getString("privateBandsJson", "[]");
        MeshForegroundService.updateRadioState(
            deviceId,
            bandId,
            vibrationOnly,
            radioOffline,
            privateBandsJson
        );
        call.resolve();
    }

    @PluginMethod
    public void playNativeVoiceClip(PluginCall call) {
        String packetId = call.getString("packetId", "");
        String base64 = call.getString("base64", "");
        if (base64 != null && !base64.isEmpty()) {
            MeshForegroundService.playLocalClipBase64(packetId, base64);
        }
        call.resolve();
    }

    @PluginMethod
    public void stopNativePlayback(PluginCall call) {
        MeshForegroundService.stopNativePlayback();
        call.resolve();
    }

    @PluginMethod
    public void startNativeVoiceRecording(PluginCall call) {
        StringBuilder err = new StringBuilder();
        boolean started = nativeRecorder.startRecording(getContext(), err);
        JSObject res = new JSObject();
        res.put("ok", started);
        if (!started) {
            res.put("fallbackWeb", true);
            res.put("error", err.toString());
        }
        call.resolve(res);
    }

    @PluginMethod
    public void stopNativeVoiceRecording(PluginCall call) {
        NativeRadioRecorder.StopResult result = nativeRecorder.stopRecording();
        JSObject res = new JSObject();
        res.put("ok", result.ok);
        res.put("tooShort", result.tooShort);
        if (result.ok) {
            res.put("base64", result.base64);
            res.put("mimeType", result.mimeType);
            res.put("durationMs", result.durationMs);
        } else if (result.error != null && !result.error.isEmpty()) {
            res.put("error", result.error);
        }
        call.resolve(res);
    }

    @PluginMethod
    public void cancelNativeVoiceRecording(PluginCall call) {
        nativeRecorder.cancelRecording();
        call.resolve();
    }

    @PluginMethod
    public void startNativeNavigation(PluginCall call) {
        if (navTracker == null && getContext() != null) {
            navTracker = new NativeNavigationTracker(getContext());
        }
        if (navTracker != null) {
            navTracker.start();
        }
        call.resolve();
    }

    @PluginMethod
    public void stopNativeNavigation(PluginCall call) {
        if (navTracker != null) {
            navTracker.stop();
        }
        call.resolve();
    }

    @PluginMethod
    public void requestRadioAudioFocus(PluginCall call) {
        requestAudioFocusInternal();
        call.resolve();
    }

    @PluginMethod
    public void abandonRadioAudioFocus(PluginCall call) {
        abandonAudioFocusInternal();
        call.resolve();
    }

    @SuppressWarnings("deprecation")
    private void requestAudioFocusInternal() {
        Context context = getContext();
        if (context == null) return;
        AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (activeAudioFocusRequest == null) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                activeAudioFocusRequest = new AudioFocusRequest.Builder(
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                )
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(legacyFocusListener)
                    .build();
            }
            am.requestAudioFocus(activeAudioFocusRequest);
        } else {
            am.requestAudioFocus(
                legacyFocusListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
            );
        }
    }

    @SuppressWarnings("deprecation")
    private void abandonAudioFocusInternal() {
        Context context = getContext();
        if (context == null) return;
        AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (activeAudioFocusRequest != null) {
                am.abandonAudioFocusRequest(activeAudioFocusRequest);
            }
        } else {
            am.abandonAudioFocus(legacyFocusListener);
        }
    }

    @PluginMethod
    public void shareApkSpore(PluginCall call) {
        Context context = getContext();
        try {
            File sourceApk = new File(context.getApplicationInfo().sourceDir);
            File sporeApk = new File(context.getCacheDir(), "social-mesh-espora.apk");

            try (InputStream in = new FileInputStream(sourceApk);
                 OutputStream out = new FileOutputStream(sporeApk)) {
                byte[] buf = new byte[16384];
                int len;
                while ((len = in.read(buf)) > 0) {
                    out.write(buf, 0, len);
                }
            }

            Uri apkUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                sporeApk
            );

            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("application/vnd.android.package-archive");
            shareIntent.putExtra(Intent.EXTRA_STREAM, apkUri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, "social mesh (APK)");
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(shareIntent, "Enviar espora APK por Bluetooth");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(chooser);

            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", e.getMessage());
            call.resolve(res);
        }
    }

    @PluginMethod
    public void shareGpxFile(PluginCall call) {
        Context context = getContext();
        String rawName = call.getString("fileName", "ruta-mesh.gpx");
        String content = call.getString("content", "");
        if (context == null || content == null || content.isEmpty()) {
            JSObject res = new JSObject();
            res.put("ok", false);
            call.resolve(res);
            return;
        }
        try {
            String safeName = (rawName != null ? rawName : "ruta-mesh.gpx")
                .replaceAll("[^a-zA-Z0-9._-]", "_");
            if (!safeName.toLowerCase().endsWith(".gpx")) {
                safeName = safeName + ".gpx";
            }
            File outFile = new File(context.getCacheDir(), safeName);
            try (FileOutputStream fos = new FileOutputStream(outFile)) {
                fos.write(content.getBytes(StandardCharsets.UTF_8));
            }
            Uri gpxUri = FileProvider.getUriForFile(
                context,
                context.getPackageName() + ".fileprovider",
                outFile
            );
            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType("application/gpx+xml");
            shareIntent.putExtra(Intent.EXTRA_STREAM, gpxUri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeName);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(shareIntent, "Exportar GPX offline");
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            context.startActivity(chooser);

            JSObject res = new JSObject();
            res.put("ok", true);
            call.resolve(res);
        } catch (Exception e) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", e.getMessage());
            call.resolve(res);
        }
    }

    @PluginMethod
    public void getAppVersionInfo(PluginCall call) {
        Context context = getContext();
        JSObject res = new JSObject();
        if (context == null) {
            res.put("versionName", "1.0");
            res.put("versionCode", 1);
            res.put("packageName", "com.bygrind.meshchat");
            call.resolve(res);
            return;
        }
        try {
            PackageManager pm = context.getPackageManager();
            PackageInfo info = Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                ? pm.getPackageInfo(context.getPackageName(), PackageManager.PackageInfoFlags.of(0))
                : pm.getPackageInfo(context.getPackageName(), 0);
            res.put("versionName", info.versionName != null ? info.versionName : "1.0");
            long code = Build.VERSION.SDK_INT >= Build.VERSION_CODES.P
                ? info.getLongVersionCode()
                : info.versionCode;
            res.put("versionCode", code);
            res.put("packageName", context.getPackageName());
        } catch (Exception e) {
            res.put("versionName", "1.0");
            res.put("versionCode", 1);
            res.put("packageName", context.getPackageName());
        }
        call.resolve(res);
    }

    private static boolean isAllowedGithubHost(String rawUrl) {
        if (rawUrl == null) return false;
        try {
            Uri uri = Uri.parse(rawUrl.trim());
            if (!"https".equalsIgnoreCase(uri.getScheme())) return false;
            String host = uri.getHost();
            if (host == null) return false;
            String lower = host.toLowerCase(Locale.US);
            return lower.equals("github.com")
                || lower.equals("api.github.com")
                || lower.equals("objects.githubusercontent.com")
                || lower.equals("release-assets.githubusercontent.com")
                || lower.equals("codeload.github.com")
                || lower.endsWith(".githubusercontent.com");
        } catch (Exception ignored) {
            return false;
        }
    }

    private void emitApkDownloadProgress(int percent, long downloadedBytes, long totalBytes) {
        if (getBridge() == null) return;
        JSObject data = new JSObject();
        data.put("percent", percent);
        data.put("downloadedBytes", downloadedBytes);
        data.put("totalBytes", totalBytes);
        getBridge().executeOnMainThread(() -> notifyListeners("apkUpdateProgress", data));
    }

    @PluginMethod
    public void downloadAndInstallApk(PluginCall call) {
        Context context = getContext();
        String apkUrl = call.getString("apkUrl", "");
        if (context == null || !isAllowedGithubHost(apkUrl)) {
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("error", "URL de actualización GitHub no válida.");
            call.resolve(res);
            return;
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
            && !context.getPackageManager().canRequestPackageInstalls()) {
            try {
                Intent permIntent = new Intent(Settings.ACTION_MANAGE_UNKNOWN_APP_SOURCES);
                permIntent.setData(Uri.parse("package:" + context.getPackageName()));
                permIntent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(permIntent);
            } catch (Exception ignored) {
                // Ignore if device blocks direct settings intent
            }
            JSObject res = new JSObject();
            res.put("ok", false);
            res.put("needsInstallPermission", true);
            res.put("error", "Activa \"Instalar apps desconocidas\" para social mesh y vuelve a tocar Actualizar.");
            call.resolve(res);
            return;
        }

        updateExecutor.execute(() -> {
            HttpURLConnection conn = null;
            File outFile = new File(context.getCacheDir(), "social-mesh-update.apk");
            File tempFile = new File(context.getCacheDir(), "social-mesh-update.tmp");
            try {
                String currentUrl = apkUrl.trim();
                for (int hop = 0; hop < 6; hop++) {
                    if (!isAllowedGithubHost(currentUrl)) {
                        throw new SecurityException("Redirección fuera de GitHub bloqueada");
                    }
                    URL url = new URL(currentUrl);
                    conn = (HttpURLConnection) url.openConnection();
                    conn.setInstanceFollowRedirects(false);
                    conn.setConnectTimeout(15000);
                    conn.setReadTimeout(30000);
                    conn.setRequestProperty("Accept", "application/octet-stream");
                    conn.setRequestProperty("User-Agent", "social-mesh-updater");
                    int code = conn.getResponseCode();
                    if (code == HttpURLConnection.HTTP_MOVED_TEMP
                        || code == HttpURLConnection.HTTP_MOVED_PERM
                        || code == 307
                        || code == 308) {
                        String next = conn.getHeaderField("Location");
                        conn.disconnect();
                        conn = null;
                        if (next == null || next.isEmpty()) {
                            throw new IllegalStateException("Redirección vacía al descargar APK");
                        }
                        currentUrl = next;
                        continue;
                    }
                    if (code < 200 || code >= 300) {
                        throw new IllegalStateException("GitHub respondió HTTP " + code);
                    }
                    break;
                }

                if (conn == null) {
                    throw new IllegalStateException("No se pudo conectar con GitHub");
                }

                long total = conn.getContentLengthLong();
                long downloaded = 0L;
                int lastPct = -1;

                try (InputStream in = new BufferedInputStream(conn.getInputStream());
                     FileOutputStream out = new FileOutputStream(tempFile)) {
                    byte[] buf = new byte[16384];
                    int n;
                    while ((n = in.read(buf)) > 0) {
                        out.write(buf, 0, n);
                        downloaded += n;
                        if (total > 0) {
                            int pct = (int) Math.min(100L, (downloaded * 100L) / total);
                            if (pct != lastPct && (pct % 4 == 0 || pct == 100)) {
                                lastPct = pct;
                                emitApkDownloadProgress(pct, downloaded, total);
                            }
                        }
                    }
                }

                if (downloaded < 65536L) {
                    throw new IllegalStateException("El archivo descargado no es un APK completo");
                }
                byte[] header = new byte[2];
                try (FileInputStream checkIn = new FileInputStream(tempFile)) {
                    if (checkIn.read(header) < 2 || header[0] != 0x50 || header[1] != 0x4B) {
                        throw new IllegalStateException("El archivo descargado no tiene firma ZIP/APK válida");
                    }
                }

                if (outFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    outFile.delete();
                }
                if (!tempFile.renameTo(outFile)) {
                    throw new IllegalStateException("No se pudo preparar el archivo APK en caché");
                }

                emitApkDownloadProgress(100, downloaded, Math.max(total, downloaded));

                Uri apkUri = FileProvider.getUriForFile(
                    context,
                    context.getPackageName() + ".fileprovider",
                    outFile
                );
                Intent installIntent = new Intent(Intent.ACTION_VIEW);
                installIntent.setDataAndType(apkUri, "application/vnd.android.package-archive");
                installIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION | Intent.FLAG_ACTIVITY_NEW_TASK);
                context.startActivity(installIntent);

                JSObject res = new JSObject();
                res.put("ok", true);
                call.resolve(res);
            } catch (Exception e) {
                if (tempFile.exists()) {
                    //noinspection ResultOfMethodCallIgnored
                    tempFile.delete();
                }
                JSObject res = new JSObject();
                res.put("ok", false);
                res.put("error", e.getMessage() != null ? e.getMessage() : "Error al descargar actualización");
                call.resolve(res);
            } finally {
                if (conn != null) {
                    conn.disconnect();
                }
            }
        });
    }

    @PluginMethod
    public void toggleSosFlashlight(PluginCall call) {
        boolean requested = Boolean.TRUE.equals(call.getBoolean("enabled", !sosActive));
        if (!requested) {
            stopSosLoopInternal();
            JSObject res = new JSObject();
            res.put("active", false);
            res.put("hardwareTorch", hasFlashCamera());
            call.resolve(res);
            return;
        }
        boolean hasTorch = hasFlashCamera();
        if (hasTorch) {
            activeTorchTimings = SOS_TIMINGS_MS;
            torchLoop = true;
            sosActive = true;
            sosStepIdx = 0;
            nextTorchDeadlineMs = SystemClock.uptimeMillis();
            sosHandler.removeCallbacks(sosLoopRunnable);
            sosHandler.post(sosLoopRunnable);
        } else {
            sosActive = false;
        }
        JSObject res = new JSObject();
        res.put("active", sosActive);
        res.put("hardwareTorch", hasTorch);
        call.resolve(res);
    }

    @PluginMethod
    public void transmitMorseFlashlight(PluginCall call) {
        JSArray timingsArr = call.getArray("timings");
        boolean loop = Boolean.TRUE.equals(call.getBoolean("loop", false));
        if (timingsArr == null || timingsArr.length() == 0) {
            stopSosLoopInternal();
            JSObject res = new JSObject();
            res.put("active", false);
            res.put("hardwareTorch", hasFlashCamera());
            call.resolve(res);
            return;
        }
        boolean hasTorch = hasFlashCamera();
        if (!hasTorch) {
            stopSosLoopInternal();
            JSObject res = new JSObject();
            res.put("active", false);
            res.put("hardwareTorch", false);
            call.resolve(res);
            return;
        }
        int len = Math.min(600, timingsArr.length());
        long[] parsed = new long[len];
        for (int i = 0; i < len; i++) {
            long val = timingsArr.optLong(i, 260L);
            parsed[i] = Math.max(40L, Math.min(5000L, val));
        }
        activeTorchTimings = parsed;
        torchLoop = loop;
        sosActive = true;
        sosStepIdx = 0;
        nextTorchDeadlineMs = SystemClock.uptimeMillis();
        sosHandler.removeCallbacks(sosLoopRunnable);
        sosHandler.post(sosLoopRunnable);

        JSObject res = new JSObject();
        res.put("active", true);
        res.put("hardwareTorch", true);
        call.resolve(res);
    }

    private void stopSosLoopInternal() {
        sosActive = false;
        activeTorchTimings = new long[0];
        sosHandler.removeCallbacks(sosLoopRunnable);
        setHardwareTorch(false);
    }

    private boolean hasFlashCamera() {
        Context context = getContext();
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return false;
        try {
            CameraManager cm = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return false;
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics chars = cm.getCameraCharacteristics(id);
                Boolean flash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer lensFacing = chars.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(flash)
                    && (lensFacing == null || lensFacing == CameraCharacteristics.LENS_FACING_BACK)) {
                    return true;
                }
            }
        } catch (Exception ignored) {
            // Torch unavailable
        }
        return false;
    }

    private void setHardwareTorch(boolean on) {
        Context context = getContext();
        if (context == null || Build.VERSION.SDK_INT < Build.VERSION_CODES.M) return;
        try {
            CameraManager cm = (CameraManager) context.getSystemService(Context.CAMERA_SERVICE);
            if (cm == null) return;
            for (String id : cm.getCameraIdList()) {
                CameraCharacteristics chars = cm.getCameraCharacteristics(id);
                Boolean flash = chars.get(CameraCharacteristics.FLASH_INFO_AVAILABLE);
                Integer lensFacing = chars.get(CameraCharacteristics.LENS_FACING);
                if (Boolean.TRUE.equals(flash)
                    && (lensFacing == null || lensFacing == CameraCharacteristics.LENS_FACING_BACK)) {
                    cm.setTorchMode(id, on);
                    return;
                }
            }
        } catch (Exception ignored) {
            // Ignore hardware torch error when camera busy
        }
    }
}

package com.bygrind.meshchat;

import android.content.Context;
import android.content.Intent;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioManager;
import android.net.Uri;
import android.os.Build;

import androidx.core.content.ContextCompat;
import androidx.core.content.FileProvider;

import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;

@CapacitorPlugin(name = "MeshBridge")
public class MeshBridgePlugin extends Plugin {

    private static volatile WeakReference<MeshBridgePlugin> activeInstance =
        new WeakReference<>(null);
    private static volatile JSObject lastStatus = null;

    private final NativeRadioRecorder nativeRecorder = new NativeRadioRecorder();
    private AudioFocusRequest activeAudioFocusRequest;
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
        String lastError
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

    @Override
    public void load() {
        super.load();
        activeInstance = new WeakReference<>(this);
        MeshForegroundService.emitCurrentStatusSnapshot(getContext());
    }

    @Override
    protected void handleOnDestroy() {
        nativeRecorder.cancelRecording();
        abandonAudioFocusInternal();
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
            File sporeApk = new File(context.getCacheDir(), "mesh-chat-espora.apk");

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
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, "mesh chat (APK)");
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
}

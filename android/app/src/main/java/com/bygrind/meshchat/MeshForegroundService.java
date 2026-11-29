package com.bygrind.meshchat;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.content.Intent;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.os.Build;
import android.os.Handler;
import android.os.IBinder;
import android.os.Looper;
import android.os.PowerManager;

import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

import com.google.android.gms.common.api.ApiException;
import com.google.android.gms.nearby.Nearby;
import com.google.android.gms.nearby.connection.AdvertisingOptions;
import com.google.android.gms.nearby.connection.ConnectionInfo;
import com.google.android.gms.nearby.connection.ConnectionLifecycleCallback;
import com.google.android.gms.nearby.connection.ConnectionResolution;
import com.google.android.gms.nearby.connection.ConnectionsClient;
import com.google.android.gms.nearby.connection.ConnectionsStatusCodes;
import com.google.android.gms.nearby.connection.DiscoveredEndpointInfo;
import com.google.android.gms.nearby.connection.DiscoveryOptions;
import com.google.android.gms.nearby.connection.EndpointDiscoveryCallback;
import com.google.android.gms.nearby.connection.Payload;
import com.google.android.gms.nearby.connection.PayloadCallback;
import com.google.android.gms.nearby.connection.PayloadTransferUpdate;
import com.google.android.gms.nearby.connection.Strategy;

import org.json.JSONObject;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.lang.ref.WeakReference;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.ArrayList;
import java.util.Collections;
import java.util.Iterator;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.ConcurrentHashMap;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;

public class MeshForegroundService extends Service {
    private static final String CHANNEL_ID = "mesh_chat_relay_channel";
    private static final int NOTIFICATION_ID = 101;
    private static final String SERVICE_ID = "com.bygrind.meshchat.MESH_V1";
    private static final int MAX_HOPS = 6;
    private static final int MAX_BYTES_PAYLOAD = 30_000;
    private static final int MAX_STREAM_BYTES = 2 * 1024 * 1024;

    private static volatile WeakReference<MeshForegroundService> activeService =
        new WeakReference<>(null);

    private static volatile String localDeviceId = "";
    private static volatile String tunedBandId = "public";
    private static volatile boolean vibrationOnly = false;
    private static volatile boolean radioOffline = false;
    private static volatile Map<String, String> privateBandSeeds = Collections.emptyMap();

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private final ExecutorService meshExecutor = Executors.newCachedThreadPool();
    private final Set<String> connectedEndpoints = ConcurrentHashMap.newKeySet();
    private final Set<String> pendingEndpoints = ConcurrentHashMap.newKeySet();
    private final ConcurrentHashMap<String, Long> seenPackets = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> playedPackets = new ConcurrentHashMap<>();

    private PowerManager.WakeLock wakeLock;
    private ConnectionsClient connectionsClient;
    private NativeRadioAudioPlayer audioPlayer;
    private String localEndpointName;
    private volatile boolean isAdvertising = false;
    private volatile boolean isDiscovering = false;

    public static void restartDiscoveryIfNeeded() {
        MeshForegroundService service = activeService.get();
        if (service != null) {
            service.mainHandler.post(service::startMeshEnginesIfPermitted);
        }
    }

    public static void broadcastPacketJson(String packetJson) {
        if (packetJson == null || packetJson.isEmpty()) return;
        MeshForegroundService service = activeService.get();
        if (service != null) {
            service.meshExecutor.execute(() -> service.handleLocalOutgoingJson(packetJson));
        }
    }

    public static void updateRadioState(
        String deviceId,
        String bandId,
        boolean isVibrationOnly,
        boolean isRadioOffline,
        String privateBandsJson
    ) {
        localDeviceId = deviceId != null ? deviceId : "";
        tunedBandId = (bandId != null && !bandId.isEmpty()) ? bandId : "public";
        vibrationOnly = isVibrationOnly;
        radioOffline = isRadioOffline;
        privateBandSeeds = NativeBandCrypto.buildPrivateBandSeeds(privateBandsJson);

        if (isVibrationOnly || isRadioOffline) {
            stopNativePlayback();
        }
    }

    public static void playLocalClipBase64(String packetId, String base64Audio) {
        MeshForegroundService service = activeService.get();
        if (service != null && service.audioPlayer != null) {
            service.audioPlayer.enqueueVoiceClip(packetId, base64Audio, true);
        }
    }

    public static void stopNativePlayback() {
        MeshForegroundService service = activeService.get();
        if (service != null && service.audioPlayer != null) {
            service.audioPlayer.stopActivePlayback();
        }
    }

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = new WeakReference<>(this);
        localEndpointName = "n-" + Long.toHexString(new SecureRandom().nextLong());
        connectionsClient = Nearby.getConnectionsClient(this);
        audioPlayer = new NativeRadioAudioPlayer(this);
        createNotificationChannel();

        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "meshchat:MeshRelayWakeLock");
            wakeLock.setReferenceCounted(false);
            if (!wakeLock.isHeld()) {
                wakeLock.acquire();
            }
        }
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags);

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("mesh chat")
            .setContentText("Red activa en segundo plano")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build();

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            startForeground(
                NOTIFICATION_ID,
                notification,
                ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
            );
        } else {
            startForeground(NOTIFICATION_ID, notification);
        }

        mainHandler.post(this::startMeshEnginesIfPermitted);
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        activeService = new WeakReference<>(null);
        isAdvertising = false;
        isDiscovering = false;
        connectedEndpoints.clear();
        pendingEndpoints.clear();
        seenPackets.clear();
        playedPackets.clear();
        if (audioPlayer != null) {
            audioPlayer.shutdown();
            audioPlayer = null;
        }
        if (connectionsClient != null) {
            try {
                connectionsClient.stopAdvertising();
                connectionsClient.stopDiscovery();
                connectionsClient.stopAllEndpoints();
            } catch (Exception ignored) {
                // Ignore shutdown errors
            }
        }
        meshExecutor.shutdownNow();
        if (wakeLock != null && wakeLock.isHeld()) {
            wakeLock.release();
        }
        super.onDestroy();
    }

    @Override
    public IBinder onBind(Intent intent) {
        return null;
    }

    private boolean hasPerm(String permission) {
        return ContextCompat.checkSelfPermission(this, permission) == PackageManager.PERMISSION_GRANTED;
    }

    private boolean hasMeshTransportPermissions() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (!hasPerm(Manifest.permission.BLUETOOTH_SCAN)
                || !hasPerm(Manifest.permission.BLUETOOTH_ADVERTISE)
                || !hasPerm(Manifest.permission.BLUETOOTH_CONNECT)) {
                return false;
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (!hasPerm(Manifest.permission.NEARBY_WIFI_DEVICES)) {
                return false;
            }
        } else {
            if (!hasPerm(Manifest.permission.ACCESS_FINE_LOCATION)
                && !hasPerm(Manifest.permission.ACCESS_COARSE_LOCATION)) {
                return false;
            }
        }
        return true;
    }

    private void startMeshEnginesIfPermitted() {
        if (connectionsClient == null || !hasMeshTransportPermissions()) {
            return;
        }
        startSilentAdvertising();
        startSilentDiscovery();
    }

    private void startSilentAdvertising() {
        if (isAdvertising || connectionsClient == null) return;
        isAdvertising = true;
        AdvertisingOptions options = new AdvertisingOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .build();
        connectionsClient
            .startAdvertising(localEndpointName, SERVICE_ID, connectionLifecycleCallback, options)
            .addOnFailureListener(e -> {
                if (e instanceof ApiException
                    && ((ApiException) e).getStatusCode() == ConnectionsStatusCodes.STATUS_ALREADY_ADVERTISING) {
                    isAdvertising = true;
                } else {
                    isAdvertising = false;
                }
            });
    }

    private void startSilentDiscovery() {
        if (isDiscovering || connectionsClient == null) return;
        isDiscovering = true;
        DiscoveryOptions options = new DiscoveryOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .build();
        connectionsClient
            .startDiscovery(SERVICE_ID, endpointDiscoveryCallback, options)
            .addOnFailureListener(e -> {
                if (e instanceof ApiException
                    && ((ApiException) e).getStatusCode() == ConnectionsStatusCodes.STATUS_ALREADY_DISCOVERING) {
                    isDiscovering = true;
                } else {
                    isDiscovering = false;
                }
            });
    }

    private final EndpointDiscoveryCallback endpointDiscoveryCallback = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(@NonNull String endpointId, @NonNull DiscoveredEndpointInfo info) {
            if (!SERVICE_ID.equals(info.getServiceId())) return;
            if (connectedEndpoints.contains(endpointId) || !pendingEndpoints.add(endpointId)) {
                return;
            }
            if (connectionsClient == null) {
                pendingEndpoints.remove(endpointId);
                return;
            }
            connectionsClient
                .requestConnection(localEndpointName, endpointId, connectionLifecycleCallback)
                .addOnFailureListener(e -> pendingEndpoints.remove(endpointId));
        }

        @Override
        public void onEndpointLost(@NonNull String endpointId) {
            pendingEndpoints.remove(endpointId);
        }
    };

    private final ConnectionLifecycleCallback connectionLifecycleCallback = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(@NonNull String endpointId, @NonNull ConnectionInfo connectionInfo) {
            if (connectionsClient != null) {
                connectionsClient.acceptConnection(endpointId, payloadCallback);
            }
        }

        @Override
        public void onConnectionResult(@NonNull String endpointId, @NonNull ConnectionResolution result) {
            pendingEndpoints.remove(endpointId);
            if (result.getStatus().isSuccess()) {
                connectedEndpoints.add(endpointId);
            } else {
                connectedEndpoints.remove(endpointId);
            }
        }

        @Override
        public void onDisconnected(@NonNull String endpointId) {
            pendingEndpoints.remove(endpointId);
            connectedEndpoints.remove(endpointId);
        }
    };

    private final PayloadCallback payloadCallback = new PayloadCallback() {
        @Override
        public void onPayloadReceived(@NonNull String endpointId, @NonNull Payload payload) {
            if (payload.getType() == Payload.Type.BYTES) {
                byte[] bytes = payload.asBytes();
                if (bytes != null && bytes.length > 0) {
                    meshExecutor.execute(() -> handleIncomingPayloadBytes(endpointId, bytes));
                }
            } else if (payload.getType() == Payload.Type.STREAM) {
                Payload.Stream stream = payload.asStream();
                if (stream != null) {
                    meshExecutor.execute(() -> readStreamAndHandle(endpointId, stream));
                }
            }
        }

        @Override
        public void onPayloadTransferUpdate(@NonNull String endpointId, @NonNull PayloadTransferUpdate update) {
            // Stream reads complete cleanly on EOF
        }
    };

    private void readStreamAndHandle(String sourceEndpointId, Payload.Stream stream) {
        try (InputStream is = stream.asInputStream();
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int total = 0;
            int read;
            while ((read = is.read(buf)) != -1) {
                total += read;
                if (total > MAX_STREAM_BYTES) {
                    return;
                }
                bos.write(buf, 0, read);
            }
            byte[] rawBytes = bos.toByteArray();
            if (rawBytes.length > 0) {
                handleIncomingPayloadBytes(sourceEndpointId, rawBytes);
            }
        } catch (Exception ignored) {
            // Ignore interrupted/partial stream transfer
        }
    }

    private void handleLocalOutgoingJson(String packetJson) {
        try {
            long now = System.currentTimeMillis();
            pruneExpiredMaps(now);
            JSONObject obj = new JSONObject(packetJson);
            String id = obj.optString("id", "");
            long expiresAt = obj.optLong("expiresAt", now + 60_000L);
            if (!id.isEmpty()) {
                seenPackets.putIfAbsent(id, expiresAt);
                playedPackets.putIfAbsent(id, expiresAt);
            }
            sendRawJsonToPeers(packetJson, null);
        } catch (Exception ignored) {
            // Ignore malformed outgoing JSON
        }
    }

    private void handleIncomingPayloadBytes(String sourceEndpointId, byte[] rawBytes) {
        try {
            long now = System.currentTimeMillis();
            pruneExpiredMaps(now);

            String json = new String(rawBytes, StandardCharsets.UTF_8);
            JSONObject obj = new JSONObject(json);
            String id = obj.optString("id", "");
            long expiresAt = obj.optLong("expiresAt", 0L);

            if (id.isEmpty() || expiresAt <= now) {
                return;
            }
            if (seenPackets.putIfAbsent(id, expiresAt) != null) {
                return;
            }

            // Deliver silently to JS UI if WebView is active
            MeshBridgePlugin.emitIncomingPacket(json);

            // Native background playback even when screen is off or WebView is paused
            processNativePlaybackIfEligible(obj, id, expiresAt);

            // Multi-hop Amber-style mesh relay to other connected peers
            int hops = obj.optInt("hops", 1);
            if (hops < MAX_HOPS) {
                obj.put("hops", hops + 1);
                sendRawJsonToPeers(obj.toString(), sourceEndpointId);
            }
        } catch (Exception ignored) {
            // Ignore malformed incoming packet
        }
    }

    private void processNativePlaybackIfEligible(JSONObject obj, String id, long expiresAt) {
        if (audioPlayer == null || radioOffline) return;

        String packetBandId = obj.optString("bandId", "");
        String currentBand = tunedBandId;
        if (!currentBand.equals(packetBandId)) return;

        String senderDeviceId = obj.optString("senderDeviceId", "");
        if (!localDeviceId.isEmpty() && localDeviceId.equals(senderDeviceId)) return;

        if (playedPackets.putIfAbsent(id, expiresAt) != null) return;

        String decrypted = NativeBandCrypto.decryptPacketPayload(obj, currentBand, privateBandSeeds);
        if (decrypted == null || decrypted.isEmpty()) return;

        String text = null;
        String base64 = null;
        try {
            JSONObject payloadObj = new JSONObject(decrypted);
            text = payloadObj.optString("text", "");
            base64 = payloadObj.optString("base64", "");
        } catch (Exception e) {
            text = decrypted;
        }

        String kind = obj.optString("kind", "");
        String senderCallsign = obj.optString("senderCallsign", "Radio");

        if ("amber".equals(kind)) {
            audioPlayer.triggerAmberAlert(senderCallsign, text);
        } else if ("voice".equals(kind) && base64 != null && !base64.isEmpty()) {
            if (!vibrationOnly) {
                audioPlayer.enqueueVoiceClip(id, base64, true);
            } else {
                audioPlayer.vibrateSilentMessage();
            }
        }
    }

    private void sendRawJsonToPeers(String json, String excludeEndpointId) {
        if (connectionsClient == null || connectedEndpoints.isEmpty()) {
            return;
        }
        List<String> targets = new ArrayList<>();
        for (String endpointId : connectedEndpoints) {
            if (excludeEndpointId == null || !excludeEndpointId.equals(endpointId)) {
                targets.add(endpointId);
            }
        }
        if (targets.isEmpty()) {
            return;
        }

        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        if (bytes.length <= MAX_BYTES_PAYLOAD) {
            connectionsClient.sendPayload(targets, Payload.fromBytes(bytes));
        } else {
            for (String target : targets) {
                connectionsClient.sendPayload(target, Payload.fromStream(new ByteArrayInputStream(bytes)));
            }
        }
    }

    private void pruneExpiredMaps(long now) {
        pruneMap(seenPackets, now);
        pruneMap(playedPackets, now);
    }

    private void pruneMap(ConcurrentHashMap<String, Long> map, long now) {
        if (map.isEmpty()) return;
        Iterator<Map.Entry<String, Long>> it = map.entrySet().iterator();
        while (it.hasNext()) {
            Map.Entry<String, Long> entry = it.next();
            if (entry.getValue() <= now) {
                it.remove();
            }
        }
    }

    private void createNotificationChannel() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID,
                "mesh chat",
                NotificationManager.IMPORTANCE_LOW
            );
            channel.setDescription("Mantiene el radio walkie-talkie activo en segundo plano");
            channel.setSound(null, null);
            channel.enableVibration(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }
}

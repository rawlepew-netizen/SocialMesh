package com.bygrind.meshchat;

import android.Manifest;
import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.app.Service;
import android.bluetooth.BluetoothAdapter;
import android.bluetooth.BluetoothManager;
import android.content.Context;
import android.content.Intent;
import android.content.IntentFilter;
import android.content.pm.PackageManager;
import android.content.pm.ServiceInfo;
import android.location.LocationManager;
import android.os.BatteryManager;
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

import org.json.JSONArray;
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
import java.util.concurrent.PriorityBlockingQueue;
import java.util.concurrent.atomic.AtomicLong;

public class MeshForegroundService extends Service {
    private static final String CHANNEL_ID = "mesh_chat_relay_channel";
    private static final int NOTIFICATION_ID = 101;
    private static final String SERVICE_ID = "com.bygrind.meshchat.MESH_V1";
    private static final int MAX_HOPS = 6;
    private static final int MAX_BYTES_PAYLOAD = 30_000;
    private static final int MAX_STREAM_BYTES = 2 * 1024 * 1024;
    private static final int MAX_RELAY_CACHE = 24;
    private static final long WATCHDOG_INTERVAL_MS = 6_000L;
    private static final long LOW_BATT_SCAN_INTERVAL_MS = 15_000L;
    private static final long LOW_BATT_CONNECTED_INTERVAL_MS = 18_000L;
    private static final long PENDING_TIMEOUT_MS = 10_000L;
    private static final long TIEBREAK_FALLBACK_MS = 3_500L;

    private static final int PRIO_AMBER_ACK = 0;
    private static final int PRIO_VOICE = 1;
    private static final int PRIO_PHOTO = 2;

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
    private final ConcurrentHashMap<String, Long> pendingEndpoints = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, DiscoveredPeer> discoveredPeers = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> seenPackets = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> playedPackets = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, Long> ackedPackets = new ConcurrentHashMap<>();
    private final ConcurrentHashMap<String, CachedRelayPacket> relayCache = new ConcurrentHashMap<>();
    private final PriorityBlockingQueue<OutgoingMeshTask> outgoingQueue = new PriorityBlockingQueue<>();
    private final AtomicLong outgoingSequence = new AtomicLong(0);

    private PowerManager.WakeLock wakeLock;
    private ConnectionsClient connectionsClient;
    private NativeRadioAudioPlayer audioPlayer;
    private Thread dispatchThread;
    private String localEndpointName;
    private volatile boolean running = true;
    private volatile boolean isAdvertising = false;
    private volatile boolean isDiscovering = false;
    private volatile boolean advertisingStartInFlight = false;
    private volatile boolean discoveryStartInFlight = false;
    private volatile String lastMeshError = "";

    private static final class OutgoingMeshTask implements Comparable<OutgoingMeshTask> {
        final int priority;
        final long seq;
        final String json;
        final String singleTargetEndpointId;
        final String excludeEndpointId;

        OutgoingMeshTask(int priority, long seq, String json, String singleTargetEndpointId, String excludeEndpointId) {
            this.priority = priority;
            this.seq = seq;
            this.json = json;
            this.singleTargetEndpointId = singleTargetEndpointId;
            this.excludeEndpointId = excludeEndpointId;
        }

        @Override
        public int compareTo(@NonNull OutgoingMeshTask other) {
            int p = Integer.compare(this.priority, other.priority);
            return p != 0 ? p : Long.compare(this.seq, other.seq);
        }
    }

    private static final class DiscoveredPeer {
        final String endpointName;
        final long firstSeenAt;
        volatile long lastAttemptAt;

        DiscoveredPeer(String endpointName, long now) {
            this.endpointName = endpointName != null ? endpointName : "";
            this.firstSeenAt = now;
            this.lastAttemptAt = 0L;
        }
    }

    private static final class CachedRelayPacket {
        final String json;
        final int priority;
        final long expiresAt;

        CachedRelayPacket(String json, int priority, long expiresAt) {
            this.json = json;
            this.priority = priority;
            this.expiresAt = expiresAt;
        }
    }

    public static boolean hasRequiredPermissions(Context context) {
        if (context == null) return false;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
            if (!hasPerm(context, Manifest.permission.BLUETOOTH_SCAN)
                || !hasPerm(context, Manifest.permission.BLUETOOTH_ADVERTISE)
                || !hasPerm(context, Manifest.permission.BLUETOOTH_CONNECT)) {
                return false;
            }
        }
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (!hasPerm(context, Manifest.permission.NEARBY_WIFI_DEVICES)) {
                return false;
            }
        }
        return hasPerm(context, Manifest.permission.ACCESS_FINE_LOCATION)
            || hasPerm(context, Manifest.permission.ACCESS_COARSE_LOCATION);
    }

    private static boolean hasPerm(Context context, String permission) {
        return ContextCompat.checkSelfPermission(context, permission) == PackageManager.PERMISSION_GRANTED;
    }

    public static void restartDiscoveryIfNeeded() {
        MeshForegroundService service = activeService.get();
        if (service != null) {
            service.mainHandler.post(() -> {
                service.startMeshEnginesIfPermitted(false);
                service.emitStatusToUi();
            });
        }
    }

    public static void forceMeshReconnect() {
        MeshForegroundService service = activeService.get();
        if (service != null) {
            service.mainHandler.post(() -> {
                service.resetDiscoveryAndRestart();
                service.emitStatusToUi();
            });
        }
    }

    public static void broadcastPacketJson(String packetJson) {
        if (packetJson == null || packetJson.isEmpty()) return;
        MeshForegroundService service = activeService.get();
        if (service != null) {
            service.meshExecutor.execute(() -> service.handleLocalOutgoingJson(packetJson));
        }
    }

    public static boolean isRadioOnline() {
        return !radioOffline;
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

    public static void emitCurrentStatusSnapshot(Context context) {
        MeshForegroundService service = activeService.get();
        if (service != null) {
            service.emitStatusToUi();
            return;
        }
        MeshBridgePlugin.emitMeshStatus(
            0,
            0,
            false,
            false,
            hasRequiredPermissions(context),
            isBluetoothEnabled(context),
            isLocationEnabled(context),
            ""
        );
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

    private final Runnable watchdogRunnable = new Runnable() {
        @Override
        public void run() {
            long now = System.currentTimeMillis();
            pruneExpiredMaps(now);

            // Clear stuck pending connection requests after 10 seconds
            Iterator<Map.Entry<String, Long>> pendingIt = pendingEndpoints.entrySet().iterator();
            while (pendingIt.hasNext()) {
                Map.Entry<String, Long> entry = pendingIt.next();
                if (now - entry.getValue() > PENDING_TIMEOUT_MS) {
                    pendingIt.remove();
                }
            }

            boolean lowBatteryMode = isLowBatteryOrPowerSave();
            if (hasRequiredPermissions(MeshForegroundService.this)) {
                startMeshEnginesIfPermitted(false);
                retryPendingDiscoveredPeers(now);
                if (connectedEndpoints.isEmpty()
                    && discoveredPeers.isEmpty()
                    && pendingEndpoints.isEmpty()
                    && isBluetoothEnabled(MeshForegroundService.this)
                    && isLocationEnabled(MeshForegroundService.this)) {
                    refreshDiscoveryCycle();
                }
            }
            emitStatusToUi();
            long nextDelay = WATCHDOG_INTERVAL_MS;
            if (lowBatteryMode) {
                nextDelay = connectedEndpoints.isEmpty()
                    ? LOW_BATT_SCAN_INTERVAL_MS
                    : LOW_BATT_CONNECTED_INTERVAL_MS;
            }
            mainHandler.postDelayed(this, nextDelay);
        }
    };

    @Override
    public void onCreate() {
        super.onCreate();
        activeService = new WeakReference<>(this);
        localEndpointName = "mc-" + Long.toHexString(new SecureRandom().nextLong());
        connectionsClient = Nearby.getConnectionsClient(this);
        audioPlayer = new NativeRadioAudioPlayer(this);
        createNotificationChannel();
        startPriorityDispatchThread();

        PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
        if (pm != null) {
            wakeLock = pm.newWakeLock(PowerManager.PARTIAL_WAKE_LOCK, "meshchat:MeshRelayWakeLock");
            wakeLock.setReferenceCounted(false);
            if (!wakeLock.isHeld()) {
                wakeLock.acquire();
            }
        }
        mainHandler.postDelayed(watchdogRunnable, WATCHDOG_INTERVAL_MS);
    }

    @Override
    public int onStartCommand(Intent intent, int flags, int startId) {
        if (!hasRequiredPermissions(this)) {
            emitStatusToUi();
            stopSelf();
            return START_NOT_STICKY;
        }

        Intent openIntent = new Intent(this, MainActivity.class);
        openIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        int pendingFlags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            pendingFlags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(this, 0, openIntent, pendingFlags);

        Notification notification = new NotificationCompat.Builder(this, CHANNEL_ID)
            .setContentTitle("mesh chat")
            .setContentText("Malla P2P activa en segundo plano")
            .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
            .setOngoing(true)
            .setSilent(true)
            .setPriority(NotificationCompat.PRIORITY_LOW)
            .setContentIntent(pendingIntent)
            .build();

        try {
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
                startForeground(
                    NOTIFICATION_ID,
                    notification,
                    ServiceInfo.FOREGROUND_SERVICE_TYPE_CONNECTED_DEVICE
                );
            } else {
                startForeground(NOTIFICATION_ID, notification);
            }
        } catch (SecurityException secEx) {
            lastMeshError = "Permisos Nearby/Bluetooth requeridos";
            emitStatusToUi();
            stopSelf();
            return START_NOT_STICKY;
        }

        mainHandler.post(() -> {
            startMeshEnginesIfPermitted(false);
            emitStatusToUi();
        });
        return START_STICKY;
    }

    @Override
    public void onDestroy() {
        running = false;
        activeService = new WeakReference<>(null);
        mainHandler.removeCallbacks(watchdogRunnable);
        if (dispatchThread != null) {
            dispatchThread.interrupt();
            dispatchThread = null;
        }
        outgoingQueue.clear();
        isAdvertising = false;
        isDiscovering = false;
        advertisingStartInFlight = false;
        discoveryStartInFlight = false;
        connectedEndpoints.clear();
        pendingEndpoints.clear();
        discoveredPeers.clear();
        seenPackets.clear();
        playedPackets.clear();
        ackedPackets.clear();
        relayCache.clear();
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

    private void resetDiscoveryAndRestart() {
        if (connectionsClient == null) return;
        try {
            connectionsClient.stopAdvertising();
            connectionsClient.stopDiscovery();
        } catch (Exception ignored) {
            // Ignore
        }
        isAdvertising = false;
        isDiscovering = false;
        advertisingStartInFlight = false;
        discoveryStartInFlight = false;
        pendingEndpoints.clear();
        lastMeshError = "";
        mainHandler.postDelayed(() -> startMeshEnginesIfPermitted(true), 250L);
    }

    private void refreshDiscoveryCycle() {
        if (connectionsClient == null || discoveryStartInFlight) return;
        try {
            connectionsClient.stopDiscovery();
        } catch (Exception ignored) {
            // Ignore stop errors
        }
        isDiscovering = false;
        mainHandler.postDelayed(this::startSilentDiscovery, 180L);
    }

    private void startMeshEnginesIfPermitted(boolean force) {
        if (connectionsClient == null || !hasRequiredPermissions(this)) {
            emitStatusToUi();
            return;
        }
        if (!isBluetoothEnabled(this)) {
            lastMeshError = "Bluetooth apagado";
            isAdvertising = false;
            isDiscovering = false;
            emitStatusToUi();
            return;
        }
        if (!isLocationEnabled(this)) {
            lastMeshError = "Ubicación del teléfono apagada";
            isAdvertising = false;
            isDiscovering = false;
            emitStatusToUi();
            return;
        }
        if (force || !isAdvertising) {
            startSilentAdvertising();
        }
        if (force || !isDiscovering) {
            startSilentDiscovery();
        }
    }

    private void startSilentAdvertising() {
        if (isAdvertising || advertisingStartInFlight || connectionsClient == null) return;
        advertisingStartInFlight = true;
        AdvertisingOptions options = new AdvertisingOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .build();
        connectionsClient
            .startAdvertising(localEndpointName, SERVICE_ID, connectionLifecycleCallback, options)
            .addOnSuccessListener(unused -> {
                advertisingStartInFlight = false;
                isAdvertising = true;
                lastMeshError = "";
                emitStatusToUi();
            })
            .addOnFailureListener(e -> {
                advertisingStartInFlight = false;
                if (e instanceof ApiException
                    && ((ApiException) e).getStatusCode() == ConnectionsStatusCodes.STATUS_ALREADY_ADVERTISING) {
                    isAdvertising = true;
                } else {
                    isAdvertising = false;
                    lastMeshError = "Publicación BLE/Wi-Fi en espera";
                }
                emitStatusToUi();
            });
    }

    private void startSilentDiscovery() {
        if (isDiscovering || discoveryStartInFlight || connectionsClient == null) return;
        discoveryStartInFlight = true;
        DiscoveryOptions options = new DiscoveryOptions.Builder()
            .setStrategy(Strategy.P2P_CLUSTER)
            .build();
        connectionsClient
            .startDiscovery(SERVICE_ID, endpointDiscoveryCallback, options)
            .addOnSuccessListener(unused -> {
                discoveryStartInFlight = false;
                isDiscovering = true;
                lastMeshError = "";
                emitStatusToUi();
            })
            .addOnFailureListener(e -> {
                discoveryStartInFlight = false;
                if (e instanceof ApiException
                    && ((ApiException) e).getStatusCode() == ConnectionsStatusCodes.STATUS_ALREADY_DISCOVERING) {
                    isDiscovering = true;
                } else {
                    isDiscovering = false;
                    lastMeshError = "Escaneo Nearby en espera";
                }
                emitStatusToUi();
            });
    }

    private void attemptConnectToPeer(String endpointId, DiscoveredPeer peer, long now) {
        if (connectionsClient == null) return;
        if (connectedEndpoints.contains(endpointId) || pendingEndpoints.containsKey(endpointId)) {
            return;
        }
        // Deterministic tie-breaker prevents simultaneous bidirectional connection collisions
        boolean weInitiate = localEndpointName.compareTo(peer.endpointName) < 0;
        boolean fallbackDue = (now - peer.firstSeenAt) >= TIEBREAK_FALLBACK_MS;
        if (!weInitiate && !fallbackDue) {
            return;
        }
        if (peer.lastAttemptAt > 0 && (now - peer.lastAttemptAt) < 3_500L) {
            return;
        }

        peer.lastAttemptAt = now;
        pendingEndpoints.put(endpointId, now);
        connectionsClient
            .requestConnection(localEndpointName, endpointId, connectionLifecycleCallback)
            .addOnFailureListener(e -> {
                pendingEndpoints.remove(endpointId);
                if (e instanceof ApiException
                    && ((ApiException) e).getStatusCode() == ConnectionsStatusCodes.STATUS_ALREADY_CONNECTED_TO_ENDPOINT) {
                    connectedEndpoints.add(endpointId);
                    emitStatusToUi();
                }
            });
    }

    private void retryPendingDiscoveredPeers(long now) {
        for (Map.Entry<String, DiscoveredPeer> entry : discoveredPeers.entrySet()) {
            String epId = entry.getKey();
            if (!connectedEndpoints.contains(epId) && !pendingEndpoints.containsKey(epId)) {
                attemptConnectToPeer(epId, entry.getValue(), now);
            }
        }
    }

    private final EndpointDiscoveryCallback endpointDiscoveryCallback = new EndpointDiscoveryCallback() {
        @Override
        public void onEndpointFound(@NonNull String endpointId, @NonNull DiscoveredEndpointInfo info) {
            if (!SERVICE_ID.equals(info.getServiceId())) return;
            long now = System.currentTimeMillis();
            DiscoveredPeer peer = discoveredPeers.get(endpointId);
            if (peer == null) {
                peer = new DiscoveredPeer(info.getEndpointName(), now);
                discoveredPeers.put(endpointId, peer);
            }
            attemptConnectToPeer(endpointId, peer, now);
            emitStatusToUi();
        }

        @Override
        public void onEndpointLost(@NonNull String endpointId) {
            discoveredPeers.remove(endpointId);
            pendingEndpoints.remove(endpointId);
            emitStatusToUi();
        }
    };

    private final ConnectionLifecycleCallback connectionLifecycleCallback = new ConnectionLifecycleCallback() {
        @Override
        public void onConnectionInitiated(@NonNull String endpointId, @NonNull ConnectionInfo connectionInfo) {
            if (connectionsClient != null) {
                pendingEndpoints.put(endpointId, System.currentTimeMillis());
                connectionsClient.acceptConnection(endpointId, payloadCallback);
            }
        }

        @Override
        public void onConnectionResult(@NonNull String endpointId, @NonNull ConnectionResolution result) {
            pendingEndpoints.remove(endpointId);
            if (result.getStatus().isSuccess()) {
                connectedEndpoints.add(endpointId);
                lastMeshError = "";
                emitStatusToUi();
                meshExecutor.execute(() -> syncCachedPacketsToNewPeer(endpointId));
            } else {
                connectedEndpoints.remove(endpointId);
                emitStatusToUi();
            }
        }

        @Override
        public void onDisconnected(@NonNull String endpointId) {
            pendingEndpoints.remove(endpointId);
            connectedEndpoints.remove(endpointId);
            emitStatusToUi();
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

    private void startPriorityDispatchThread() {
        dispatchThread = new Thread(() -> {
            while (running && !Thread.currentThread().isInterrupted()) {
                try {
                    OutgoingMeshTask task = outgoingQueue.take();
                    if (task.singleTargetEndpointId != null) {
                        sendRawJsonToSinglePeer(task.singleTargetEndpointId, task.json);
                    } else {
                        sendRawJsonToPeers(task.json, task.excludeEndpointId);
                    }
                } catch (InterruptedException e) {
                    Thread.currentThread().interrupt();
                    break;
                } catch (Exception ignored) {
                    // Keep dispatcher alive
                }
            }
        }, "mesh-qos-dispatch");
        dispatchThread.start();
    }

    private int resolveKindPriority(String kind) {
        if ("amber".equals(kind) || "ack".equals(kind)) return PRIO_AMBER_ACK;
        if ("voice".equals(kind)) return PRIO_VOICE;
        return PRIO_PHOTO;
    }

    private void enqueueBroadcast(int priority, String json, String excludeEndpointId) {
        outgoingQueue.offer(new OutgoingMeshTask(
            priority,
            outgoingSequence.incrementAndGet(),
            json,
            null,
            excludeEndpointId
        ));
    }

    private void enqueueSinglePeer(int priority, String endpointId, String json) {
        outgoingQueue.offer(new OutgoingMeshTask(
            priority,
            outgoingSequence.incrementAndGet(),
            json,
            endpointId,
            null
        ));
    }

    private void handleLocalOutgoingJson(String packetJson) {
        try {
            long now = System.currentTimeMillis();
            pruneExpiredMaps(now);
            JSONObject obj = new JSONObject(packetJson);
            String id = obj.optString("id", "");
            String kind = obj.optString("kind", "");
            int priority = resolveKindPriority(kind);
            long expiresAt = obj.optLong("expiresAt", now + 60_000L);
            if (!id.isEmpty()) {
                seenPackets.putIfAbsent(id, expiresAt);
                playedPackets.putIfAbsent(id, expiresAt);
                cachePacketForMesh(id, packetJson, priority, expiresAt);
            }
            enqueueBroadcast(priority, packetJson, null);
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

            String kind = obj.optString("kind", "");
            if ("ack".equals(kind)) {
                String ackForId = obj.optString("ackForId", "");
                String targetDeviceId = obj.optString("targetDeviceId", "");
                if (!localDeviceId.isEmpty() && localDeviceId.equals(targetDeviceId)) {
                    if (!ackForId.isEmpty() && ackedPackets.putIfAbsent(ackForId, expiresAt) == null) {
                        if (audioPlayer != null) {
                            audioPlayer.playRelayAckTick(vibrationOnly || radioOffline);
                        }
                        MeshBridgePlugin.emitPacketAck(ackForId);
                    }
                    return;
                }
                int hops = obj.optInt("hops", 1);
                if (hops < MAX_HOPS) {
                    obj.put("hops", hops + 1);
                    enqueueBroadcast(PRIO_AMBER_ACK, obj.toString(), sourceEndpointId);
                }
                return;
            }

            // Deliver immediately to JS UI if WebView is active
            MeshBridgePlugin.emitIncomingPacket(json);

            // Native background playback even when screen is off or WebView is paused
            processNativePlaybackIfEligible(obj, id, expiresAt);

            // Send lightweight encrypted-free ACK confirmation back toward origin
            String senderDeviceId = obj.optString("senderDeviceId", "");
            if (!localDeviceId.isEmpty()
                && !senderDeviceId.isEmpty()
                && !localDeviceId.equals(senderDeviceId)) {
                sendAckConfirmation(id, senderDeviceId, sourceEndpointId, now);
            }

            // Multi-hop true mesh relay with QoS priority
            int hops = obj.optInt("hops", 1);
            if (hops < MAX_HOPS) {
                obj.put("hops", hops + 1);
                JSONArray path = obj.optJSONArray("relayPath");
                if (path == null) {
                    path = new JSONArray();
                }
                if (path.length() < MAX_HOPS) {
                    path.put("Relay-" + localEndpointName.substring(Math.min(3, localEndpointName.length())));
                    obj.put("relayPath", path);
                }
                int priority = resolveKindPriority(kind);
                String relayedJson = obj.toString();
                cachePacketForMesh(id, relayedJson, priority, expiresAt);
                enqueueBroadcast(priority, relayedJson, sourceEndpointId);
            }
        } catch (Exception ignored) {
            // Ignore malformed incoming packet
        }
    }

    private void sendAckConfirmation(String packetId, String targetDeviceId, String backEndpointId, long now) {
        try {
            long expiresAt = now + 15_000L;
            String ackId = "ack-" + packetId + "-" + localDeviceId;
            seenPackets.putIfAbsent(ackId, expiresAt);
            JSONObject ack = new JSONObject();
            ack.put("id", ackId);
            ack.put("kind", "ack");
            ack.put("ackForId", packetId);
            ack.put("targetDeviceId", targetDeviceId);
            ack.put("expiresAt", expiresAt);
            ack.put("hops", 1);
            enqueueSinglePeer(PRIO_AMBER_ACK, backEndpointId, ack.toString());
        } catch (Exception ignored) {
            // Ignore ACK build failure
        }
    }

    private void cachePacketForMesh(String id, String json, int priority, long expiresAt) {
        if (relayCache.size() >= MAX_RELAY_CACHE) {
            String oldestKey = null;
            long earliest = Long.MAX_VALUE;
            for (Map.Entry<String, CachedRelayPacket> entry : relayCache.entrySet()) {
                if (entry.getValue().expiresAt < earliest) {
                    earliest = entry.getValue().expiresAt;
                    oldestKey = entry.getKey();
                }
            }
            if (oldestKey != null) {
                relayCache.remove(oldestKey);
            }
        }
        relayCache.put(id, new CachedRelayPacket(json, priority, expiresAt));
    }

    private void syncCachedPacketsToNewPeer(String endpointId) {
        if (connectionsClient == null || relayCache.isEmpty()) return;
        long now = System.currentTimeMillis();
        pruneExpiredMaps(now);
        for (CachedRelayPacket cached : relayCache.values()) {
            if (cached.expiresAt > now) {
                enqueueSinglePeer(cached.priority, endpointId, cached.json);
            }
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
            audioPlayer.triggerAmberAlert();
        } else if ("photo".equals(kind)) {
            audioPlayer.triggerAmberBuzzOnly();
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

    private void sendRawJsonToSinglePeer(String endpointId, String json) {
        if (connectionsClient == null || !connectedEndpoints.contains(endpointId)) {
            return;
        }
        byte[] bytes = json.getBytes(StandardCharsets.UTF_8);
        if (bytes.length <= MAX_BYTES_PAYLOAD) {
            connectionsClient.sendPayload(endpointId, Payload.fromBytes(bytes));
        } else {
            connectionsClient.sendPayload(endpointId, Payload.fromStream(new ByteArrayInputStream(bytes)));
        }
    }

    private void emitStatusToUi() {
        MeshBridgePlugin.emitMeshStatus(
            connectedEndpoints.size(),
            discoveredPeers.size(),
            isAdvertising,
            isDiscovering,
            hasRequiredPermissions(this),
            isBluetoothEnabled(this),
            isLocationEnabled(this),
            lastMeshError
        );
    }

    private static boolean isBluetoothEnabled(Context context) {
        try {
            BluetoothManager bm = (BluetoothManager) context.getSystemService(Context.BLUETOOTH_SERVICE);
            BluetoothAdapter adapter = bm != null ? bm.getAdapter() : BluetoothAdapter.getDefaultAdapter();
            return adapter != null && adapter.isEnabled();
        } catch (Exception ignored) {
            return true;
        }
    }

    private static boolean isLocationEnabled(Context context) {
        try {
            LocationManager lm = (LocationManager) context.getSystemService(Context.LOCATION_SERVICE);
            if (lm == null) return true;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
                return lm.isLocationEnabled();
            }
            return lm.isProviderEnabled(LocationManager.GPS_PROVIDER)
                || lm.isProviderEnabled(LocationManager.NETWORK_PROVIDER);
        } catch (Exception ignored) {
            return true;
        }
    }

    private boolean isLowBatteryOrPowerSave() {
        try {
            PowerManager pm = (PowerManager) getSystemService(POWER_SERVICE);
            if (pm != null && pm.isPowerSaveMode()) {
                return true;
            }
            Intent status = registerReceiver(null, new IntentFilter(Intent.ACTION_BATTERY_CHANGED));
            if (status != null) {
                int plugged = status.getIntExtra(BatteryManager.EXTRA_PLUGGED, 0);
                if (plugged != 0) return false;
                int level = status.getIntExtra(BatteryManager.EXTRA_LEVEL, -1);
                int scale = status.getIntExtra(BatteryManager.EXTRA_SCALE, 100);
                if (level >= 0 && scale > 0) {
                    int pct = (level * 100) / scale;
                    return pct <= 20;
                }
            }
        } catch (Exception ignored) {
            // Default to normal cadence
        }
        return false;
    }

    private void pruneExpiredMaps(long now) {
        pruneMap(seenPackets, now);
        pruneMap(playedPackets, now);
        pruneMap(ackedPackets, now);
        if (!relayCache.isEmpty()) {
            Iterator<Map.Entry<String, CachedRelayPacket>> it = relayCache.entrySet().iterator();
            while (it.hasNext()) {
                if (it.next().getValue().expiresAt <= now) {
                    it.remove();
                }
            }
        }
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
            channel.setDescription("Mantiene la malla P2P y el radio activos en segundo plano");
            channel.setSound(null, null);
            channel.enableVibration(false);
            NotificationManager manager = getSystemService(NotificationManager.class);
            if (manager != null) {
                manager.createNotificationChannel(channel);
            }
        }
    }
}

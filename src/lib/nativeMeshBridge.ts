import {Capacitor, registerPlugin, type PluginListenerHandle} from '@capacitor/core';
import type {BandId, MeshPacket, PrivateBandConfig} from './bands';

interface MeshBridgePlugin {
  startForegroundMesh(): Promise<void>;
  getMeshStatus(): Promise<Partial<NativeMeshStatus>>;
  reconnectNativeMesh(): Promise<void>;
  broadcastMeshPacket(options: {packetJson: string}): Promise<void>;
  syncRadioState(options: {
    deviceId: string;
    bandId: string;
    vibrationOnly: boolean;
    radioOffline: boolean;
    privateBandsJson: string;
  }): Promise<void>;
  playNativeVoiceClip(options: {packetId: string; base64: string}): Promise<void>;
  stopNativePlayback(): Promise<void>;
  startGnssTracking(): Promise<void>;
  stopGnssTracking(): Promise<void>;
  requestRadioAudioFocus(): Promise<void>;
  abandonRadioAudioFocus(): Promise<void>;
  shareApkSpore(): Promise<{ok: boolean; error?: string}>;
  addListener(
    eventName: 'meshPacket',
    listenerFunc: (data: {packetJson?: string}) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'meshStatus',
    listenerFunc: (data: Partial<NativeMeshStatus>) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'nativePlaybackState',
    listenerFunc: (data: {packetId?: string; playing?: boolean}) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'gnssFix',
    listenerFunc: (data: NativeGnssFix) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'gnssSatellites',
    listenerFunc: (data: NativeGnssSatellites) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'compassHeading',
    listenerFunc: (data: {headingDeg?: number}) => void
  ): Promise<PluginListenerHandle>;
}

export interface NativeMeshStatus {
  connectedPeers: number;
  discoveredPeers: number;
  isAdvertising: boolean;
  isDiscovering: boolean;
  permissionsGranted: boolean;
  bluetoothEnabled: boolean;
  locationEnabled: boolean;
  lastError: string;
}

export interface NativeGnssFix {
  lat: number;
  lon: number;
  alt?: number;
  accuracy?: number;
  speed?: number;
  bearing?: number;
  time?: number;
}

export interface NativeGnssSatellites {
  providerEnabled?: boolean;
  permissionMissing?: boolean;
  total?: number;
  used?: number;
  gps?: number;
  glonass?: number;
  galileo?: number;
  beidou?: number;
  gpsVis?: number;
  glonassVis?: number;
  galileoVis?: number;
  beidouVis?: number;
}

const MeshBridge = Capacitor.isNativePlatform()
  ? registerPlugin<MeshBridgePlugin>('MeshBridge')
  : null;

export function isNativeAndroidApp(): boolean {
  return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
}

export async function ensureNativeMeshForegroundService(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.startForegroundMesh();
  } catch {
    // Ignore if foreground service permission is pending
  }
}

function normalizeMeshStatus(data: Partial<NativeMeshStatus>): NativeMeshStatus {
  return {
    connectedPeers: typeof data.connectedPeers === 'number' ? data.connectedPeers : 0,
    discoveredPeers: typeof data.discoveredPeers === 'number' ? data.discoveredPeers : 0,
    isAdvertising: Boolean(data.isAdvertising),
    isDiscovering: Boolean(data.isDiscovering),
    permissionsGranted: Boolean(data.permissionsGranted),
    bluetoothEnabled: data.bluetoothEnabled !== false,
    locationEnabled: data.locationEnabled !== false,
    lastError: typeof data.lastError === 'string' ? data.lastError : '',
  };
}

export async function requestNativeMeshStatus(): Promise<NativeMeshStatus | null> {
  if (!MeshBridge) return null;
  try {
    const data = await MeshBridge.getMeshStatus();
    if (!data || typeof data.permissionsGranted !== 'boolean') return null;
    return normalizeMeshStatus(data);
  } catch {
    return null;
  }
}

export async function reconnectNativeMesh(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.reconnectNativeMesh();
  } catch {
    // Ignore reconnect error
  }
}

export function subscribeNativeMeshStatus(
  onStatus: (status: NativeMeshStatus) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('meshStatus', (data) => {
    if (!data) return;
    onStatus(normalizeMeshStatus(data));
  })
    .then((h) => {
      if (cancelled) {
        void h.remove();
      } else {
        handle = h;
        void requestNativeMeshStatus().then((snap) => {
          if (!cancelled && snap) {
            onStatus(snap);
          }
        });
      }
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    if (handle) {
      void handle.remove();
      handle = null;
    }
  };
}

export async function syncNativeRadioState(state: {
  deviceId: string;
  bandId: BandId;
  vibrationOnly: boolean;
  radioOffline: boolean;
  privateBands: PrivateBandConfig[];
}): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.syncRadioState({
      deviceId: state.deviceId,
      bandId: state.bandId,
      vibrationOnly: state.vibrationOnly,
      radioOffline: state.radioOffline,
      privateBandsJson: JSON.stringify(
        state.privateBands.map((p) => ({
          bandId: p.bandId,
          shortName: p.shortName,
          password: p.password,
        }))
      ),
    });
  } catch {
    // Ignore sync error
  }
}

export async function playNativeVoiceClip(packetId: string, base64: string): Promise<void> {
  if (!MeshBridge || !base64) return;
  try {
    await MeshBridge.playNativeVoiceClip({packetId, base64});
  } catch {
    // Ignore playback error
  }
}

export async function stopNativeAudioPlayback(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.stopNativePlayback();
  } catch {
    // Ignore stop error
  }
}

export async function broadcastNativeMeshPacket(packet: MeshPacket): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.broadcastMeshPacket({packetJson: JSON.stringify(packet)});
  } catch {
    // Ignore native broadcast error
  }
}

export function subscribeNativeMeshPackets(
  onPacket: (packet: MeshPacket) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('meshPacket', (data) => {
    if (!data?.packetJson) return;
    try {
      const parsed = JSON.parse(data.packetJson) as MeshPacket;
      if (parsed && typeof parsed.id === 'string') {
        onPacket(parsed);
      }
    } catch {
      // Ignore malformed JSON packet
    }
  })
    .then((h) => {
      if (cancelled) {
        void h.remove();
      } else {
        handle = h;
      }
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    if (handle) {
      void handle.remove();
      handle = null;
    }
  };
}

export function subscribeNativePlaybackState(
  onState: (packetId: string, playing: boolean) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('nativePlaybackState', (data) => {
    if (data?.packetId) {
      onState(data.packetId, Boolean(data.playing));
    }
  })
    .then((h) => {
      if (cancelled) {
        void h.remove();
      } else {
        handle = h;
      }
    })
    .catch(() => {});

  return () => {
    cancelled = true;
    if (handle) {
      void handle.remove();
      handle = null;
    }
  };
}

export async function requestNativeAudioFocus(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.requestRadioAudioFocus();
  } catch {
    // Ignore
  }
}

export async function abandonNativeAudioFocus(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.abandonRadioAudioFocus();
  } catch {
    // Ignore
  }
}

export async function shareInstalledApkViaNativeBridge(): Promise<{
  handled: boolean;
  ok: boolean;
  error?: string;
}> {
  if (!MeshBridge) {
    return {handled: false, ok: false};
  }
  try {
    const res = await MeshBridge.shareApkSpore();
    return {handled: true, ok: Boolean(res?.ok), error: res?.error};
  } catch {
    return {handled: false, ok: false};
  }
}

export async function startNativeGnssTracking(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.startGnssTracking();
  } catch {
    // Ignore GNSS start error
  }
}

export async function stopNativeGnssTracking(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.stopGnssTracking();
  } catch {
    // Ignore GNSS stop error
  }
}

export function subscribeNativeGnssEvents(handlers: {
  onFix: (fix: NativeGnssFix) => void;
  onSatellites: (sats: NativeGnssSatellites) => void;
  onHeading: (headingDeg: number) => void;
}): () => void {
  if (!MeshBridge) return () => {};

  const handles: PluginListenerHandle[] = [];
  let cancelled = false;

  const register = (
    promise: Promise<PluginListenerHandle>,
  ) => {
    promise
      .then((h) => {
        if (cancelled) {
          void h.remove();
        } else {
          handles.push(h);
        }
      })
      .catch(() => {});
  };

  register(
    MeshBridge.addListener('gnssFix', (data) => {
      if (typeof data?.lat === 'number' && typeof data?.lon === 'number') {
        handlers.onFix(data);
      }
    })
  );

  register(
    MeshBridge.addListener('gnssSatellites', (data) => {
      if (data) handlers.onSatellites(data);
    })
  );

  register(
    MeshBridge.addListener('compassHeading', (data) => {
      if (typeof data?.headingDeg === 'number') {
        handlers.onHeading(data.headingDeg);
      }
    })
  );

  return () => {
    cancelled = true;
    for (const h of handles) {
      void h.remove();
    }
    handles.length = 0;
  };
}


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
  startNativeVoiceRecording(): Promise<{
    ok: boolean;
    fallbackWeb?: boolean;
    error?: string;
  }>;
  stopNativeVoiceRecording(): Promise<{
    ok: boolean;
    tooShort?: boolean;
    base64?: string;
    mimeType?: string;
    durationMs?: number;
    error?: string;
  }>;
  cancelNativeVoiceRecording(): Promise<void>;
  startNativeNavigation(): Promise<void>;
  stopNativeNavigation(): Promise<void>;
  requestRadioAudioFocus(): Promise<void>;
  abandonRadioAudioFocus(): Promise<void>;
  shareApkSpore(): Promise<{ok: boolean; error?: string}>;
  shareGpxFile(options: {fileName: string; content: string}): Promise<{ok: boolean; error?: string}>;
  getAppVersionInfo(): Promise<{versionName?: string; versionCode?: number; packageName?: string}>;
  downloadAndInstallApk(options: {apkUrl: string}): Promise<{
    ok: boolean;
    needsInstallPermission?: boolean;
    error?: string;
  }>;
  toggleSosFlashlight(options: {enabled: boolean}): Promise<{active: boolean; hardwareTorch: boolean}>;
  transmitMorseFlashlight(options: {timings: number[]; loop: boolean}): Promise<{
    active: boolean;
    hardwareTorch: boolean;
  }>;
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
    eventName: 'nativePlaybackFallback',
    listenerFunc: (data: {packetId?: string; base64?: string}) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'nativeMicLevel',
    listenerFunc: (data: {level?: number}) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'hardwarePtt',
    listenerFunc: (data: {pressed?: boolean}) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'meshAck',
    listenerFunc: (data: {packetId?: string}) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'navTelemetry',
    listenerFunc: (data: Partial<NativeNavTelemetry>) => void
  ): Promise<PluginListenerHandle>;
  addListener(
    eventName: 'apkUpdateProgress',
    listenerFunc: (data: {percent?: number; downloadedBytes?: number; totalBytes?: number}) => void
  ): Promise<PluginListenerHandle>;
}

export interface NativeNavTelemetry {
  hasFix: boolean;
  lat: number;
  lng: number;
  accuracyM: number;
  altitudeM: number;
  hasBarometer: boolean;
  hasHeading: boolean;
  headingDeg: number;
  speedMps: number;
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
  cachedPackets: number;
  radioOffline: boolean;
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
    cachedPackets: typeof data.cachedPackets === 'number' ? data.cachedPackets : 0,
    radioOffline: Boolean(data.radioOffline),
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

export async function startNativeVoiceRecordingViaBridge(): Promise<{
  handled: boolean;
  ok: boolean;
  fallbackWeb?: boolean;
  error?: string;
}> {
  if (!MeshBridge) {
    return {handled: false, ok: false, fallbackWeb: true};
  }
  try {
    const res = await MeshBridge.startNativeVoiceRecording();
    return {
      handled: true,
      ok: Boolean(res?.ok),
      fallbackWeb: Boolean(res?.fallbackWeb),
      error: res?.error,
    };
  } catch (err) {
    return {
      handled: false,
      ok: false,
      fallbackWeb: true,
      error: err instanceof Error ? err.message : 'Native mic error',
    };
  }
}

export async function stopNativeVoiceRecordingViaBridge(): Promise<{
  handled: boolean;
  ok: boolean;
  tooShort?: boolean;
  base64?: string;
  mimeType?: string;
  durationMs?: number;
  error?: string;
}> {
  if (!MeshBridge) {
    return {handled: false, ok: false};
  }
  try {
    const res = await MeshBridge.stopNativeVoiceRecording();
    return {
      handled: true,
      ok: Boolean(res?.ok),
      tooShort: Boolean(res?.tooShort),
      base64: res?.base64,
      mimeType: res?.mimeType,
      durationMs: res?.durationMs,
      error: res?.error,
    };
  } catch {
    return {handled: false, ok: false};
  }
}

export async function cancelNativeVoiceRecordingViaBridge(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.cancelNativeVoiceRecording();
  } catch {
    // Ignore cancel error
  }
}

export function subscribeNativeMicLevel(
  onLevel: (level: number) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('nativeMicLevel', (data) => {
    if (typeof data?.level === 'number') {
      onLevel(data.level);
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

export function subscribeNativePlaybackFallback(
  onFallback: (packetId: string, base64: string) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('nativePlaybackFallback', (data) => {
    if (data?.packetId && data?.base64) {
      onFallback(data.packetId, data.base64);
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

export function subscribeNativeHardwarePtt(
  onPtt: (pressed: boolean) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('hardwarePtt', (data) => {
    if (typeof data?.pressed === 'boolean') {
      onPtt(data.pressed);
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

export function subscribeNativePacketAck(
  onAck: (packetId: string) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('meshAck', (data) => {
    if (data?.packetId) {
      onAck(data.packetId);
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

export async function startNativeNavigationViaBridge(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.startNativeNavigation();
  } catch {
    // Ignore native navigation error
  }
}

export async function stopNativeNavigationViaBridge(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.stopNativeNavigation();
  } catch {
    // Ignore stop error
  }
}

export function subscribeNativeNavTelemetry(
  onTelemetry: (data: NativeNavTelemetry) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('navTelemetry', (data) => {
    if (!data) return;
    onTelemetry({
      hasFix: Boolean(data.hasFix),
      lat: typeof data.lat === 'number' ? data.lat : 0,
      lng: typeof data.lng === 'number' ? data.lng : 0,
      accuracyM: typeof data.accuracyM === 'number' ? data.accuracyM : 999,
      altitudeM: typeof data.altitudeM === 'number' ? data.altitudeM : 0,
      hasBarometer: Boolean(data.hasBarometer),
      hasHeading: Boolean(data.hasHeading),
      headingDeg: typeof data.headingDeg === 'number' ? data.headingDeg : 0,
      speedMps: typeof data.speedMps === 'number' ? data.speedMps : 0,
    });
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

export async function shareGpxViaBridge(
  fileName: string,
  content: string
): Promise<{handled: boolean; ok: boolean; error?: string}> {
  if (!MeshBridge) {
    return {handled: false, ok: false};
  }
  try {
    const res = await MeshBridge.shareGpxFile({fileName, content});
    return {handled: true, ok: Boolean(res?.ok), error: res?.error};
  } catch {
    return {handled: false, ok: false};
  }
}

export async function toggleSosTorchViaBridge(
  enabled: boolean
): Promise<{handled: boolean; active: boolean; hardwareTorch: boolean}> {
  if (!MeshBridge) {
    return {handled: false, active: false, hardwareTorch: false};
  }
  try {
    const res = await MeshBridge.toggleSosFlashlight({enabled});
    return {
      handled: true,
      active: Boolean(res?.active),
      hardwareTorch: Boolean(res?.hardwareTorch),
    };
  } catch {
    return {handled: false, active: false, hardwareTorch: false};
  }
}

export async function startNativeMorseTorchViaBridge(
  timings: number[],
  loop: boolean
): Promise<{handled: boolean; active: boolean; hardwareTorch: boolean}> {
  if (!MeshBridge) {
    return {handled: false, active: false, hardwareTorch: false};
  }
  try {
    const res = await MeshBridge.transmitMorseFlashlight({timings, loop});
    return {
      handled: true,
      active: Boolean(res?.active),
      hardwareTorch: Boolean(res?.hardwareTorch),
    };
  } catch {
    return {handled: false, active: false, hardwareTorch: false};
  }
}

export async function stopNativeMorseTorchViaBridge(): Promise<void> {
  if (!MeshBridge) return;
  try {
    await MeshBridge.transmitMorseFlashlight({timings: [], loop: false});
  } catch {
    // Ignore stop torch error
  }
}

export async function getNativeAppVersionInfo(): Promise<{
  versionName: string;
  versionCode: number;
  packageName: string;
} | null> {
  if (!MeshBridge) return null;
  try {
    const info = await MeshBridge.getAppVersionInfo();
    return {
      versionName: typeof info?.versionName === 'string' ? info.versionName : '1.0',
      versionCode: typeof info?.versionCode === 'number' ? info.versionCode : 1,
      packageName: typeof info?.packageName === 'string' ? info.packageName : 'com.bygrind.meshchat',
    };
  } catch {
    return null;
  }
}

export async function downloadAndInstallApkViaBridge(apkUrl: string): Promise<{
  handled: boolean;
  ok: boolean;
  needsInstallPermission?: boolean;
  error?: string;
}> {
  if (!MeshBridge) {
    return {handled: false, ok: false};
  }
  try {
    const res = await MeshBridge.downloadAndInstallApk({apkUrl});
    return {
      handled: true,
      ok: Boolean(res?.ok),
      needsInstallPermission: Boolean(res?.needsInstallPermission),
      error: res?.error,
    };
  } catch (err) {
    return {
      handled: true,
      ok: false,
      error: err instanceof Error ? err.message : 'Error descargando APK',
    };
  }
}

export function subscribeApkUpdateProgress(
  onProgress: (percent: number, downloadedBytes: number, totalBytes: number) => void
): () => void {
  if (!MeshBridge) return () => {};

  let handle: PluginListenerHandle | null = null;
  let cancelled = false;

  MeshBridge.addListener('apkUpdateProgress', (data) => {
    if (!data) return;
    onProgress(
      typeof data.percent === 'number' ? data.percent : 0,
      typeof data.downloadedBytes === 'number' ? data.downloadedBytes : 0,
      typeof data.totalBytes === 'number' ? data.totalBytes : 0
    );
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

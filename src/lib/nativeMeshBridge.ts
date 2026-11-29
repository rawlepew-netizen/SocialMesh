import {Capacitor, registerPlugin, type PluginListenerHandle} from '@capacitor/core';
import type {MeshPacket} from './bands';

interface MeshBridgePlugin {
  startForegroundMesh(): Promise<void>;
  broadcastMeshPacket(options: {packetJson: string}): Promise<void>;
  requestRadioAudioFocus(): Promise<void>;
  abandonRadioAudioFocus(): Promise<void>;
  shareApkSpore(): Promise<{ok: boolean; error?: string}>;
  addListener(
    eventName: 'meshPacket',
    listenerFunc: (data: {packetJson?: string}) => void
  ): Promise<PluginListenerHandle>;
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

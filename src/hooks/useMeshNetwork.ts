import {useCallback, useEffect, useRef, useState} from 'react';
import {
  generateColorObjectCallsign,
  getBandSpec,
  isPrivateBandId,
  type BandId,
  type MeshPacket,
  type PacketKind,
  type PrivateBandConfig,
  type PrivateBandId,
  type SharedWaypointPayload,
} from '../lib/bands';
import {
  computePrivateBandId,
  decodePrivateInviteHash,
  decryptPacketForBand,
  encryptPayloadForBand,
  getOrCreateDeviceId,
} from '../lib/crypto';
import {
  enqueueBase64Audio,
  playAmberBuzzTone,
  speakTextTTS,
  stopActiveAudioPlayback,
  triggerVibrationOnlyPulse,
  unlockRadioAudio,
} from '../lib/audioRadio';
import {
  broadcastNativeMeshPacket,
  ensureNativeMeshForegroundService,
  isNativeAndroidApp,
  playNativeVoiceClip,
  reconnectNativeMesh,
  requestNativeMeshStatus,
  stopNativeAudioPlayback,
  subscribeNativeMeshPackets,
  subscribeNativeMeshStatus,
  subscribeNativePlaybackState,
  syncNativeRadioState,
  type NativeMeshStatus,
} from '../lib/nativeMeshBridge';

export interface DecodedMessage {
  packet: MeshPacket;
  text?: string;
  mediaBase64?: string;
  mimeType?: string;
  waypoint?: SharedWaypointPayload;
  decryptionFailed?: boolean;
}

const VALID_WP_ICONS = new Set(['pin', 'camp', 'water', 'peak', 'alert']);
function parseSharedWaypoint(raw: unknown): SharedWaypointPayload | undefined {
  if (!raw || typeof raw !== 'object') return undefined;
  const obj = raw as Record<string, unknown>;
  if (
    typeof obj.name !== 'string' ||
    typeof obj.lat !== 'number' ||
    typeof obj.lon !== 'number' ||
    !Number.isFinite(obj.lat) ||
    !Number.isFinite(obj.lon)
  ) {
    return undefined;
  }
  const icon =
    typeof obj.icon === 'string' && VALID_WP_ICONS.has(obj.icon)
      ? (obj.icon as SharedWaypointPayload['icon'])
      : 'pin';
  return {
    name: obj.name.trim().slice(0, 28) || 'Waypoint',
    lat: obj.lat,
    lon: obj.lon,
    alt: typeof obj.alt === 'number' && Number.isFinite(obj.alt) ? obj.alt : undefined,
    icon,
    accuracy:
      typeof obj.accuracy === 'number' && Number.isFinite(obj.accuracy) ? obj.accuracy : undefined,
  };
}

const CALLSIGN_PREF_KEY = 'mesh_chat_callsign_pref_v1';
const PRIVATE_BANDS_CACHE_KEY = 'mesh_chat_priv_bands_v1';

function loadCachedPrivateBands(): PrivateBandConfig[] {
  try {
    const raw = localStorage.getItem(PRIVATE_BANDS_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (x): x is PrivateBandConfig =>
        Boolean(x) &&
        typeof x === 'object' &&
        typeof (x as PrivateBandConfig).bandId === 'string' &&
        isPrivateBandId((x as PrivateBandConfig).bandId) &&
        typeof (x as PrivateBandConfig).shortName === 'string' &&
        typeof (x as PrivateBandConfig).password === 'string'
    );
  } catch {
    return [];
  }
}

function saveCachedPrivateBands(list: PrivateBandConfig[]): void {
  try {
    if (list.length === 0) {
      localStorage.removeItem(PRIVATE_BANDS_CACHE_KEY);
    } else {
      localStorage.setItem(PRIVATE_BANDS_CACHE_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore storage error
  }
}

export function useMeshNetwork(initialBand: BandId = 'public') {
  const [baseDeviceId] = useState<string>(() => getOrCreateDeviceId());
  const [deviceId, setDeviceId] = useState<string>(baseDeviceId);
  const [callsign, setCallsign] = useState<string>(() => {
    try {
      const saved = localStorage.getItem(CALLSIGN_PREF_KEY);
      if (saved && saved.trim().length >= 2) return saved.trim();
    } catch {
      // Ignore storage error
    }
    return generateColorObjectCallsign(new Set(), baseDeviceId);
  });

  const [privateBands, setPrivateBands] = useState<PrivateBandConfig[]>(() =>
    loadCachedPrivateBands()
  );
  const [bandId, setBandId] = useState<BandId>(initialBand);
  const [isRadioOffline, setIsRadioOffline] = useState(false);
  const [isVibrationOnly, setIsVibrationOnly] = useState(false);
  const [connectionState, setConnectionState] = useState<'connected' | 'connecting' | 'offline'>('connecting');
  const [nativeMeshStatus, setNativeMeshStatus] = useState<NativeMeshStatus | null>(null);
  const [rawPackets, setRawPackets] = useState<MeshPacket[]>([]);
  const [decodedMessages, setDecodedMessages] = useState<DecodedMessage[]>([]);
  const [activePush, setActivePush] = useState<DecodedMessage | null>(null);
  const [playingPacketId, setPlayingPacketId] = useState<string | null>(null);
  const [audioAutoplayBlocked, setAudioAutoplayBlocked] = useState(false);
  const [renameFeedback, setRenameFeedback] = useState<{ok: boolean; message: string} | null>(null);

  const wsRef = useRef<WebSocket | null>(null);
  const bcRef = useRef<BroadcastChannel | null>(null);
  const playedIdsRef = useRef<Set<string>>(new Set());
  const consumedPushIdsRef = useRef<Set<string>>(new Set());
  const pushQueueRef = useRef<DecodedMessage[]>([]);
  const wakeLockRef = useRef<{release: () => Promise<void>} | null>(null);

  const isVibrationOnlyRef = useRef(isVibrationOnly);
  const isOfflineRef = useRef(isRadioOffline);
  const bandIdRef = useRef(bandId);
  const callsignRef = useRef(callsign);
  const deviceIdRef = useRef(deviceId);
  const privateBandsRef = useRef(privateBands);

  useEffect(() => {
    privateBandsRef.current = privateBands;
    saveCachedPrivateBands(privateBands);
  }, [privateBands]);

  useEffect(() => {
    isVibrationOnlyRef.current = isVibrationOnly;
    if (isVibrationOnly) {
      stopActiveAudioPlayback();
      void stopNativeAudioPlayback();
      setPlayingPacketId(null);
    }
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({type: 'node:state', muted: isVibrationOnly}));
    }
  }, [isVibrationOnly]);

  useEffect(() => {
    isOfflineRef.current = isRadioOffline;
    if (isRadioOffline) {
      stopActiveAudioPlayback();
      void stopNativeAudioPlayback();
      setPlayingPacketId(null);
    }
  }, [isRadioOffline]);

  useEffect(() => {
    void syncNativeRadioState({
      deviceId,
      bandId,
      vibrationOnly: isVibrationOnly,
      radioOffline: isRadioOffline,
      privateBands,
    });
  }, [deviceId, bandId, isVibrationOnly, isRadioOffline, privateBands]);

  useEffect(() => {
    bandIdRef.current = bandId;
    if (wsRef.current?.readyState === WebSocket.OPEN) {
      wsRef.current.send(JSON.stringify({type: 'node:band', bandId}));
    }
  }, [bandId]);

  useEffect(() => {
    callsignRef.current = callsign;
  }, [callsign]);

  useEffect(() => {
    deviceIdRef.current = deviceId;
  }, [deviceId]);

  const registerPrivateBand = useCallback(
    async (shortName: string, password: string): Promise<PrivateBandConfig> => {
      const cleanName = shortName.trim().slice(0, 16);
      const privId = await computePrivateBandId(cleanName, password);
      const config: PrivateBandConfig = {
        bandId: privId,
        shortName: cleanName,
        password,
        createdAt: Date.now(),
      };

      setPrivateBands((prev) => {
        const next = [config, ...prev.filter((p) => p.bandId !== privId)];
        privateBandsRef.current = next;
        saveCachedPrivateBands(next);
        return next;
      });
      setBandId(privId);
      return config;
    },
    []
  );

  const wipePacketById = useCallback((packetId: string) => {
    setRawPackets((prev) => prev.filter((p) => p.id !== packetId));
  }, []);

  const enqueuePushOverlay = useCallback((msg: DecodedMessage) => {
    const id = msg.packet.id;
    if (consumedPushIdsRef.current.has(id)) return;
    setActivePush((current) => {
      if (!current) {
        return msg;
      }
      if (current.packet.id !== id && !pushQueueRef.current.some((q) => q.packet.id === id)) {
        pushQueueRef.current.push(msg);
      }
      return current;
    });
  }, []);

  const dismissActivePush = useCallback(
    (packetId: string) => {
      consumedPushIdsRef.current.add(packetId);
      pushQueueRef.current = pushQueueRef.current.filter((q) => q.packet.id !== packetId);
      wipePacketById(packetId);
      setActivePush((current) => {
        if (current && current.packet.id !== packetId) {
          return current;
        }
        return pushQueueRef.current.shift() ?? null;
      });
    },
    [wipePacketById]
  );

  const leaveAndForgetPrivateBand = useCallback((privBandId: PrivateBandId) => {
    setPrivateBands((prev) => {
      const next = prev.filter((p) => p.bandId !== privBandId);
      privateBandsRef.current = next;
      saveCachedPrivateBands(next);
      return next;
    });
    setRawPackets((prev) => prev.filter((p) => p.bandId !== privBandId));
    pushQueueRef.current = pushQueueRef.current.filter((q) => q.packet.bandId !== privBandId);
    setActivePush((prev) =>
      prev && prev.packet.bandId === privBandId ? pushQueueRef.current.shift() ?? null : prev
    );
    setBandId((cur) => (cur === privBandId ? 'public' : cur));
  }, []);

  // Auto-join private band if opened via QR code (#priv=...)
  useEffect(() => {
    if (typeof window === 'undefined') return;
    const invite = decodePrivateInviteHash(window.location.hash);
    if (!invite) return;

    window.history.replaceState(null, '', window.location.pathname + window.location.search);
    void registerPrivateBand(invite.shortName, invite.password);
  }, [registerPrivateBand]);

  // Permanent background Wake Lock management (mesh always active)
  useEffect(() => {
    let active = true;
    async function syncWakeLock() {
      if ('wakeLock' in navigator && document.visibilityState === 'visible') {
        try {
          const wl = await (navigator as unknown as {
            wakeLock: {request: (t: 'screen') => Promise<{release: () => Promise<void>}>};
          }).wakeLock.request('screen');
          if (active) {
            wakeLockRef.current = wl;
          } else {
            wl.release().catch(() => {});
          }
        } catch {
          // Wake lock optional on restricted contexts
        }
      }
    }

    syncWakeLock();
    const onVisibility = () => {
      if (document.visibilityState === 'visible') {
        syncWakeLock();
      }
    };
    document.addEventListener('visibilitychange', onVisibility);
    return () => {
      active = false;
      document.removeEventListener('visibilitychange', onVisibility);
      wakeLockRef.current?.release().catch(() => {});
      wakeLockRef.current = null;
    };
  }, []);

  // 1-second timer to purge expired ephemeral packets from RAM silently
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setRawPackets((prev) => {
        const filtered = prev.filter((p) => p.expiresAt > now);
        return filtered.length === prev.length ? prev : filtered;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleIncomingPacket = useCallback(
    async (packet: MeshPacket, fromNativeP2P = false) => {
      if (packet.expiresAt <= Date.now()) return;
      if (consumedPushIdsRef.current.has(packet.id)) return;

      const isFromSelf = packet.senderDeviceId === deviceIdRef.current;

      // Never keep sent Amber/Photo pushes around for re-opening
      if (packet.kind === 'voice') {
        setRawPackets((prev) => {
          if (prev.some((p) => p.id === packet.id)) return prev;
          return [...prev, packet].sort((a, b) => a.createdAt - b.createdAt);
        });
      }

      if (isFromSelf && packet.kind === 'voice') {
        setTimeout(() => wipePacketById(packet.id), 4500);
      }

      // If user is in Offline Mode (passive node only), do not play audio or trigger UI alerts
      if (isOfflineRef.current) return;

      // Only decode & alert if tuned to this packet's band
      if (packet.bandId !== bandIdRef.current) return;

      const alreadyPlayed = playedIdsRef.current.has(packet.id);
      if (alreadyPlayed) return;
      playedIdsRef.current.add(packet.id);

      const nativeAlreadyHandlesAudio = fromNativeP2P && isNativeAndroidApp();
      const decryptedText = await decryptPacketForBand(
        bandIdRef.current,
        packet,
        privateBandsRef.current
      );
      if (!decryptedText) return;

      let parsed: {text?: string; base64?: string; mimeType?: string; waypoint?: unknown} = {};
      try {
        parsed = JSON.parse(decryptedText);
      } catch {
        parsed = {text: decryptedText};
      }

      const decoded: DecodedMessage = {
        packet,
        text: parsed.text,
        mediaBase64: parsed.base64,
        mimeType: parsed.mimeType || packet.mimeType,
        waypoint: parseSharedWaypoint(parsed.waypoint),
      };

      const band = getBandSpec(packet.bandId, privateBandsRef.current);

      if (packet.kind === 'amber') {
        if (!isFromSelf) {
          enqueuePushOverlay(decoded);
          if (!nativeAlreadyHandlesAudio) {
            // Amber alerts break through even in Vibration-Only silent mode
            playAmberBuzzTone(false);
            triggerVibrationOnlyPulse(true);
            if (parsed.text) {
              setTimeout(() => {
                speakTextTTS(`Alerta de ${packet.senderCallsign}: ${parsed.text}`);
              }, 520);
            }
          }
        }
      } else if (packet.kind === 'photo') {
        if (!isFromSelf) {
          enqueuePushOverlay(decoded);
        }
      } else if (packet.kind === 'voice' && parsed.base64 && !isFromSelf && !nativeAlreadyHandlesAudio) {
        if (!isVibrationOnlyRef.current) {
          if (isNativeAndroidApp()) {
            void playNativeVoiceClip(packet.id, parsed.base64);
          } else {
            enqueueBase64Audio(
              parsed.base64,
              decoded.mimeType || 'audio/webm',
              {
                senderCallsign: packet.senderCallsign,
                bandLabel: `${band.name} (${band.frequency})`,
              },
              () => setPlayingPacketId(packet.id),
              () => {
                setPlayingPacketId((cur) => (cur === packet.id ? null : cur));
                wipePacketById(packet.id);
              },
              () => setAudioAutoplayBlocked(true)
            );
          }
        } else {
          // Vibration-only silent mode: no radio voice playback, only tactile vibration, burn once
          triggerVibrationOnlyPulse(false);
          setTimeout(() => wipePacketById(packet.id), 4500);
        }
      }
    },
    [enqueuePushOverlay, wipePacketById]
  );

  // Re-decode visible band packets whenever rawPackets, privateBands, or tuned bandId changes
  useEffect(() => {
    let cancelled = false;
    async function decodeBandMessages() {
      const now = Date.now();
      const bandPackets = rawPackets.filter(
        (p) => p.bandId === bandId && p.expiresAt > now
      );
      const results: DecodedMessage[] = [];
      for (const pkt of bandPackets) {
        const plain = await decryptPacketForBand(bandId, pkt, privateBands);
        if (!plain) {
          results.push({packet: pkt, decryptionFailed: true});
          continue;
        }
        try {
          const parsed = JSON.parse(plain) as {
            text?: string;
            base64?: string;
            mimeType?: string;
            waypoint?: unknown;
          };
          results.push({
            packet: pkt,
            text: parsed.text,
            mediaBase64: parsed.base64,
            mimeType: parsed.mimeType || pkt.mimeType,
            waypoint: parseSharedWaypoint(parsed.waypoint),
          });
        } catch {
          results.push({packet: pkt, text: plain});
        }
      }
      if (!cancelled) {
        setDecodedMessages(results);
      }
    }
    decodeBandMessages();
    return () => {
      cancelled = true;
    };
  }, [rawPackets, bandId, privateBands]);

  // Automatic Mesh Relay + Native Nearby P2P + BroadcastChannel local bus
  useEffect(() => {
    void ensureNativeMeshForegroundService();

    let disposed = false;
    let reconnectTimer: ReturnType<typeof setTimeout> | null = null;
    const isNative = isNativeAndroidApp();
    const customRelay = (import.meta.env.VITE_MESH_RELAY_URL as string | undefined)?.trim();

    if (isNative) {
      setConnectionState('connecting');
    }

    const applyNativeStatus = (status: NativeMeshStatus) => {
      if (disposed) return;
      setNativeMeshStatus(status);
      if (isNative) {
        const radiosReady =
          status.permissionsGranted && status.bluetoothEnabled && status.locationEnabled;
        setConnectionState(
          radiosReady && (status.connectedPeers > 0 || status.isAdvertising || status.isDiscovering)
            ? 'connected'
            : 'connecting'
        );
      }
    };

    const unsubscribeNativeStatus = subscribeNativeMeshStatus(applyNativeStatus);
    let nativeScanTimer: ReturnType<typeof setInterval> | null = null;
    if (isNative) {
      void requestNativeMeshStatus().then((snap) => {
        if (snap) applyNativeStatus(snap);
      });
      nativeScanTimer = setInterval(() => {
        if (disposed || isOfflineRef.current) return;
        void requestNativeMeshStatus().then((snap) => {
          if (disposed) return;
          if (snap) {
            applyNativeStatus(snap);
            if (snap.permissionsGranted && snap.bluetoothEnabled && snap.locationEnabled && snap.connectedPeers === 0 && !snap.isDiscovering) {
              void ensureNativeMeshForegroundService();
            }
          } else {
            void ensureNativeMeshForegroundService();
          }
        });
      }, 5000);
    }

    const unsubscribeNative = subscribeNativeMeshPackets((packet) => {
      if (!disposed) {
        void handleIncomingPacket(packet, true);
      }
    });

    const unsubscribeNativePlayback = subscribeNativePlaybackState((packetId, playing) => {
      if (disposed) return;
      if (playing) {
        setPlayingPacketId(packetId);
      } else {
        setPlayingPacketId((cur) => (cur === packetId ? null : cur));
        wipePacketById(packetId);
      }
    });

    if (typeof BroadcastChannel !== 'undefined') {
      const bc = new BroadcastChannel('mesh-chat-local-bus');
      bcRef.current = bc;
      bc.onmessage = (event) => {
        const data = event.data as {type?: string; packet?: MeshPacket} | undefined;
        if (data?.type === 'mesh:packet' && data.packet) {
          void handleIncomingPacket({
            ...data.packet,
            hops: data.packet.hops + 1,
          });
        }
      };
    }

    function resolveRelayUrl(): string | null {
      if (customRelay) {
        return customRelay;
      }
      if (isNative) {
        return null;
      }
      const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      return `${proto}//${window.location.host}/mesh-ws`;
    }

    function connectWs() {
      if (disposed) return;
      const relayUrl = resolveRelayUrl();
      if (!relayUrl) {
        return;
      }
      if (!isNative) {
        setConnectionState('connecting');
      }
      const ws = new WebSocket(relayUrl);
      wsRef.current = ws;

      ws.onopen = () => {
        if (disposed) {
          ws.close();
          return;
        }
        ws.send(
          JSON.stringify({
            type: 'node:register',
            deviceId: baseDeviceId,
            requestedCallsign: callsignRef.current,
            bandId: bandIdRef.current,
            muted: isVibrationOnlyRef.current,
            transport: 'mesh-ws',
          })
        );
      };

      ws.onmessage = (event) => {
        let msg: Record<string, unknown>;
        try {
          msg = JSON.parse(String(event.data));
        } catch {
          return;
        }

        if (msg.type === 'mesh:welcome') {
          setConnectionState('connected');
          if (typeof msg.deviceId === 'string') {
            setDeviceId(msg.deviceId);
          }
          if (typeof msg.callsign === 'string') {
            setCallsign(msg.callsign);
            try {
              localStorage.setItem(CALLSIGN_PREF_KEY, msg.callsign);
            } catch {
              // Ignore
            }
          }
          if (Array.isArray(msg.packets)) {
            for (const pkt of msg.packets as MeshPacket[]) {
              playedIdsRef.current.add(pkt.id);
              consumedPushIdsRef.current.add(pkt.id);
            }
          }
          return;
        }

        if (msg.type === 'mesh:band_sync' && Array.isArray(msg.packets)) {
          const incoming = msg.packets as MeshPacket[];
          for (const pkt of incoming) {
            playedIdsRef.current.add(pkt.id);
            consumedPushIdsRef.current.add(pkt.id);
          }
          return;
        }

        if (msg.type === 'node:rename_result') {
          if (msg.ok && typeof msg.callsign === 'string') {
            setCallsign(msg.callsign);
            try {
              localStorage.setItem(CALLSIGN_PREF_KEY, msg.callsign);
            } catch {
              // Ignore
            }
            setRenameFeedback({ok: true, message: `Nombre clave actualizado a ${msg.callsign}.`});
          } else {
            setRenameFeedback({
              ok: false,
              message:
                typeof msg.error === 'string'
                  ? msg.error
                  : 'Ese nombre clave ya está registrado en la burbuja mesh.',
            });
          }
          return;
        }

        if (msg.type === 'mesh:packet' && msg.packet) {
          handleIncomingPacket(msg.packet as MeshPacket);
          return;
        }
      };

      ws.onclose = () => {
        if (wsRef.current === ws) wsRef.current = null;
        if (!disposed) {
          if (!isNative) {
            setConnectionState('connecting');
          }
          reconnectTimer = setTimeout(connectWs, 1800);
        }
      };

      ws.onerror = () => {
        // Browser fires onclose automatically after onerror
      };
    }

    connectWs();

    return () => {
      disposed = true;
      if (nativeScanTimer) clearInterval(nativeScanTimer);
      unsubscribeNativeStatus();
      unsubscribeNative();
      unsubscribeNativePlayback();
      if (reconnectTimer) clearTimeout(reconnectTimer);
      if (wsRef.current && wsRef.current.readyState === WebSocket.OPEN) {
        wsRef.current.close();
      }
      wsRef.current = null;
      bcRef.current?.close();
      bcRef.current = null;
    };
  }, [baseDeviceId, handleIncomingPacket]);

  const renameCallsign = useCallback(
    (newName: string) => {
      const cleaned = newName.trim().replace(/\s+/g, ' ').slice(0, 24);
      if (cleaned.length < 2) {
        setRenameFeedback({ok: false, message: 'El nombre clave debe tener al menos 2 caracteres.'});
        return;
      }

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({type: 'node:rename', newCallsign: cleaned}));
      } else {
        setCallsign(cleaned);
        try {
          localStorage.setItem(CALLSIGN_PREF_KEY, cleaned);
        } catch {
          // Ignore
        }
        setRenameFeedback({ok: true, message: `Nombre clave asignado localmente: ${cleaned}.`});
      }
    },
    []
  );

  const enableRadioOnline = useCallback(() => {
    isOfflineRef.current = false;
    setIsRadioOffline(false);
  }, []);

  const sendPacket = useCallback(
    async (
      kind: PacketKind,
      payload: {
        text?: string;
        base64?: string;
        mimeType?: string;
        waypoint?: SharedWaypointPayload;
      },
      ttlSeconds: number,
      durationMs?: number,
      targetBandId?: BandId
    ): Promise<boolean> => {
      if (isOfflineRef.current) return false;

      const txBandId = targetBandId ?? bandIdRef.current;
      if (txBandId !== bandIdRef.current) {
        bandIdRef.current = txBandId;
        setBandId(txBandId);
        if (wsRef.current?.readyState === WebSocket.OPEN) {
          wsRef.current.send(JSON.stringify({type: 'node:band', bandId: txBandId}));
        }
        void syncNativeRadioState({
          deviceId: deviceIdRef.current,
          bandId: txBandId,
          vibrationOnly: isVibrationOnlyRef.current,
          radioOffline: isOfflineRef.current,
          privateBands: privateBandsRef.current,
        });
      }

      const serialized = JSON.stringify(payload);
      const enc = await encryptPayloadForBand(txBandId, serialized, privateBandsRef.current);
      const now = Date.now();
      const id =
        typeof crypto.randomUUID === 'function'
          ? crypto.randomUUID()
          : `${now}-${Math.random().toString(36).slice(2, 10)}`;

      const packet: MeshPacket = {
        id,
        kind,
        bandId: txBandId,
        senderDeviceId: deviceIdRef.current,
        senderCallsign: callsignRef.current,
        createdAt: now,
        expiresAt: now + ttlSeconds * 1000,
        ttlSeconds,
        hops: 1,
        relayPath: [callsignRef.current],
        encrypted: enc.encrypted,
        iv: enc.iv,
        ciphertext: enc.ciphertext,
        plainPayload: enc.plainPayload,
        mimeType: payload.mimeType,
        durationMs,
      };

      void handleIncomingPacket(packet);
      void broadcastNativeMeshPacket(packet);

      if (wsRef.current?.readyState === WebSocket.OPEN) {
        wsRef.current.send(JSON.stringify({type: 'mesh:packet', packet}));
      }
      if (bcRef.current) {
        bcRef.current.postMessage({type: 'mesh:packet', packet});
      }
      return true;
    },
    [handleIncomingPacket]
  );

  const wipeLocalEphemeralFeed = useCallback(() => {
    stopActiveAudioPlayback();
    void stopNativeAudioPlayback();
    setPlayingPacketId(null);
    setRawPackets((prev) => prev.filter((p) => p.bandId !== bandId));
    pushQueueRef.current = pushQueueRef.current.filter((q) => q.packet.bandId !== bandId);
    setActivePush((prev) =>
      prev && prev.packet.bandId === bandId ? pushQueueRef.current.shift() ?? null : prev
    );
  }, [bandId]);

  const unlockSpeaker = useCallback(() => {
    unlockRadioAudio();
    setAudioAutoplayBlocked(false);
  }, []);

  return {
    deviceId,
    callsign,
    bandId,
    setBandId,
    privateBands,
    registerPrivateBand,
    leaveAndForgetPrivateBand,
    isRadioOffline,
    setIsRadioOffline,
    enableRadioOnline,
    isVibrationOnly,
    setIsVibrationOnly,
    connectionState,
    nativeMeshStatus,
    reconnectMesh: reconnectNativeMesh,
    decodedMessages,
    activePush,
    dismissActivePush,
    playingPacketId,
    audioAutoplayBlocked,
    unlockSpeaker,
    renameFeedback,
    clearRenameFeedback: () => setRenameFeedback(null),
    renameCallsign,
    sendPacket,
    wipeLocalEphemeralFeed,
  };
}

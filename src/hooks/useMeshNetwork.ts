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
  subscribeNativePacketAck,
  subscribeNativePlaybackFallback,
  subscribeNativePlaybackState,
  syncNativeRadioState,
  type NativeMeshStatus,
} from '../lib/nativeMeshBridge';
import {
  FLASH_ALERT_PRESETS,
  isSocialSpotCategoryId,
  isSpotReactionId,
  isUserGender,
  loadSavedGender,
  sanitizeSpotNote,
  saveGender,
  SPOT_TTL_SECONDS,
  type FlashAlertWaypoint,
  type SocialSpot,
  type SocialSpotCategoryId,
  type SpotReactionId,
  type UserGender,
} from '../lib/socialSpots';

export interface DecodedMessage {
  packet: MeshPacket;
  text?: string;
  mediaBase64?: string;
  mimeType?: string;
  decryptionFailed?: boolean;
  flash?: {
    presetId: string;
    emoji: string;
    color: string;
    lat: number;
    lng: number;
    accM: number;
  };
}

export interface SquadBeaconPeer {
  deviceId: string;
  callsign: string;
  bandId: BandId;
  lat: number;
  lng: number;
  altM: number;
  accM: number;
  headingDeg: number;
  updatedAt: number;
}

export interface GroupPeer {
  deviceId: string;
  callsign: string;
  bandId: BandId;
  lastSeenAt: number;
  gender?: UserGender;
}

export interface RadarRequest {
  id: string;
  fromDeviceId: string;
  fromCallsign: string;
  bandId: BandId;
  mode: 'direct' | 'group';
  receivedAt: number;
}

export interface LinkedRadarPeer {
  deviceId: string;
  callsign: string;
  bandId: BandId;
  linkedAt: number;
  hasPos: boolean;
  lat?: number;
  lng?: number;
  accM?: number;
  headingDeg?: number;
  updatedAt?: number;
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
  const [ackedPacketIds, setAckedPacketIds] = useState<Set<string>>(() => new Set());
  const [incomingSharedMapPacket, setIncomingSharedMapPacket] = useState<{
    id: string;
    kind: 'route' | 'waypoint';
    senderCallsign: string;
    payload: unknown;
  } | null>(null);
  const [squadBeacons, setSquadBeacons] = useState<SquadBeaconPeer[]>([]);
  const [gender, setGenderState] = useState<UserGender | null>(() => loadSavedGender());
  const [peerGenders, setPeerGenders] = useState<Record<string, UserGender>>({});
  const [spotPackets, setSpotPackets] = useState<MeshPacket[]>([]);
  const [socialSpots, setSocialSpots] = useState<SocialSpot[]>([]);
  const [flashAlertPackets, setFlashAlertPackets] = useState<MeshPacket[]>([]);
  const [flashAlerts, setFlashAlerts] = useState<FlashAlertWaypoint[]>([]);
  const [spotReactions, setSpotReactions] = useState<
    Record<string, Partial<Record<SpotReactionId, string[]>>>
  >({});
  const [groupPeers, setGroupPeers] = useState<GroupPeer[]>([]);
  const [incomingRadarRequests, setIncomingRadarRequests] = useState<RadarRequest[]>([]);
  const [outgoingRadarTargetIds, setOutgoingRadarTargetIds] = useState<string[]>([]);
  const [groupRadarInviteUntil, setGroupRadarInviteUntil] = useState<number>(0);
  const [linkedRadarPeers, setLinkedRadarPeers] = useState<Record<string, LinkedRadarPeer>>({});
  const [lastAcceptedRadarEvent, setLastAcceptedRadarEvent] = useState<{
    peerId: string;
    callsign: string;
    at: number;
  } | null>(null);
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
  const genderRef = useRef<UserGender | null>(gender);
  const privateBandsRef = useRef(privateBands);
  const hiddenSpotIdsRef = useRef<Set<string>>(new Set());

  const setUserGender = useCallback((next: UserGender) => {
    genderRef.current = next;
    setGenderState(next);
    saveGender(next);
    if (!isOfflineRef.current) {
      void sendPacketRef.current?.('presence', {v: 1, gender: next}, 25);
    }
  }, []);
  const linkedRadarPeersRef = useRef<Record<string, LinkedRadarPeer>>({});
  const outgoingRadarTargetsRef = useRef<Set<string>>(new Set());
  const groupRadarInviteUntilRef = useRef<number>(0);
  const incomingRadarRequestsRef = useRef<RadarRequest[]>([]);
  const spotReactionsRef = useRef<Record<string, Partial<Record<SpotReactionId, string[]>>>>({});
  const sendPacketRef = useRef<
    ((
      kind: PacketKind,
      payload: Record<string, unknown>,
      ttlSeconds: number,
      durationMs?: number,
      targetBandId?: BandId
    ) => Promise<boolean>) | null
  >(null);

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
      linkedRadarPeersRef.current = {};
      outgoingRadarTargetsRef.current.clear();
      groupRadarInviteUntilRef.current = 0;
      incomingRadarRequestsRef.current = [];
      setLinkedRadarPeers({});
      setOutgoingRadarTargetIds([]);
      setGroupRadarInviteUntil(0);
      setIncomingRadarRequests([]);
      setGroupPeers([]);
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
    const prevBand = bandIdRef.current;
    if (prevBand !== bandId) {
      if (Object.keys(linkedRadarPeersRef.current).length > 0 && !isOfflineRef.current) {
        void sendPacketRef.current?.('radar_stop', {targetDeviceId: '*'}, 20, undefined, prevBand);
      }
      linkedRadarPeersRef.current = {};
      outgoingRadarTargetsRef.current.clear();
      groupRadarInviteUntilRef.current = 0;
      incomingRadarRequestsRef.current = [];
      setLinkedRadarPeers({});
      setOutgoingRadarTargetIds([]);
      setGroupRadarInviteUntil(0);
      setIncomingRadarRequests([]);
      setGroupPeers([]);
      setSpotReactions({});
    }
    bandIdRef.current = bandId;
    setSquadBeacons((prev) =>
      isPrivateBandId(bandId) ? prev.filter((b) => b.bandId === bandId) : []
    );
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
    setAckedPacketIds((prev) => {
      if (!prev.has(packetId)) return prev;
      const next = new Set(prev);
      next.delete(packetId);
      return next;
    });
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

  // 1-second timer to purge expired ephemeral packets, stale beacons, presence & pending radar invites
  useEffect(() => {
    const timer = setInterval(() => {
      const now = Date.now();
      setRawPackets((prev) => {
        const filtered = prev.filter((p) => p.expiresAt > now);
        return filtered.length === prev.length ? prev : filtered;
      });
      setSpotPackets((prev) => {
        if (prev.length === 0) return prev;
        const filtered = prev.filter((p) => p.expiresAt > now);
        return filtered.length === prev.length ? prev : filtered;
      });
      setFlashAlertPackets((prev) => {
        if (prev.length === 0) return prev;
        const filtered = prev.filter((p) => p.expiresAt > now);
        return filtered.length === prev.length ? prev : filtered;
      });
      setSquadBeacons((prev) => {
        if (prev.length === 0) return prev;
        const filtered = prev.filter((b) => now - b.updatedAt <= 60_000);
        return filtered.length === prev.length ? prev : filtered;
      });
      setGroupPeers((prev) => {
        if (prev.length === 0) return prev;
        const filtered = prev.filter((p) => now - p.lastSeenAt <= 35_000);
        return filtered.length === prev.length ? prev : filtered;
      });
      setIncomingRadarRequests((prev) => {
        if (prev.length === 0) return prev;
        const filtered = prev.filter((r) => now - r.receivedAt <= 90_000);
        if (filtered.length !== prev.length) {
          incomingRadarRequestsRef.current = filtered;
          return filtered;
        }
        return prev;
      });
      if (groupRadarInviteUntilRef.current > 0 && now > groupRadarInviteUntilRef.current) {
        groupRadarInviteUntilRef.current = 0;
        setGroupRadarInviteUntil(0);
      }
      setLinkedRadarPeers((prev) => {
        const entries = Object.entries(prev);
        if (entries.length === 0) return prev;
        let changed = false;
        const next: Record<string, LinkedRadarPeer> = {};
        for (const [id, peer] of entries) {
          if (peer.hasPos && peer.updatedAt && now - peer.updatedAt > 45_000) {
            next[id] = {...peer, hasPos: false};
            changed = true;
          } else {
            next[id] = peer;
          }
        }
        if (changed) {
          linkedRadarPeersRef.current = next;
          return next;
        }
        return prev;
      });
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  // Lightweight same-band presence heartbeat so teammates in the same group can invite each other to Radar
  useEffect(() => {
    if (isRadioOffline) return;
    const ping = () => {
      if (isOfflineRef.current) return;
      void sendPacketRef.current?.(
        'presence',
        {v: 1, ...(genderRef.current ? {gender: genderRef.current} : {})},
        25
      );
    };
    const initial = setTimeout(ping, 700);
    const interval = setInterval(ping, 12_000);
    return () => {
      clearTimeout(initial);
      clearInterval(interval);
    };
  }, [bandId, isRadioOffline, connectionState, callsign, gender]);

  const handleIncomingPacket = useCallback(
    async (packet: MeshPacket, fromNativeP2P = false) => {
      if (packet.expiresAt <= Date.now()) return;
      if (consumedPushIdsRef.current.has(packet.id)) return;

      const isFromSelf = packet.senderDeviceId === deviceIdRef.current;

      // In Offline mode the device continues acting as a passive P2P relay node for others,
      // but stops receiving incoming messages or alerts on this screen.
      if (isOfflineRef.current) return;

      // Keep ephemeral voice clips (1-use) and live RAM chat messages (capped at 140)
      if (packet.kind === 'voice' || packet.kind === 'chat') {
        setRawPackets((prev) => {
          if (prev.some((p) => p.id === packet.id)) return prev;
          const combined = [...prev, packet].sort((a, b) => a.createdAt - b.createdAt);
          return combined.length > 140 ? combined.slice(combined.length - 140) : combined;
        });
      } else if (packet.kind === 'spot' && !hiddenSpotIdsRef.current.has(packet.id)) {
        setSpotPackets((prev) => {
          if (prev.some((p) => p.id === packet.id)) return prev;
          const combined = [...prev, packet].sort((a, b) => a.createdAt - b.createdAt);
          return combined.length > 28 ? combined.slice(combined.length - 28) : combined;
        });
      } else if (packet.kind === 'amber') {
        setFlashAlertPackets((prev) => {
          if (prev.some((p) => p.id === packet.id)) return prev;
          const combined = [...prev, packet].sort((a, b) => a.createdAt - b.createdAt);
          return combined.length > 20 ? combined.slice(combined.length - 20) : combined;
        });
      }

      if (isFromSelf && packet.kind === 'voice') {
        setTimeout(() => wipePacketById(packet.id), 4500);
      }

      // Only decode & alert if tuned to this exact same group/band
      if (packet.bandId !== bandIdRef.current) return;

      // Register active group peer on the same band for mutual radar invites
      if (!isFromSelf && packet.senderDeviceId) {
        const nowTs = Date.now();
        setGroupPeers((prev) => {
          const prevEntry = prev.find((p) => p.deviceId === packet.senderDeviceId);
          const entry: GroupPeer = {
            deviceId: packet.senderDeviceId,
            callsign: packet.senderCallsign,
            bandId: packet.bandId,
            lastSeenAt: nowTs,
            gender: prevEntry?.gender,
          };
          const others = prev.filter((p) => p.deviceId !== packet.senderDeviceId);
          return [entry, ...others].sort((a, b) => a.callsign.localeCompare(b.callsign));
        });
      }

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

      let parsed: Record<string, unknown> = {};
      try {
        parsed = JSON.parse(decryptedText) as Record<string, unknown>;
      } catch {
        parsed = {text: decryptedText};
      }

      const rawFlash =
        parsed.flash && typeof parsed.flash === 'object'
          ? (parsed.flash as {
              presetId?: unknown;
              emoji?: unknown;
              color?: unknown;
              lat?: unknown;
              lng?: unknown;
              accM?: unknown;
            })
          : null;
      const decodedFlash =
        rawFlash &&
        typeof rawFlash.lat === 'number' &&
        Number.isFinite(rawFlash.lat) &&
        typeof rawFlash.lng === 'number' &&
        Number.isFinite(rawFlash.lng)
          ? {
              presetId:
                typeof rawFlash.presetId === 'string' ? rawFlash.presetId : 'fiesta',
              emoji:
                typeof rawFlash.emoji === 'string' && rawFlash.emoji.trim()
                  ? rawFlash.emoji.trim()
                  : '⚡',
              color:
                typeof rawFlash.color === 'string' && rawFlash.color.startsWith('#')
                  ? rawFlash.color
                  : '#3B82F6',
              lat: rawFlash.lat,
              lng: rawFlash.lng,
              accM: typeof rawFlash.accM === 'number' ? rawFlash.accM : 25,
            }
          : undefined;

      const decoded: DecodedMessage = {
        packet,
        text: typeof parsed.text === 'string' ? parsed.text : undefined,
        mediaBase64: typeof parsed.base64 === 'string' ? parsed.base64 : undefined,
        mimeType: (typeof parsed.mimeType === 'string' ? parsed.mimeType : undefined) || packet.mimeType,
        flash: decodedFlash,
      };

      const band = getBandSpec(packet.bandId, privateBandsRef.current);

      if (!isFromSelf && isUserGender(parsed.gender)) {
        const peerGender = parsed.gender;
        setPeerGenders((prev) =>
          prev[packet.senderDeviceId] === peerGender
            ? prev
            : {...prev, [packet.senderDeviceId]: peerGender}
        );
        setGroupPeers((prev) =>
          prev.map((p) =>
            p.deviceId === packet.senderDeviceId ? {...p, gender: peerGender} : p
          )
        );
      }

      if (packet.kind === 'presence') {
        return;
      }

      if (packet.kind === 'chat') {
        if (!isFromSelf && !nativeAlreadyHandlesAudio) {
          triggerVibrationOnlyPulse(false);
        }
      } else if (packet.kind === 'spot') {
        if (!isFromSelf && !nativeAlreadyHandlesAudio) {
          triggerVibrationOnlyPulse(false);
        }
      } else if (packet.kind === 'spot_react') {
        const sId = typeof parsed.spotId === 'string' ? parsed.spotId : '';
        const rId = parsed.reactionId;
        const active = parsed.active !== false;
        if (sId && isSpotReactionId(rId) && packet.senderDeviceId) {
          setSpotReactions((prev) => {
            const currentSpot = prev[sId] ?? {};
            const currentList = currentSpot[rId] ?? [];
            const nextList = active
              ? currentList.includes(packet.senderDeviceId)
                ? currentList
                : [...currentList, packet.senderDeviceId]
              : currentList.filter((id) => id !== packet.senderDeviceId);
            const next: Record<string, Partial<Record<SpotReactionId, string[]>>> = {
              ...prev,
              [sId]: {
                ...currentSpot,
                [rId]: nextList,
              },
            };
            spotReactionsRef.current = next;
            return next;
          });
        }
        return;
      } else if (packet.kind === 'radar_req') {
        if (isFromSelf) return;
        const target = typeof parsed.targetDeviceId === 'string' ? parsed.targetDeviceId : '*';
        if (target === '*' && !isPrivateBandId(packet.bandId)) return;
        if (target !== '*' && target !== deviceIdRef.current) return;
        // Already linked with this peer -> re-confirm so their radar stays synced
        if (linkedRadarPeersRef.current[packet.senderDeviceId]) {
          void sendPacketRef.current?.(
            'radar_accept',
            {targetDeviceId: packet.senderDeviceId},
            30
          );
          return;
        }
        const req: RadarRequest = {
          id: packet.id,
          fromDeviceId: packet.senderDeviceId,
          fromCallsign: packet.senderCallsign,
          bandId: packet.bandId,
          mode: target === '*' ? 'group' : 'direct',
          receivedAt: Date.now(),
        };
        setIncomingRadarRequests((prev) => {
          const next = [req, ...prev.filter((r) => r.fromDeviceId !== req.fromDeviceId)];
          incomingRadarRequestsRef.current = next;
          return next;
        });
        if (!nativeAlreadyHandlesAudio) {
          triggerVibrationOnlyPulse(false);
        }
      } else if (packet.kind === 'radar_accept') {
        if (isFromSelf) return;
        const target = typeof parsed.targetDeviceId === 'string' ? parsed.targetDeviceId : '';
        if (target !== deviceIdRef.current) return;
        const hadDirectInvite = outgoingRadarTargetsRef.current.has(packet.senderDeviceId);
        const hadGroupInvite = groupRadarInviteUntilRef.current > Date.now();
        const alreadyLinked = Boolean(linkedRadarPeersRef.current[packet.senderDeviceId]);
        if (!hadDirectInvite && !hadGroupInvite && !alreadyLinked) return;

        outgoingRadarTargetsRef.current.delete(packet.senderDeviceId);
        setOutgoingRadarTargetIds(Array.from(outgoingRadarTargetsRef.current));
        setIncomingRadarRequests((prev) => {
          const next = prev.filter((r) => r.fromDeviceId !== packet.senderDeviceId);
          incomingRadarRequestsRef.current = next;
          return next;
        });
        setLinkedRadarPeers((prev) => {
          const existing = prev[packet.senderDeviceId];
          const updated: Record<string, LinkedRadarPeer> = {
            ...prev,
            [packet.senderDeviceId]: existing
              ? {...existing, callsign: packet.senderCallsign}
              : {
                  deviceId: packet.senderDeviceId,
                  callsign: packet.senderCallsign,
                  bandId: packet.bandId,
                  linkedAt: Date.now(),
                  hasPos: false,
                },
          };
          linkedRadarPeersRef.current = updated;
          return updated;
        });
        if (!alreadyLinked) {
          setLastAcceptedRadarEvent({
            peerId: packet.senderDeviceId,
            callsign: packet.senderCallsign,
            at: Date.now(),
          });
        }
        if (!nativeAlreadyHandlesAudio) {
          triggerVibrationOnlyPulse(false);
        }
      } else if (packet.kind === 'radar_reject') {
        if (isFromSelf) return;
        const target = typeof parsed.targetDeviceId === 'string' ? parsed.targetDeviceId : '';
        if (target !== deviceIdRef.current) return;
        if (outgoingRadarTargetsRef.current.delete(packet.senderDeviceId)) {
          setOutgoingRadarTargetIds(Array.from(outgoingRadarTargetsRef.current));
        }
      } else if (packet.kind === 'radar_stop') {
        if (isFromSelf) return;
        const target = typeof parsed.targetDeviceId === 'string' ? parsed.targetDeviceId : '*';
        if (target !== '*' && target !== deviceIdRef.current) return;
        if (incomingRadarRequestsRef.current.some((r) => r.fromDeviceId === packet.senderDeviceId)) {
          setIncomingRadarRequests((prev) => {
            const next = prev.filter((r) => r.fromDeviceId !== packet.senderDeviceId);
            incomingRadarRequestsRef.current = next;
            return next;
          });
        }
        if (outgoingRadarTargetsRef.current.delete(packet.senderDeviceId)) {
          setOutgoingRadarTargetIds(Array.from(outgoingRadarTargetsRef.current));
        }
        if (linkedRadarPeersRef.current[packet.senderDeviceId]) {
          setLinkedRadarPeers((prev) => {
            const next = {...prev};
            delete next[packet.senderDeviceId];
            linkedRadarPeersRef.current = next;
            return next;
          });
        }
      } else if (packet.kind === 'radar_pos') {
        if (isFromSelf) return;
        // Strictly ignore GPS coordinates unless mutual radar link was accepted in this exact band
        if (!linkedRadarPeersRef.current[packet.senderDeviceId]) return;
        const recipients = Array.isArray(parsed.recipients) ? (parsed.recipients as string[]) : null;
        if (recipients && !recipients.includes(deviceIdRef.current)) return;
        const pos = parsed.pos as
          | {lat?: number; lng?: number; accM?: number; headingDeg?: number}
          | undefined;
        if (pos && typeof pos.lat === 'number' && typeof pos.lng === 'number') {
          setLinkedRadarPeers((prev) => {
            const existing = prev[packet.senderDeviceId];
            if (!existing) return prev;
            const next: Record<string, LinkedRadarPeer> = {
              ...prev,
              [packet.senderDeviceId]: {
                ...existing,
                callsign: packet.senderCallsign,
                hasPos: true,
                lat: pos.lat,
                lng: pos.lng,
                accM: typeof pos.accM === 'number' ? pos.accM : 25,
                headingDeg: typeof pos.headingDeg === 'number' ? pos.headingDeg : 0,
                updatedAt: Date.now(),
              },
            };
            linkedRadarPeersRef.current = next;
            return next;
          });
        }
      } else if (packet.kind === 'amber') {
        if (!isFromSelf) {
          enqueuePushOverlay(decoded);
          if (!nativeAlreadyHandlesAudio) {
            playAmberBuzzTone(false);
            triggerVibrationOnlyPulse(true);
          }
        }
      } else if (packet.kind === 'photo') {
        if (!isFromSelf) {
          enqueuePushOverlay(decoded);
          if (!nativeAlreadyHandlesAudio) {
            playAmberBuzzTone(false);
            triggerVibrationOnlyPulse(true);
          }
        }
      } else if (packet.kind === 'route' || packet.kind === 'waypoint') {
        if (!isFromSelf) {
          setIncomingSharedMapPacket({
            id: packet.id,
            kind: packet.kind,
            senderCallsign: packet.senderCallsign,
            payload: parsed,
          });
        }
      } else if (packet.kind === 'beacon') {
        // Squad Beacons are strictly allowed ONLY on Private Bands
        if (!isFromSelf && isPrivateBandId(packet.bandId)) {
          const b = (parsed as {beacon?: Partial<SquadBeaconPeer>}).beacon;
          if (b && typeof b.lat === 'number' && typeof b.lng === 'number') {
            setSquadBeacons((prev) => {
              const peer: SquadBeaconPeer = {
                deviceId: packet.senderDeviceId,
                callsign: packet.senderCallsign,
                bandId: packet.bandId,
                lat: b.lat as number,
                lng: b.lng as number,
                altM: typeof b.altM === 'number' ? b.altM : 0,
                accM: typeof b.accM === 'number' ? b.accM : 32,
                headingDeg: typeof b.headingDeg === 'number' ? b.headingDeg : 0,
                updatedAt: Date.now(),
              };
              const others = prev.filter((x) => x.deviceId !== packet.senderDeviceId);
              return [peer, ...others];
            });
          }
        }
      } else if (
        packet.kind === 'voice' &&
        typeof parsed.base64 === 'string' &&
        parsed.base64 &&
        !isFromSelf &&
        !nativeAlreadyHandlesAudio
      ) {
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
          };
          results.push({
            packet: pkt,
            text: parsed.text,
            mediaBase64: parsed.base64,
            mimeType: parsed.mimeType || pkt.mimeType,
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

  // Re-decode active 15-minute social photo waypoints for the currently tuned band
  useEffect(() => {
    let cancelled = false;
    async function decodeBandSpots() {
      const now = Date.now();
      const bandSpots = spotPackets.filter(
        (p) => p.bandId === bandId && p.expiresAt > now && !hiddenSpotIdsRef.current.has(p.id)
      );
      const decodedList: SocialSpot[] = [];
      for (const pkt of bandSpots) {
        const plain = await decryptPacketForBand(bandId, pkt, privateBands);
        if (!plain) continue;
        try {
          const parsed = JSON.parse(plain) as {
            spot?: {
              category?: unknown;
              note?: unknown;
              lat?: unknown;
              lng?: unknown;
              accM?: unknown;
              photoBase64?: unknown;
              mimeType?: unknown;
            };
          };
          const s = parsed.spot;
          if (
            s &&
            isSocialSpotCategoryId(s.category) &&
            typeof s.lat === 'number' &&
            typeof s.lng === 'number' &&
            typeof s.photoBase64 === 'string' &&
            s.photoBase64.length > 32
          ) {
            decodedList.push({
              id: pkt.id,
              bandId: pkt.bandId,
              category: s.category,
              note: typeof s.note === 'string' ? sanitizeSpotNote(s.note) : '',
              lat: s.lat,
              lng: s.lng,
              accM: typeof s.accM === 'number' ? s.accM : 25,
              photoBase64: s.photoBase64,
              mimeType:
                typeof s.mimeType === 'string' && s.mimeType.startsWith('image/')
                  ? s.mimeType
                  : 'image/jpeg',
              senderDeviceId: pkt.senderDeviceId,
              senderCallsign: pkt.senderCallsign,
              createdAt: pkt.createdAt,
              expiresAt: pkt.expiresAt,
            });
          }
        } catch {
          // Ignore malformed spot packet
        }
      }
      if (!cancelled) {
        setSocialSpots(decodedList.sort((a, b) => b.createdAt - a.createdAt));
      }
    }
    void decodeBandSpots();
    return () => {
      cancelled = true;
    };
  }, [spotPackets, bandId, privateBands]);

  // Re-decode active 30-second anonymous Flash Alert waypoints for the currently tuned band
  useEffect(() => {
    let cancelled = false;
    async function decodeBandFlashAlerts() {
      const now = Date.now();
      const bandFlashes = flashAlertPackets.filter(
        (p) => p.bandId === bandId && p.expiresAt > now
      );
      const decodedList: FlashAlertWaypoint[] = [];
      for (const pkt of bandFlashes) {
        const plain = await decryptPacketForBand(bandId, pkt, privateBands);
        if (!plain) continue;
        try {
          const parsed = JSON.parse(plain) as {
            flash?: {
              presetId?: unknown;
              emoji?: unknown;
              color?: unknown;
              lat?: unknown;
              lng?: unknown;
              accM?: unknown;
            };
          };
          const f = parsed.flash;
          if (
            f &&
            typeof f.lat === 'number' &&
            Number.isFinite(f.lat) &&
            typeof f.lng === 'number' &&
            Number.isFinite(f.lng)
          ) {
            const preset =
              typeof f.presetId === 'string'
                ? FLASH_ALERT_PRESETS.find((x) => x.id === f.presetId)
                : undefined;
            decodedList.push({
              id: pkt.id,
              bandId: pkt.bandId,
              presetId: preset?.id ?? (typeof f.presetId === 'string' ? f.presetId : 'fiesta'),
              emoji:
                preset?.emoji ??
                (typeof f.emoji === 'string' && f.emoji.trim() ? f.emoji.trim() : '⚡'),
              color:
                preset?.color ??
                (typeof f.color === 'string' && f.color.startsWith('#')
                  ? f.color
                  : '#3B82F6'),
              lat: f.lat,
              lng: f.lng,
              accM: typeof f.accM === 'number' ? f.accM : 25,
              createdAt: pkt.createdAt,
              expiresAt: pkt.expiresAt,
            });
          }
        } catch {
          // Ignore malformed flash alert packet
        }
      }
      if (!cancelled) {
        setFlashAlerts(decodedList.sort((a, b) => b.createdAt - a.createdAt));
      }
    }
    void decodeBandFlashAlerts();
    return () => {
      cancelled = true;
    };
  }, [flashAlertPackets, bandId, privateBands]);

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
        if (disposed) return;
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
      }, 6000);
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

    const unsubscribeNativePlaybackFallback = subscribeNativePlaybackFallback((packetId, base64) => {
      if (disposed || isOfflineRef.current || isVibrationOnlyRef.current) {
        wipePacketById(packetId);
        return;
      }
      enqueueBase64Audio(
        base64,
        'audio/mp4',
        undefined,
        () => setPlayingPacketId(packetId),
        () => {
          setPlayingPacketId((cur) => (cur === packetId ? null : cur));
          wipePacketById(packetId);
        },
        () => setAudioAutoplayBlocked(true)
      );
    });

    const unsubscribeNativeAck = subscribeNativePacketAck((packetId) => {
      if (disposed) return;
      setAckedPacketIds((prev) => {
        if (prev.has(packetId)) return prev;
        const next = new Set(prev);
        next.add(packetId);
        return next;
      });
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
            const incomingSpots: MeshPacket[] = [];
            const incomingFlashes: MeshPacket[] = [];
            const incomingReacts: MeshPacket[] = [];
            const nowTs = Date.now();
            for (const pkt of msg.packets as MeshPacket[]) {
              if (pkt.kind === 'spot_react' && pkt.expiresAt > nowTs && pkt.bandId === bandIdRef.current) {
                incomingReacts.push(pkt);
                continue;
              }
              playedIdsRef.current.add(pkt.id);
              consumedPushIdsRef.current.add(pkt.id);
              if (pkt.kind === 'spot' && pkt.expiresAt > nowTs) {
                incomingSpots.push(pkt);
              } else if (pkt.kind === 'amber' && pkt.expiresAt > nowTs) {
                incomingFlashes.push(pkt);
              }
            }
            if (incomingSpots.length > 0) {
              setSpotPackets((prev) => {
                const map = new Map(prev.map((p) => [p.id, p]));
                for (const sp of incomingSpots) {
                  if (!hiddenSpotIdsRef.current.has(sp.id)) map.set(sp.id, sp);
                }
                const list = Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
                return list.length > 28 ? list.slice(list.length - 28) : list;
              });
            }
            if (incomingFlashes.length > 0) {
              setFlashAlertPackets((prev) => {
                const map = new Map(prev.map((p) => [p.id, p]));
                for (const fl of incomingFlashes) {
                  map.set(fl.id, fl);
                }
                const list = Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
                return list.length > 20 ? list.slice(list.length - 20) : list;
              });
            }
            for (const rp of incomingReacts) {
              void handleIncomingPacket(rp);
            }
          }
          return;
        }

        if (msg.type === 'mesh:band_sync' && Array.isArray(msg.packets)) {
          const incoming = msg.packets as MeshPacket[];
          const incomingSpots: MeshPacket[] = [];
          const incomingFlashes: MeshPacket[] = [];
          const incomingReacts: MeshPacket[] = [];
          const nowTs = Date.now();
          for (const pkt of incoming) {
            if (pkt.kind === 'spot_react' && pkt.expiresAt > nowTs && pkt.bandId === bandIdRef.current) {
              incomingReacts.push(pkt);
              continue;
            }
            playedIdsRef.current.add(pkt.id);
            consumedPushIdsRef.current.add(pkt.id);
            if (pkt.kind === 'spot' && pkt.expiresAt > nowTs) {
              incomingSpots.push(pkt);
            } else if (pkt.kind === 'amber' && pkt.expiresAt > nowTs) {
              incomingFlashes.push(pkt);
            }
          }
          if (incomingSpots.length > 0) {
            setSpotPackets((prev) => {
              const map = new Map(prev.map((p) => [p.id, p]));
              for (const sp of incomingSpots) {
                if (!hiddenSpotIdsRef.current.has(sp.id)) map.set(sp.id, sp);
              }
              const list = Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
              return list.length > 28 ? list.slice(list.length - 28) : list;
            });
          }
          if (incomingFlashes.length > 0) {
            setFlashAlertPackets((prev) => {
              const map = new Map(prev.map((p) => [p.id, p]));
              for (const fl of incomingFlashes) {
                map.set(fl.id, fl);
              }
              const list = Array.from(map.values()).sort((a, b) => a.createdAt - b.createdAt);
              return list.length > 20 ? list.slice(list.length - 20) : list;
            });
          }
          for (const rp of incomingReacts) {
            void handleIncomingPacket(rp);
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
      unsubscribeNativePlaybackFallback();
      unsubscribeNativeAck();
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
      payload: Record<string, unknown> & {
        text?: string;
        base64?: string;
        mimeType?: string;
        route?: unknown;
        waypoint?: unknown;
        beacon?: unknown;
        spot?: unknown;
        gender?: UserGender;
      },
      ttlSeconds: number,
      durationMs?: number,
      targetBandId?: BandId
    ): Promise<boolean> => {
      if (isOfflineRef.current) return false;

      const txBandId = targetBandId ?? bandIdRef.current;
      // Enforce strictly that live squad beacons ONLY transmit on Private Bands
      if (kind === 'beacon' && !isPrivateBandId(txBandId)) {
        return false;
      }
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

  useEffect(() => {
    sendPacketRef.current = sendPacket;
  }, [sendPacket]);

  const requestRadarLink = useCallback(
    async (targetDeviceId: string = '*') => {
      if (isOfflineRef.current) return;
      if (targetDeviceId === '*') {
        // Group-wide broadcast invites are strictly allowed only inside private bands
        if (!isPrivateBandId(bandIdRef.current)) return;
        const until = Date.now() + 95_000;
        groupRadarInviteUntilRef.current = until;
        setGroupRadarInviteUntil(until);
      } else {
        if (!targetDeviceId || targetDeviceId === deviceIdRef.current) return;
        outgoingRadarTargetsRef.current.add(targetDeviceId);
        setOutgoingRadarTargetIds(Array.from(outgoingRadarTargetsRef.current));
      }
      await sendPacket('radar_req', {targetDeviceId}, 45);
    },
    [sendPacket]
  );

  const requestRadarLinkMany = useCallback(
    async (targetDeviceIds: string[]) => {
      if (isOfflineRef.current) return;
      const uniqueTargets = Array.from(new Set(targetDeviceIds)).filter(
        (id) =>
          Boolean(id) &&
          id !== '*' &&
          id !== deviceIdRef.current &&
          !linkedRadarPeersRef.current[id]
      );
      if (uniqueTargets.length === 0) return;
      for (const id of uniqueTargets) {
        outgoingRadarTargetsRef.current.add(id);
      }
      setOutgoingRadarTargetIds(Array.from(outgoingRadarTargetsRef.current));
      await Promise.all(
        uniqueTargets.map((targetDeviceId) => sendPacket('radar_req', {targetDeviceId}, 45))
      );
    },
    [sendPacket]
  );

  const acceptRadarRequest = useCallback(
    async (requestId: string): Promise<string | null> => {
      if (isOfflineRef.current) return null;
      const req = incomingRadarRequestsRef.current.find((r) => r.id === requestId);
      if (!req || req.bandId !== bandIdRef.current) return null;

      setIncomingRadarRequests((prev) => {
        const next = prev.filter((r) => r.id !== requestId && r.fromDeviceId !== req.fromDeviceId);
        incomingRadarRequestsRef.current = next;
        return next;
      });
      setLinkedRadarPeers((prev) => {
        const next: Record<string, LinkedRadarPeer> = {
          ...prev,
          [req.fromDeviceId]: {
            deviceId: req.fromDeviceId,
            callsign: req.fromCallsign,
            bandId: req.bandId,
            linkedAt: Date.now(),
            hasPos: false,
          },
        };
        linkedRadarPeersRef.current = next;
        return next;
      });
      await sendPacket('radar_accept', {targetDeviceId: req.fromDeviceId}, 35);
      return req.fromDeviceId;
    },
    [sendPacket]
  );

  const rejectRadarRequest = useCallback(
    async (requestId: string) => {
      const req = incomingRadarRequestsRef.current.find((r) => r.id === requestId);
      setIncomingRadarRequests((prev) => {
        const next = prev.filter((r) => r.id !== requestId);
        incomingRadarRequestsRef.current = next;
        return next;
      });
      if (req && req.mode === 'direct' && !isOfflineRef.current) {
        await sendPacket('radar_reject', {targetDeviceId: req.fromDeviceId}, 25);
      }
    },
    [sendPacket]
  );

  const unlinkRadarPeer = useCallback(
    async (peerDeviceId: string) => {
      const wasPending = outgoingRadarTargetsRef.current.delete(peerDeviceId);
      if (wasPending) {
        setOutgoingRadarTargetIds(Array.from(outgoingRadarTargetsRef.current));
      }
      const wasLinked = Boolean(linkedRadarPeersRef.current[peerDeviceId]);
      if (wasLinked) {
        setLinkedRadarPeers((prev) => {
          const next = {...prev};
          delete next[peerDeviceId];
          linkedRadarPeersRef.current = next;
          return next;
        });
      }
      if ((wasLinked || wasPending) && !isOfflineRef.current) {
        await sendPacket('radar_stop', {targetDeviceId: peerDeviceId}, 25);
      }
    },
    [sendPacket]
  );

  const stopAllRadarLinks = useCallback(async () => {
    const hadLinks = Object.keys(linkedRadarPeersRef.current).length > 0;
    const hadOutgoing =
      outgoingRadarTargetsRef.current.size > 0 || groupRadarInviteUntilRef.current > 0;
    linkedRadarPeersRef.current = {};
    outgoingRadarTargetsRef.current.clear();
    groupRadarInviteUntilRef.current = 0;
    setLinkedRadarPeers({});
    setOutgoingRadarTargetIds([]);
    setGroupRadarInviteUntil(0);
    if ((hadLinks || hadOutgoing) && !isOfflineRef.current) {
      await sendPacket('radar_stop', {targetDeviceId: '*'}, 25);
    }
  }, [sendPacket]);

  const sendRadarPosition = useCallback(
    async (lat: number, lng: number, accM: number, headingDeg: number) => {
      if (isOfflineRef.current) return;
      const recipients = Object.keys(linkedRadarPeersRef.current);
      if (recipients.length === 0) return;
      await sendPacket(
        'radar_pos',
        {
          recipients,
          pos: {
            lat,
            lng,
            accM: Math.round(accM),
            headingDeg: Math.round(headingDeg),
          },
        },
        20
      );
    },
    [sendPacket]
  );

  const publishSocialSpot = useCallback(
    async (
      category: SocialSpotCategoryId,
      note: string,
      lat: number,
      lng: number,
      accM: number,
      photoBase64: string,
      mimeType: string
    ): Promise<boolean> => {
      if (isOfflineRef.current) return false;
      if (!photoBase64 || photoBase64.length < 32) return false;
      return sendPacket(
        'spot',
        {
          spot: {
            category,
            note: sanitizeSpotNote(note),
            lat,
            lng,
            accM: Math.round(accM),
            photoBase64,
            mimeType: mimeType.startsWith('image/') ? mimeType : 'image/jpeg',
          },
          ...(genderRef.current ? {gender: genderRef.current} : {}),
        },
        SPOT_TTL_SECONDS
      );
    },
    [sendPacket]
  );

  const removeLocalSocialSpot = useCallback((spotId: string) => {
    hiddenSpotIdsRef.current.add(spotId);
    setSpotPackets((prev) => prev.filter((p) => p.id !== spotId));
    setSocialSpots((prev) => prev.filter((s) => s.id !== spotId));
    setSpotReactions((prev) => {
      if (!(spotId in prev)) return prev;
      const next = {...prev};
      delete next[spotId];
      return next;
    });
  }, []);

  const toggleSpotReaction = useCallback(
    async (spotId: string, reactionId: SpotReactionId, spotExpiresAt: number): Promise<void> => {
      if (isOfflineRef.current) return;
      const selfId = deviceIdRef.current;
      const list = spotReactionsRef.current[spotId]?.[reactionId] ?? [];
      const alreadyActive = list.includes(selfId);
      const ttlSeconds = Math.max(
        30,
        Math.min(SPOT_TTL_SECONDS, Math.ceil((spotExpiresAt - Date.now()) / 1000))
      );
      await sendPacket(
        'spot_react',
        {spotId, reactionId, active: !alreadyActive},
        ttlSeconds
      );
    },
    [sendPacket]
  );

  const clearLastAcceptedRadarEvent = useCallback(() => {
    setLastAcceptedRadarEvent(null);
  }, []);

  const wipeLocalEphemeralFeed = useCallback(() => {
    stopActiveAudioPlayback();
    void stopNativeAudioPlayback();
    setPlayingPacketId(null);
    setRawPackets((prev) => prev.filter((p) => p.bandId !== bandId));
    setSpotPackets((prev) => prev.filter((p) => p.bandId !== bandId));
    spotReactionsRef.current = {};
    setSpotReactions({});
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
    gender,
    setUserGender,
    peerGenders,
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
    socialSpots,
    flashAlerts,
    spotReactions,
    publishSocialSpot,
    toggleSpotReaction,
    removeLocalSocialSpot,
    activePush,
    dismissActivePush,
    playingPacketId,
    ackedPacketIds,
    incomingSharedMapPacket,
    clearIncomingSharedMapPacket: () => setIncomingSharedMapPacket(null),
    squadBeacons,
    groupPeers,
    incomingRadarRequests,
    outgoingRadarTargetIds,
    groupRadarInviteUntil,
    linkedRadarPeers: Object.values(linkedRadarPeers),
    lastAcceptedRadarEvent,
    clearLastAcceptedRadarEvent,
    requestRadarLink,
    requestRadarLinkMany,
    acceptRadarRequest,
    rejectRadarRequest,
    unlinkRadarPeer,
    stopAllRadarLinks,
    sendRadarPosition,
    audioAutoplayBlocked,
    unlockSpeaker,
    renameFeedback,
    clearRenameFeedback: () => setRenameFeedback(null),
    renameCallsign,
    sendPacket,
    wipeLocalEphemeralFeed,
  };
}

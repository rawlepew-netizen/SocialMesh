import React, {useCallback, useEffect, useMemo, useRef, useState} from 'react';
import {
  ArrowUpCircle,
  BatteryCharging,
  Check,
  EyeOff,
  Flashlight,
  Lock,
  LogOut,
  MapPin,
  QrCode,
  Radar,
  Radio,
  Shield,
  Unlock,
  UserPlus,
  Users,
  WifiOff,
  X,
} from 'lucide-react';
import {
  getBandSpec,
  type BandId,
  type PrivateBandConfig,
} from './lib/bands';
import {getBandCipherCode} from './lib/crypto';
import {getPeerColor} from './lib/peerColors';
import {triggerRadarProximityPulse, triggerSpotDoubleVibration} from './lib/audioRadio';
import {haversineMeters} from './lib/tacticalMap';
import {
  FLASH_ALERT_TTL_SECONDS,
  getSocialSpotCategory,
  type FlashAlertPreset,
} from './lib/socialSpots';
import {useMeshNetwork} from './hooks/useMeshNetwork';
import {useTacticalNav} from './hooks/useTacticalNav';
import {useOnlineStatus} from './hooks/usePWAInstall';
import {useGithubAutoUpdate} from './hooks/useGithubAutoUpdate';
import {isNativeAndroidApp} from './lib/nativeMeshBridge';
import {PWAInstallButton} from './components/PWAInstallButton';
import {BandSelector} from './components/BandSelector';
import {EphemeralFeed} from './components/EphemeralFeed';
import {EphemeralPushOverlay} from './components/EphemeralPushOverlay';
import {WalkieTalkieDeck} from './components/WalkieTalkieDeck';
import {AmberComposerModal} from './components/AmberComposerModal';
import {SporeBluetoothPanel} from './components/SporeBluetoothPanel';
import {IdentityPanel} from './components/IdentityPanel';
import {PrivateBandModal} from './components/PrivateBandModal';
import {FestivalRadarPanel} from './components/FestivalRadarPanel';
import {SocialSpotRadarMap} from './components/SocialSpotRadarMap';
import {GenderGateModal} from './components/GenderGateModal';
import {MorsePanel} from './components/MorsePanel';

type MobileTab = 'radio' | 'mapa' | 'radar' | 'morse' | 'grupos' | 'perfil';

export default function App() {
  const [mobileTab, setMobileTab] = useState<MobileTab>('radio');
  const [selectedRadarPeerId, setSelectedRadarPeerId] = useState<string | null>(null);
  const [acceptedBanner, setAcceptedBanner] = useState<{peerId: string; callsign: string} | null>(
    null
  );
  const [amberModalOpen, setAmberModalOpen] = useState(false);
  const [focusedFlashId, setFocusedFlashId] = useState<string | null>(null);
  const [privateModalOpen, setPrivateModalOpen] = useState(false);
  const [sharePrivateTarget, setSharePrivateTarget] = useState<PrivateBandConfig | null>(null);
  const [privacyLocked, setPrivacyLocked] = useState(false);
  const [lockReason, setLockReason] = useState<'focus' | 'capture'>('focus');
  const [isBatterySaver, setIsBatterySaver] = useState(false);
  const [proximityVibeOn, setProximityVibeOn] = useState(true);
  const [nearbySpotAlert, setNearbySpotAlert] = useState<{
    spotId: string;
    label: string;
    distM: number;
  } | null>(null);
  const [meshStatusToast, setMeshStatusToast] = useState<string | null>(null);

  const suppressShieldRef = useRef(false);
  const meshToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const alertedSpotsRef = useRef<Map<string, boolean>>(new Map());
  const isBrowserOnline = useOnlineStatus();
  const isNativeAndroid = isNativeAndroidApp();
  const nav = useTacticalNav(isBatterySaver);

  const {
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
    isVibrationOnly,
    setIsVibrationOnly,
    connectionState,
    nativeMeshStatus,
    reconnectMesh,
    decodedMessages,
    socialSpots,
    flashAlerts,
    spotReactions,
    publishSocialSpot,
    toggleSpotReaction,
    activePush,
    dismissActivePush,
    playingPacketId,
    ackedPacketIds,
    incomingRadarRequests,
    outgoingRadarTargetIds,
    linkedRadarPeers,
    lastAcceptedRadarEvent,
    clearLastAcceptedRadarEvent,
    requestRadarLink,
    acceptRadarRequest,
    rejectRadarRequest,
    unlinkRadarPeer,
    stopAllRadarLinks,
    sendRadarPosition,
    audioAutoplayBlocked,
    unlockSpeaker,
    renameFeedback,
    clearRenameFeedback,
    renameCallsign,
    sendPacket,
    wipeLocalEphemeralFeed,
  } = useMeshNetwork('public');

  const activeBand = getBandSpec(bandId, privateBands);
  const activePrivateConfig = privateBands.find((p) => p.bandId === bandId) ?? null;
  const selfColor = getPeerColor(deviceId);
  const githubUpdate = useGithubAutoUpdate(isRadioOffline);
  const linkedPeerIds = useMemo(
    () => linkedRadarPeers.map((p) => p.deviceId),
    [linkedRadarPeers]
  );

  const navRef = useRef(nav);
  useEffect(() => {
    navRef.current = nav;
  }, [nav]);

  // Mutual-consent circular GPS Radar live position broadcaster (ONLY for accepted peers)
  const linkedCount = linkedRadarPeers.length;
  useEffect(() => {
    if (linkedCount === 0 || isRadioOffline) return;

    const emitRadarPos = () => {
      const cur = navRef.current;
      if (!cur.hasFix) return;
      void sendRadarPosition(cur.lat, cur.lng, cur.accuracyM, cur.headingDeg);
    };

    emitRadarPos();
    const timer = setInterval(emitRadarPos, isBatterySaver ? 10_000 : 3500);
    return () => clearInterval(timer);
  }, [linkedCount, isRadioOffline, isBatterySaver, bandId, nav.hasFix, sendRadarPosition]);

  // Closest accepted radar peer distance -> Geiger-style proximity vibration alerts (<= 60m)
  const closestProximityM = useMemo(() => {
    if (!nav.hasFix || linkedCount === 0 || isRadioOffline) return null;
    const now = Date.now();
    let minD: number | null = null;
    for (const peer of linkedRadarPeers) {
      if (
        !peer.hasPos ||
        typeof peer.lat !== 'number' ||
        typeof peer.lng !== 'number' ||
        (typeof peer.updatedAt === 'number' && now - peer.updatedAt > 45_000)
      ) {
        continue;
      }
      const d = haversineMeters(nav.lat, nav.lng, peer.lat, peer.lng);
      if (minD === null || d < minD) minD = d;
    }
    return minD;
  }, [nav.hasFix, nav.lat, nav.lng, linkedCount, linkedRadarPeers, isRadioOffline]);

  const closestProximityRef = useRef<number | null>(closestProximityM);
  useEffect(() => {
    closestProximityRef.current = closestProximityM;
  }, [closestProximityM]);

  const proximityIntervalMs =
    closestProximityM === null || closestProximityM > 60
      ? null
      : closestProximityM <= 8
        ? 360
        : closestProximityM <= 18
          ? 720
          : closestProximityM <= 35
            ? 1350
            : 2400;

  useEffect(() => {
    if (proximityIntervalMs === null || !proximityVibeOn || isRadioOffline) return;
    if (closestProximityRef.current !== null) {
      triggerRadarProximityPulse(closestProximityRef.current);
    }
    const timer = setInterval(() => {
      if (closestProximityRef.current !== null) {
        triggerRadarProximityPulse(closestProximityRef.current);
      }
    }, proximityIntervalMs);
    return () => clearInterval(timer);
  }, [proximityIntervalMs, proximityVibeOn, isRadioOffline]);

  // Ghost map spots within 20m -> trigger exact double-vibration once per spot entry
  useEffect(() => {
    if (!nav.hasFix || isRadioOffline) return;
    const now = Date.now();
    const tracked = alertedSpotsRef.current;
    const liveIds = new Set<string>();
    let triggeredSpot: {spotId: string; label: string; distM: number} | null = null;

    for (const spot of socialSpots) {
      if (spot.expiresAt <= now) continue;
      liveIds.add(spot.id);
      if (spot.senderDeviceId === deviceId) continue;

      const distM = haversineMeters(nav.lat, nav.lng, spot.lat, spot.lng);
      const wasInside = tracked.get(spot.id) === true;

      if (distM < 20 && !wasInside) {
        tracked.set(spot.id, true);
        if (!triggeredSpot) {
          const cat = getSocialSpotCategory(spot.category);
          triggeredSpot = {
            spotId: spot.id,
            label: spot.note.trim() || `${cat.emoji} ${cat.label}`,
            distM,
          };
        }
      } else if (distM > 35 && wasInside) {
        tracked.set(spot.id, false);
      }
    }

    for (const key of tracked.keys()) {
      if (!liveIds.has(key)) tracked.delete(key);
    }

    if (triggeredSpot) {
      triggerSpotDoubleVibration();
      setNearbySpotAlert(triggeredSpot);
    }
  }, [deviceId, isRadioOffline, nav.hasFix, nav.lat, nav.lng, socialSpots]);

  useEffect(() => {
    if (!nearbySpotAlert) return;
    const t = setTimeout(() => setNearbySpotAlert(null), 5500);
    return () => clearTimeout(t);
  }, [nearbySpotAlert]);

  // Exit radar tab immediately if all peers left or radar was cancelled
  useEffect(() => {
    if (linkedCount === 0 && mobileTab === 'radar') {
      setMobileTab('radio');
    }
  }, [linkedCount, mobileTab]);

  // Automatically jump straight into the Radar on the initiator's device as soon as a friend accepts
  useEffect(() => {
    if (!lastAcceptedRadarEvent) return;
    const {peerId, callsign: peerName} = lastAcceptedRadarEvent;
    setSelectedRadarPeerId(peerId);
    setMobileTab('radar');
    setAcceptedBanner({peerId, callsign: peerName});

    const cur = navRef.current;
    if (cur.hasFix) {
      void sendRadarPosition(cur.lat, cur.lng, cur.accuracyM, cur.headingDeg);
    }

    requestAnimationFrame(() => {
      const el = document.getElementById('panel-radar');
      if (el) el.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    });

    clearLastAcceptedRadarEvent();
  }, [lastAcceptedRadarEvent, clearLastAcceptedRadarEvent, sendRadarPosition]);

  useEffect(() => {
    if (!acceptedBanner) return;
    const timer = setTimeout(() => setAcceptedBanner(null), 5500);
    return () => clearTimeout(timer);
  }, [acceptedBanner]);

  // Clear selected radar target when switching bands
  useEffect(() => {
    setSelectedRadarPeerId(null);
  }, [bandId]);

  const handleOpenRadarPeer = useCallback((peerId: string) => {
    setSelectedRadarPeerId(peerId);
    setMobileTab('radar');
    requestAnimationFrame(() => {
      const el = document.getElementById('panel-radar');
      if (el) el.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    });
  }, []);

  // Accepting an invite ALWAYS enters the Radar directly on both sides
  const handleAcceptRadar = useCallback(
    async (requestId: string) => {
      const peerId = await acceptRadarRequest(requestId);
      if (peerId) {
        setSelectedRadarPeerId(peerId);
        const cur = navRef.current;
        if (cur.hasFix) {
          void sendRadarPosition(cur.lat, cur.lng, cur.accuracyM, cur.headingDeg);
        }
        setMobileTab('radar');
        requestAnimationFrame(() => {
          const el = document.getElementById('panel-radar');
          if (el) el.scrollIntoView({behavior: 'smooth', block: 'nearest'});
        });
      }
    },
    [acceptRadarRequest, sendRadarPosition]
  );

  const handleStopAndExitRadar = useCallback(async () => {
    await stopAllRadarLinks();
    setSelectedRadarPeerId(null);
    setMobileTab('radio');
  }, [stopAllRadarLinks]);

  const setSuppressFocusShield = useCallback((suppress: boolean) => {
    suppressShieldRef.current = suppress;
  }, []);

  // Unlock browser audio on first user tap so incoming voice auto-plays
  useEffect(() => {
    const handleFirstGesture = () => {
      unlockSpeaker();
    };
    window.addEventListener('pointerdown', handleFirstGesture, {once: true, passive: true});
    window.addEventListener('keydown', handleFirstGesture, {once: true, passive: true});
    return () => {
      window.removeEventListener('pointerdown', handleFirstGesture);
      window.removeEventListener('keydown', handleFirstGesture);
    };
  }, [unlockSpeaker]);

  // Anti-screenshot & focus-loss privacy curtain
  useEffect(() => {
    const handleBlur = () => {
      if (suppressShieldRef.current) return;
      setLockReason('focus');
      setPrivacyLocked(true);
    };

    const handleFocus = () => {
      if (lockReason === 'focus') {
        setPrivacyLocked(false);
      }
    };

    const handleVisibility = () => {
      if (document.visibilityState === 'hidden' && !suppressShieldRef.current) {
        setLockReason('focus');
        setPrivacyLocked(true);
      } else if (document.visibilityState === 'visible' && lockReason === 'focus') {
        setPrivacyLocked(false);
      }
    };

    const handleKeyDown = (e: KeyboardEvent) => {
      const isPrintScreen = e.key === 'PrintScreen' || e.code === 'PrintScreen';
      const isMacShot = e.metaKey && e.shiftKey && ['3', '4', '5'].includes(e.key);
      const isWinSnip = (e.metaKey || e.ctrlKey) && e.shiftKey && e.key.toLowerCase() === 's';

      if (isPrintScreen || isMacShot || isWinSnip) {
        e.preventDefault();
        setLockReason('capture');
        setPrivacyLocked(true);
      }
    };

    window.addEventListener('blur', handleBlur);
    window.addEventListener('focus', handleFocus);
    document.addEventListener('visibilitychange', handleVisibility);
    window.addEventListener('keydown', handleKeyDown);

    return () => {
      window.removeEventListener('blur', handleBlur);
      window.removeEventListener('focus', handleFocus);
      document.removeEventListener('visibilitychange', handleVisibility);
      window.removeEventListener('keydown', handleKeyDown);
    };
  }, [lockReason]);

  const handleSendChat = useCallback(
    async (text: string) => {
      await sendPacket('chat', {text: text.slice(0, 420), ...(gender ? {gender} : {})}, 1800);
    },
    [sendPacket, gender]
  );

  const handleSendVoice = async (base64: string, mimeType: string, durationMs: number) => {
    await sendPacket('voice', {base64, mimeType}, 60, durationMs);
  };

  const handleSendPhoto = async (base64: string, mimeType: string, ttlSeconds: number) => {
    await sendPacket('photo', {base64, mimeType}, ttlSeconds);
  };

  const handleSendBuzz = async (
    preset: FlashAlertPreset,
    lat: number,
    lng: number,
    accM: number
  ): Promise<boolean> => {
    return sendPacket(
      'amber',
      {
        text: `${preset.emoji} ${preset.text}`,
        flash: {
          presetId: preset.id,
          emoji: preset.emoji,
          color: preset.color,
          lat,
          lng,
          accM,
        },
      },
      FLASH_ALERT_TTL_SECONDS
    );
  };

  const navigateToSection = (tab: MobileTab, elementId?: string) => {
    setMobileTab(tab);
    const targetId = elementId ?? `panel-${tab}`;
    requestAnimationFrame(() => {
      const el = document.getElementById(targetId);
      if (el) {
        el.scrollIntoView({behavior: 'smooth', block: 'nearest'});
      }
    });
  };

  const handleGoToFlashMap = useCallback((flashId: string) => {
    setFocusedFlashId(flashId);
    setMobileTab('mapa');
    requestAnimationFrame(() => {
      const el = document.getElementById('panel-mapa');
      if (el) {
        el.scrollIntoView({behavior: 'smooth', block: 'nearest'});
      }
    });
  }, []);

  const handleClearFocusedFlash = useCallback(() => {
    setFocusedFlashId(null);
  }, []);

  const handleSelectBand = (id: BandId) => {
    setBandId(id);
    if (mobileTab === 'grupos') setMobileTab('radio');
  };

  const openNewPrivateBandModal = () => {
    setSharePrivateTarget(null);
    setPrivateModalOpen(true);
  };

  const openSharePrivateQr = (priv: PrivateBandConfig) => {
    setSharePrivateTarget(priv);
    setPrivateModalOpen(true);
  };

  const pendingInviteCount = incomingRadarRequests.length;
  const activeSpotCount = socialSpots.length + flashAlerts.length;

  const mobileNavTabs = useMemo(() => {
    const base: Array<{id: MobileTab; label: string; Icon: typeof Radio}> = [
      {id: 'radio', label: 'Radio', Icon: Radio},
      {id: 'mapa', label: 'Mapa', Icon: MapPin},
      {id: 'morse', label: 'Morse', Icon: Flashlight},
      {id: 'grupos', label: 'Bandas', Icon: Users},
    ];
    if (linkedCount > 0) {
      base.splice(2, 0, {id: 'radar', label: 'Radar', Icon: Radar});
    }
    return base;
  }, [linkedCount]);

  return (
    <div className="min-h-screen flex flex-col festival-canvas text-[#F7F4FF]">
      {/* Anti-Capture / Focus-Loss Privacy Curtain */}
      {privacyLocked && (
        <div
          onClick={() => setPrivacyLocked(false)}
          className="fixed inset-0 z-[100] bg-[#080412] flex flex-col items-center justify-center p-6 text-center select-none"
        >
          <div className="w-16 h-16 rounded-2xl border border-[#3E2B7A] bg-[#140B2B] shadow-[0_0_32px_rgba(255,46,151,0.28)] flex items-center justify-center mb-4">
            <EyeOff className="w-8 h-8 text-[#00E5FF]" />
          </div>
          <h2 className="font-display text-2xl font-extrabold tracking-tight text-[#F7F4FF]">
            Pantalla protegida
          </h2>
          <p className="mt-2 max-w-sm text-sm text-[#BDB2DC]">
            {lockReason === 'capture'
              ? 'Se detectó un intento de captura de pantalla. Contenido temporal oculto.'
              : 'Ocultamos tus mensajes al cambiar de ventana para cuidar tu privacidad.'}
          </p>
          <button
            type="button"
            onClick={() => setPrivacyLocked(false)}
            className="mt-6 min-h-[44px] px-6 rounded-xl bg-[#BFFF00] text-[#080412] text-sm font-extrabold hover:bg-[#CCF533] transition-colors cursor-pointer"
          >
            Volver
          </button>
        </div>
      )}

      {/* Clean 3-Zone Top Bar (Radar link ONLY shown when someone has accepted) */}
      <header className="sticky top-0 z-30 border-b border-[#2B2568] bg-[#07061C]/90 backdrop-blur-md">
        <div className="h-[2.5px] w-full bg-gradient-to-r from-[#FF1E7A] via-[#FFB800] via-[#19F59E] via-[#00E5FF] to-[#5B4BFF]" />
        <div className="max-w-7xl mx-auto h-[50px] px-4 sm:px-6 flex items-center justify-between gap-6">
          <a
            href="/"
            className="font-display text-xl font-extrabold tracking-tight bg-gradient-to-r from-[#F8F7FF] via-[#FF1E7A] to-[#00E5FF] bg-clip-text text-transparent whitespace-nowrap shrink-0"
          >
            social mesh
          </a>

          <nav className="hidden lg:flex items-center gap-6 text-sm font-semibold text-[#C8C2F0]">
            <button
              type="button"
              onClick={() => navigateToSection('radio')}
              className="hover:text-[#00E5FF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Radio y Chat
            </button>
            <button
              type="button"
              onClick={() => navigateToSection('mapa')}
              className="hover:text-[#BFFF00] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Mapa
            </button>
            {linkedCount > 0 && (
              <button
                type="button"
                onClick={() => navigateToSection('radar')}
                className="text-[#19F59E] hover:text-[#66FFD0] transition-colors whitespace-nowrap shrink-0 cursor-pointer flex items-center gap-1"
              >
                <Radar className="w-3.5 h-3.5" />
                Radar activo ({linkedCount})
              </button>
            )}
            <button
              type="button"
              onClick={() => navigateToSection('morse')}
              className="hover:text-[#FF1E7A] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Morse
            </button>
            <button
              type="button"
              onClick={() => navigateToSection('grupos')}
              className="hover:text-[#9D92FF] transition-colors whitespace-nowrap shrink-0 cursor-pointer"
            >
              Bandas
            </button>
          </nav>

          <div className="flex items-center gap-2 shrink-0">
            {isBatterySaver && (
              <button
                type="button"
                onClick={() => setIsBatterySaver(false)}
                title="Modo ahorro activo · Toca para desactivar"
                className="min-h-[32px] px-2 rounded-lg border border-[#FFB800]/65 bg-[#241B05] text-[#FFD97D] text-[11px] font-bold flex items-center gap-1 cursor-pointer"
              >
                <BatteryCharging className="w-3.5 h-3.5 text-[#FFB800]" />
                <span className="hidden sm:inline">Ahorro</span>
              </button>
            )}
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => navigateToSection('perfil', 'panel-perfil-desktop')}
              aria-label="Abrir tu perfil y compartir app"
              className={`min-h-[36px] px-3 py-1 rounded-lg border text-xs font-bold text-[#F8F7FF] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 max-w-[146px] cursor-pointer ${
                mobileTab === 'perfil'
                  ? 'border-[#FF1E7A] bg-[#2C0B22]'
                  : 'border-[#2E276E] bg-[#0E0C2B] hover:border-[#FF1E7A]'
              }`}
            >
              <span
                style={{
                  backgroundColor: selfColor.neon,
                  boxShadow: `0 0 8px ${selfColor.neon}`,
                }}
                className="w-2.5 h-2.5 rounded-full shrink-0"
              />
              <span className="truncate">{callsign}</span>
            </button>
          </div>
        </div>
      </header>

      {/* Main Responsive Ephemeral Social Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 pt-4 pb-20 lg:py-6">
        {!isBrowserOnline && !isNativeAndroid && (
          <div className="mb-4 rounded-xl border border-[#FF8A00]/55 bg-[#26140B] px-4 py-2.5 text-xs font-medium text-[#FFD096] flex items-center justify-between gap-2">
            <span>Sin internet — Canal local entre pestañas y caché PWA activos.</span>
            <WifiOff className="w-4 h-4 shrink-0 text-[#FF9F2E]" />
          </div>
        )}

        {githubUpdate.updateInfo?.hasUpdate && !githubUpdate.bannerDismissed && (
          <div className="mb-4 rounded-2xl border border-[#BFFF00]/75 bg-[#172610] shadow-[0_0_24px_rgba(191,255,0,0.18)] px-4 py-2.5 flex flex-wrap items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#BFFF00] text-[#080412] flex items-center justify-center shrink-0">
                <ArrowUpCircle className="w-4 h-4" />
              </div>
              <div className="min-w-0">
                <div className="text-xs sm:text-sm font-bold text-[#F3FFC7] truncate">
                  Actualización {githubUpdate.updateInfo.tagName} disponible en GitHub
                </div>
                <div className="text-[11px] text-[#C9F060] truncate">
                  {githubUpdate.downloading && githubUpdate.downloadPercent !== null
                    ? `Descargando APK (${githubUpdate.downloadPercent}%)...`
                    : `${githubUpdate.repoSlug} · v${githubUpdate.currentVersion} → ${githubUpdate.updateInfo.tagName}`}
                </div>
              </div>
            </div>
            <div className="flex items-center gap-1.5 shrink-0">
              {isNativeAndroid && githubUpdate.updateInfo.apkUrl ? (
                <button
                  type="button"
                  disabled={githubUpdate.downloading}
                  onClick={() => void githubUpdate.installUpdate()}
                  className="min-h-[34px] px-3 rounded-xl bg-[#BFFF00] hover:bg-[#CCF533] text-[#080412] text-xs font-extrabold cursor-pointer disabled:opacity-55"
                >
                  {githubUpdate.downloading ? 'Descargando...' : 'Actualizar'}
                </button>
              ) : (
                <a
                  href={githubUpdate.updateInfo.apkUrl ?? githubUpdate.updateInfo.releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="min-h-[34px] px-3 rounded-xl bg-[#BFFF00] hover:bg-[#CCF533] text-[#080412] text-xs font-extrabold inline-flex items-center"
                >
                  Actualizar
                </a>
              )}
              <button
                type="button"
                onClick={githubUpdate.dismissBanner}
                aria-label="Cerrar aviso de actualización"
                className="min-h-[32px] min-w-[32px] rounded-lg text-[#C9F060] hover:bg-[#273E1B] flex items-center justify-center cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
          </div>
        )}

        {audioAutoplayBlocked && (
          <button
            type="button"
            onClick={unlockSpeaker}
            className="mb-4 w-full min-h-[42px] rounded-xl border border-[#BFFF00]/70 bg-[#1A2912] px-4 py-2 text-xs font-bold text-[#E4FF8F] hover:bg-[#223618] transition-colors flex items-center justify-center gap-2 cursor-pointer"
          >
            <Radio className="w-4 h-4 shrink-0 text-[#BFFF00]" />
            <span>Toca aquí para activar el altavoz automático en tiempo real</span>
          </button>
        )}

        {acceptedBanner && (
          <div className="mb-4 rounded-2xl border border-[#BFFF00] bg-[#1A2912] shadow-[0_0_24px_rgba(191,255,0,0.22)] px-4 py-2.5 flex items-center justify-between gap-2.5">
            <div className="flex items-center gap-2.5 min-w-0">
              <div className="w-8 h-8 rounded-xl bg-[#BFFF00] text-[#080412] flex items-center justify-center shrink-0">
                <Radar className="w-4 h-4" />
              </div>
              <div className="text-xs sm:text-sm font-bold text-[#F3FFC7] truncate">
                ¡{acceptedBanner.callsign} aceptó! Entrando al radar entre ambos
              </div>
            </div>
            <button
              type="button"
              onClick={() => setAcceptedBanner(null)}
              aria-label="Cerrar aviso"
              className="min-h-[32px] min-w-[32px] rounded-lg text-[#C9F060] hover:bg-[#273E1B] flex items-center justify-center shrink-0 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Incoming Mutual Encounter Invitation Banner (hidden inside Radar view where it renders inline) */}
        {pendingInviteCount > 0 && (
          <div
            className={`mb-4 space-y-2 ${
              linkedCount > 0 && mobileTab === 'radar' ? 'hidden lg:block' : 'block'
            }`}
          >
            {incomingRadarRequests.map((req) => (
              <div
                key={req.id}
                className="rounded-2xl border border-[#FF2E97] bg-[#2B0D25] shadow-[0_8px_26px_rgba(255,46,151,0.3)] px-4 py-3 flex flex-wrap items-center justify-between gap-2.5"
              >
                <div className="flex items-center gap-2.5 min-w-0">
                  <div className="w-9 h-9 rounded-xl bg-[#FF2E97] text-white flex items-center justify-center shrink-0">
                    <UserPlus className="w-4 h-4" />
                  </div>
                  <div className="min-w-0">
                    <div className="text-sm font-bold text-[#F7F4FF] truncate">
                      {req.fromCallsign} te invita a encontrarse
                    </div>
                    <div className="text-xs text-[#FFAED6]">
                      {activeBand.name} · Si aceptas, ambos entran directo al radar
                    </div>
                  </div>
                </div>
                <div className="flex items-center gap-1.5 shrink-0">
                  <button
                    type="button"
                    disabled={isRadioOffline}
                    onClick={() => void handleAcceptRadar(req.id)}
                    className="min-h-[36px] px-3.5 rounded-xl bg-[#BFFF00] hover:bg-[#CCF533] text-[#080412] text-xs font-extrabold flex items-center gap-1 cursor-pointer disabled:opacity-45"
                  >
                    <Check className="w-3.5 h-3.5" />
                    Aceptar
                  </button>
                  <button
                    type="button"
                    onClick={() => void rejectRadarRequest(req.id)}
                    aria-label="Rechazar invitación"
                    className="min-h-[36px] px-2.5 rounded-xl bg-[#160818] border border-[#FF2E97]/50 text-[#FF8DC6] text-xs font-semibold flex items-center hover:bg-[#3A1132] cursor-pointer"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            ))}
          </div>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: Public + Private Bands & Desktop Profile */}
          <div
            id="panel-grupos"
            className={`lg:col-span-3 space-y-5 ${
              mobileTab === 'grupos' ? 'block' : 'hidden lg:block'
            }`}
          >
            <BandSelector
              activeBandId={bandId}
              onSelectBand={handleSelectBand}
              privateBands={privateBands}
              onOpenCreatePrivate={openNewPrivateBandModal}
              onSharePrivateBandQr={openSharePrivateQr}
              onLeavePrivateBand={leaveAndForgetPrivateBand}
              disabled={isRadioOffline}
            />

            <div id="panel-perfil-desktop" className="hidden lg:block">
              <IdentityPanel
                deviceId={deviceId}
                callsign={callsign}
                gender={gender}
                renameFeedback={renameFeedback}
                onClearFeedback={clearRenameFeedback}
                onRenameCallsign={renameCallsign}
                onChangeGender={setUserGender}
              />
            </div>
          </div>

          {/* Center Column: Active Encounter Radar + Ephemeral Radio Chat + Walkie-Talkie + Social Spot Map */}
          <div
            className={`lg:col-span-6 space-y-5 ${
              mobileTab === 'radio' ||
              mobileTab === 'mapa' ||
              (linkedCount > 0 && mobileTab === 'radar')
                ? 'block'
                : 'hidden lg:block'
            }`}
          >
            {/* Active Encounter Radar: ONLY mounted & shown when at least 1 friend has accepted */}
            {linkedCount > 0 && (
              <div
                id="panel-radar"
                className={mobileTab === 'radar' ? 'block' : 'hidden lg:block'}
              >
                <FestivalRadarPanel
                  band={activeBand}
                  nav={nav}
                  isRadioOffline={isRadioOffline}
                  isBatterySaver={isBatterySaver}
                  proximityVibeOn={proximityVibeOn}
                  onToggleProximityVibe={() => setProximityVibeOn((v) => !v)}
                  closestProximityM={closestProximityM}
                  incomingRadarRequests={incomingRadarRequests}
                  linkedRadarPeers={linkedRadarPeers}
                  selectedPeerId={selectedRadarPeerId}
                  onSelectPeerId={setSelectedRadarPeerId}
                  onAcceptRadarRequest={handleAcceptRadar}
                  onRejectRadarRequest={rejectRadarRequest}
                  onUnlinkRadarPeer={unlinkRadarPeer}
                  onStopAllRadarLinks={handleStopAndExitRadar}
                />
              </div>
            )}

            <div
              id="panel-radio"
              className={mobileTab === 'radio' ? 'block' : 'hidden lg:block'}
            >
              <section className="rounded-2xl border border-[#2B2568] bg-[#0E0C2B] shadow-[0_14px_40px_rgba(4,3,20,0.62)] overflow-hidden flex flex-col">
                <div className="px-4 py-3 border-b border-[#2B2568] bg-gradient-to-r from-[#171347] via-[#0F0D32] to-[#260D2A] flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {activeBand.encrypted ? (
                        <Lock className="w-4 h-4 text-[#19F59E] shrink-0" />
                      ) : (
                        <Unlock className="w-4 h-4 text-[#FF1E7A] shrink-0" />
                      )}
                      <h1 className="font-display text-lg font-extrabold tracking-tight text-[#F8F7FF] truncate">
                        {activeBand.name} · {activeBand.codename}
                      </h1>
                    </div>
                    <div className="mt-0.5 text-xs font-mono tabular-nums text-[#C8C2F0] truncate">
                      {getBandCipherCode(bandId, privateBands)} ·{' '}
                      {activeBand.isPrivate ? 'Privada cifrada · QR' : 'Red social fantasma abierta'}
                    </div>
                  </div>

                  <div className="flex items-center gap-1.5 shrink-0">
                    {activePrivateConfig && (
                      <>
                        <button
                          type="button"
                          onClick={() => openSharePrivateQr(activePrivateConfig)}
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#432E87] bg-[#1B113B] text-[#00E5FF] text-xs font-bold flex items-center gap-1 hover:bg-[#261852] cursor-pointer"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>QR</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => leaveAndForgetPrivateBand(activePrivateConfig.bandId)}
                          title="Salir y borrar banda de caché"
                          aria-label="Salir y borrar banda de caché"
                          className="min-h-[34px] px-2.5 rounded-lg border border-[#FF4757]/55 bg-[#2A0E1B] text-[#FF7A87] text-xs font-bold flex items-center gap-1 hover:bg-[#3A1324] cursor-pointer"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Salir</span>
                        </button>
                      </>
                    )}

                    {(() => {
                      let statusTone = 'mesh-blink-gray-blue';
                      let pillLabel = 'Nodo activo';
                      let noticeText =
                        connectionState === 'connected'
                          ? `Nodo activo (${socialSpots.length + decodedMessages.length} en caché RAM).`
                          : 'Nodo activo · buscando enlace local entre dispositivos.';

                      if (isNativeAndroid) {
                        if (!nativeMeshStatus || !nativeMeshStatus.permissionsGranted) {
                          statusTone = 'border-[#FF4757]/70 bg-[#2A0E1B] text-[#FF8FA3]';
                          pillLabel = 'Permisos';
                          noticeText =
                            'Faltan permisos Bluetooth o Ubicación — toca para volver a solicitar.';
                        } else if (!nativeMeshStatus.bluetoothEnabled) {
                          statusTone = 'border-[#FF9F2E]/70 bg-[#261A0A] text-[#FFD599]';
                          pillLabel = 'BT Off';
                          noticeText = 'Bluetooth apagado — enciéndelo para enlazar con el festival.';
                        } else if (!nativeMeshStatus.locationEnabled) {
                          statusTone = 'border-[#FF9F2E]/70 bg-[#261A0A] text-[#FFD599]';
                          pillLabel = 'GPS Off';
                          noticeText = 'Ubicación apagada — actívala para detectar nodos Bluetooth P2P.';
                        } else if (isRadioOffline) {
                          statusTone =
                            'border-[#C084FC]/70 bg-[#22123E] text-[#E6CEFF] hover:bg-[#2E1952]';
                          pillLabel =
                            nativeMeshStatus.connectedPeers > 0
                              ? `Nodo activo · ${nativeMeshStatus.connectedPeers}`
                              : 'Nodo activo';
                          noticeText = `Nodo activo para los demás (sin recibir mensajes) · ${nativeMeshStatus.connectedPeers} enlazado(s) · ${nativeMeshStatus.cachedPackets} en caché RAM.`;
                        } else if (nativeMeshStatus.connectedPeers >= 1) {
                          statusTone =
                            'border-[#BFFF00] bg-[#1A2912] text-[#BFFF00] hover:bg-[#233818]';
                          pillLabel = `Nodo activo · ${nativeMeshStatus.connectedPeers}`;
                          noticeText = `${nativeMeshStatus.connectedPeers} nodo(s) Bluetooth conectado(s) · ${nativeMeshStatus.cachedPackets} paquetes en relevo RAM.`;
                        } else if (nativeMeshStatus.discoveredPeers > 0) {
                          statusTone =
                            'border-[#00E5FF] bg-[#082230] text-[#00E5FF] hover:bg-[#0D3044]';
                          pillLabel = 'Nodo activo';
                          noticeText = `${nativeMeshStatus.discoveredPeers} teléfono(s) detectado(s) cerca, enlazando Bluetooth...`;
                        } else {
                          pillLabel = 'Nodo activo';
                          noticeText = `Nodo activo buscando compañeros (${nativeMeshStatus.cachedPackets} en caché RAM).`;
                        }
                      } else if (isRadioOffline) {
                        statusTone = 'border-[#C084FC]/70 bg-[#22123E] text-[#E6CEFF]';
                        pillLabel = 'Nodo activo';
                        noticeText = 'Nodo activo para los demás (sin recibir mensajes nuevos).';
                      } else if (connectionState === 'connected') {
                        statusTone =
                          'border-[#00E5FF] bg-[#082230] text-[#00E5FF] hover:bg-[#0D3044]';
                        pillLabel = 'Nodo activo';
                      }

                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (isNativeAndroid) {
                              void reconnectMesh();
                            }
                            if (meshToastTimerRef.current) {
                              clearTimeout(meshToastTimerRef.current);
                            }
                            setMeshStatusToast(noticeText);
                            meshToastTimerRef.current = setTimeout(() => {
                              setMeshStatusToast(null);
                            }, 4200);
                          }}
                          title={noticeText}
                          aria-label={`Estado de enlace Bluetooth: ${noticeText}`}
                          className={`min-h-[34px] px-2.5 rounded-lg border flex items-center justify-center gap-1.5 text-[11px] font-mono font-bold transition-colors shrink-0 cursor-pointer ${statusTone}`}
                        >
                          <Radio className="w-3.5 h-3.5 shrink-0" />
                          <span>{pillLabel}</span>
                        </button>
                      );
                    })()}
                  </div>
                </div>

                {meshStatusToast && (
                  <div className="px-4 py-2 border-b border-[#2A1C52] bg-[#0D1E2B] text-xs text-[#9EEFFF] flex items-center justify-between gap-2">
                    <span>{meshStatusToast}</span>
                    <button
                      type="button"
                      onClick={() => setMeshStatusToast(null)}
                      aria-label="Cerrar estado Bluetooth"
                      className="text-[#9EEFFF] hover:text-white cursor-pointer"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </div>
                )}

                <EphemeralFeed
                  band={activeBand}
                  messages={decodedMessages}
                  selfDeviceId={deviceId}
                  playingPacketId={playingPacketId}
                  ackedPacketIds={ackedPacketIds}
                  isVibrationOnly={isVibrationOnly}
                  isRadioOffline={isRadioOffline}
                  peerGenders={peerGenders}
                  linkedPeerIds={linkedPeerIds}
                  outgoingRadarTargetIds={outgoingRadarTargetIds}
                  onRequestRadarLink={requestRadarLink}
                  onOpenRadarPeer={handleOpenRadarPeer}
                />

                <WalkieTalkieDeck
                  band={activeBand}
                  isRadioOffline={isRadioOffline}
                  isVibrationOnly={isVibrationOnly}
                  isBatterySaver={isBatterySaver}
                  onToggleOffline={() => setIsRadioOffline((v) => !v)}
                  onToggleVibrationOnly={() => setIsVibrationOnly((v) => !v)}
                  onToggleBatterySaver={() => setIsBatterySaver((v) => !v)}
                  onSendChat={handleSendChat}
                  onSendVoice={handleSendVoice}
                  onSendPhoto={handleSendPhoto}
                  onOpenAmberComposer={() => setAmberModalOpen(true)}
                  onWipeFeed={wipeLocalEphemeralFeed}
                  onSuppressFocusShield={setSuppressFocusShield}
                />
              </section>
            </div>

            <div
              id="panel-mapa"
              className={mobileTab === 'mapa' ? 'block' : 'hidden lg:block'}
            >
              <SocialSpotRadarMap
                band={activeBand}
                nav={nav}
                selfDeviceId={deviceId}
                isRadioOffline={isRadioOffline}
                spots={socialSpots}
                flashAlerts={flashAlerts}
                focusedFlashId={focusedFlashId}
                onClearFocusedFlash={handleClearFocusedFlash}
                spotReactions={spotReactions}
                nearbySpotAlert={nearbySpotAlert}
                linkedPeerIds={linkedPeerIds}
                outgoingRadarTargetIds={outgoingRadarTargetIds}
                onPublishSpot={publishSocialSpot}
                onToggleSpotReaction={toggleSpotReaction}
                onRequestRadarLink={requestRadarLink}
                onOpenRadarPeer={handleOpenRadarPeer}
                onSuppressFocusShield={setSuppressFocusShield}
              />
            </div>
          </div>

          {/* Right Column: Synchronized Morse Cam + Automatic Bluetooth Mesh */}
          <div className="lg:col-span-3 space-y-5">
            <div
              id="panel-morse"
              className={mobileTab === 'morse' ? 'block' : 'hidden lg:block'}
            >
              <MorsePanel
                isActive={
                  mobileTab === 'morse' &&
                  gender !== null &&
                  !privacyLocked &&
                  !amberModalOpen &&
                  !privateModalOpen
                }
                onSuppressFocusShield={setSuppressFocusShield}
              />
            </div>

            <div
              id="panel-perfil"
              className={`lg:hidden ${mobileTab === 'perfil' ? 'block' : 'hidden'}`}
            >
              <IdentityPanel
                deviceId={deviceId}
                callsign={callsign}
                gender={gender}
                renameFeedback={renameFeedback}
                onClearFeedback={clearRenameFeedback}
                onRenameCallsign={renameCallsign}
                onChangeGender={setUserGender}
              />
            </div>

            <div
              id="panel-compartir"
              className={
                mobileTab === 'perfil' || mobileTab === 'grupos' ? 'block' : 'hidden lg:block'
              }
            >
              <SporeBluetoothPanel
                callsign={callsign}
                band={activeBand}
                isNativeAndroid={isNativeAndroid}
                githubUpdate={githubUpdate}
                onSuppressFocusShield={setSuppressFocusShield}
              />
            </div>
          </div>
        </div>
      </main>

      {/* Fixed Compact Mobile Bottom Tab Bar (Radar tab strictly absent unless accepted) */}
      <nav
        aria-label="Navegación principal"
        className="fixed bottom-0 inset-x-0 z-30 lg:hidden border-t border-[#2B2568] bg-[#07061C]/95 backdrop-blur-md pb-safe"
      >
        <div
          className={`grid h-14 max-w-lg mx-auto px-1 ${
            mobileNavTabs.length === 5 ? 'grid-cols-5' : 'grid-cols-4'
          }`}
        >
          {mobileNavTabs.map(({id, label, Icon}) => {
            const active = mobileTab === id;
            const showActiveRadarDot = id === 'radar' && linkedCount > 0;
            const showSpotBadge = id === 'mapa' && activeSpotCount > 0;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setMobileTab(id)}
                className={`relative flex flex-col items-center justify-center gap-0.5 text-[11px] font-bold transition-colors cursor-pointer ${
                  active
                    ? id === 'mapa'
                      ? 'text-[#00E5FF]'
                      : id === 'radar'
                        ? 'text-[#BFFF00]'
                        : 'text-[#FF2E97]'
                    : id === 'radar'
                      ? 'text-[#BFFF00]'
                      : 'text-[#9689BE]'
                }`}
              >
                <span
                  className={`relative px-2.5 py-0.5 rounded-xl transition-colors ${
                    active
                      ? id === 'mapa'
                        ? 'bg-[#00E5FF]/16'
                        : id === 'radar'
                          ? 'bg-[#BFFF00]/16'
                          : 'bg-[#FF2E97]/18'
                      : ''
                  }`}
                >
                  <Icon className="w-[18px] h-[18px]" />
                  {showActiveRadarDot && (
                    <span className="absolute -top-1 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#BFFF00] text-[#080412] text-[10px] font-mono font-extrabold flex items-center justify-center">
                      {linkedCount}
                    </span>
                  )}
                  {showSpotBadge && (
                    <span className="absolute -top-1 -right-0.5 min-w-[16px] h-4 px-1 rounded-full bg-[#00E5FF] text-[#080412] text-[10px] font-mono font-extrabold flex items-center justify-center">
                      {activeSpotCount}
                    </span>
                  )}
                </span>
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </nav>

      {/* Footer */}
      <footer className="hidden lg:block border-t border-[#2B2568] bg-[#07061C]/85 py-4 px-4">
        <div className="max-w-7xl mx-auto flex items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#9E97CE]">
            <Shield className="w-3.5 h-3.5 text-[#19F59E]" />
            <span>social mesh · Red social fantasma sin señal · Todo desaparece en minutos</span>
          </div>
          <div
            aria-label="bygrind"
            className="font-display text-sm font-extrabold tracking-[0.38em] uppercase text-[#C8C2F0] select-none"
          >
            BYGRIND
          </div>
        </div>
      </footer>

      <GenderGateModal
        open={gender === null}
        initialCallsign={callsign}
        onConfirm={(chosenGender, customName) => {
          setUserGender(chosenGender);
          if (customName) {
            renameCallsign(customName);
          }
        }}
      />

      <AmberComposerModal
        open={amberModalOpen}
        band={activeBand}
        nav={nav}
        onClose={() => setAmberModalOpen(false)}
        onSendFlashAlert={handleSendBuzz}
      />

      <PrivateBandModal
        open={privateModalOpen}
        initialShareBand={sharePrivateTarget}
        onClose={() => setPrivateModalOpen(false)}
        onRegisterPrivateBand={registerPrivateBand}
        onSuppressFocusShield={setSuppressFocusShield}
      />

      <EphemeralPushOverlay
        push={activePush}
        selfCallsign={callsign}
        onDismiss={dismissActivePush}
        onGoToFlashMap={handleGoToFlashMap}
      />
    </div>
  );
}

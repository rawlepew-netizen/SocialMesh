import React, {useCallback, useEffect, useRef, useState} from 'react';
import {
  Compass,
  EyeOff,
  Lock,
  LogOut,
  QrCode,
  Radio,
  Shield,
  Sprout,
  Unlock,
  Users,
  WifiOff,
} from 'lucide-react';
import {BANDS, getBandSpec, type BandId, type PrivateBandConfig} from './lib/bands';
import {getBandCipherCode} from './lib/crypto';
import {useMeshNetwork} from './hooks/useMeshNetwork';
import {useOnlineStatus} from './hooks/usePWAInstall';
import {useTopoNavigation} from './hooks/useTopoNavigation';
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
import {TopoMapPanel} from './components/TopoMapPanel';

type MobileTab = 'radio' | 'mapa' | 'bandas' | 'esporas' | 'identidad';

function getInitialBandFromUrl(): BandId {
  if (typeof window === 'undefined') return 'public';
  const param = new URLSearchParams(window.location.search).get('band');
  if (param && BANDS.some((b) => b.id === param)) {
    return param as BandId;
  }
  return 'public';
}

export default function App() {
  const [mobileTab, setMobileTab] = useState<MobileTab>('radio');
  const [amberModalOpen, setAmberModalOpen] = useState(false);
  const [privateModalOpen, setPrivateModalOpen] = useState(false);
  const [sharePrivateTarget, setSharePrivateTarget] = useState<PrivateBandConfig | null>(null);
  const [privacyLocked, setPrivacyLocked] = useState(false);
  const [lockReason, setLockReason] = useState<'focus' | 'capture'>('focus');

  const suppressShieldRef = useRef(false);
  const isBrowserOnline = useOnlineStatus();
  const isNativeAndroid = isNativeAndroidApp();

  const {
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
    reconnectMesh,
    decodedMessages,
    activePush,
    dismissActivePush,
    playingPacketId,
    audioAutoplayBlocked,
    unlockSpeaker,
    renameFeedback,
    clearRenameFeedback,
    renameCallsign,
    sendPacket,
    wipeLocalEphemeralFeed,
  } = useMeshNetwork(getInitialBandFromUrl());

  const activeBand = getBandSpec(bandId, privateBands);
  const activePrivateConfig = privateBands.find((p) => p.bandId === bandId) ?? null;

  const topo = useTopoNavigation(mobileTab === 'mapa');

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

  // Permanent Anti-screenshot & focus-loss privacy curtain (cannot be disabled)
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

  const handleSendVoice = async (base64: string, mimeType: string, durationMs: number) => {
    await sendPacket('voice', {base64, mimeType}, 60, durationMs);
  };

  const handleSendPhoto = async (base64: string, mimeType: string, ttlSeconds: number) => {
    await sendPacket('photo', {base64, mimeType}, ttlSeconds);
  };

  const handleSendAmberBuzz = async (text: string, ttlSeconds: number) => {
    await sendPacket('amber', {text}, ttlSeconds);
  };

  const scrollToSection = (tab: MobileTab) => {
    setMobileTab(tab);
    const el = document.getElementById(`panel-${tab}`);
    if (el) {
      el.scrollIntoView({behavior: 'smooth', block: 'nearest'});
    }
  };

  const openNewPrivateBandModal = () => {
    setSharePrivateTarget(null);
    setPrivateModalOpen(true);
  };

  const openSharePrivateQr = (priv: PrivateBandConfig) => {
    setSharePrivateTarget(priv);
    setPrivateModalOpen(true);
  };

  return (
    <div className="min-h-screen flex flex-col bg-[#0C0E0D] text-[#F2F4F2]">
      {/* Anti-Capture / Focus-Loss Privacy Curtain */}
      {privacyLocked && (
        <div
          onClick={() => setPrivacyLocked(false)}
          className="fixed inset-0 z-[100] bg-[#090B0A] flex flex-col items-center justify-center p-6 text-center select-none"
        >
          <div className="w-16 h-16 rounded-2xl border border-amber-500/40 bg-amber-500/10 flex items-center justify-center mb-4">
            <EyeOff className="w-8 h-8 text-amber-400" />
          </div>
          <h2 className="font-display text-2xl font-bold tracking-wider uppercase text-[#F2F4F2]">
            Escudo Anti-Captura Activo
          </h2>
          <p className="mt-2 max-w-sm text-sm text-[#949E97]">
            {lockReason === 'capture'
              ? 'Se detectó un intento de captura de pantalla. Contenido efímero ocultado.'
              : 'Pantalla protegida al cambiar de ventana para evitar miniaturas y grabaciones.'}
          </p>
          <button
            type="button"
            onClick={() => setPrivacyLocked(false)}
            className="mt-6 min-h-[44px] px-6 rounded-xl bg-amber-500 text-[#0C0E0D] text-sm font-semibold hover:bg-amber-400 transition-colors"
          >
            Volver al Radio
          </button>
        </div>
      )}

      {/* Strict 3-Zone Top Bar */}
      <header className="sticky top-0 z-30 h-14 border-b border-[#222924] bg-[#0C0E0D]/90 backdrop-blur-md">
        <div className="max-w-7xl mx-auto h-full px-4 sm:px-6 flex items-center justify-between gap-8">
          {/* Zone 1: Single-line Brand Wordmark */}
          <a
            href="/"
            className="font-display text-xl font-bold tracking-wider uppercase text-[#F2F4F2] whitespace-nowrap shrink-0"
          >
            mesh chat
          </a>

          {/* Zone 2: Desktop Single-line Nav Links */}
          <nav className="hidden lg:flex items-center gap-6 text-sm font-medium text-[#949E97]">
            <button
              type="button"
              onClick={() => scrollToSection('radio')}
              className={`hover:text-[#F2F4F2] transition-colors whitespace-nowrap shrink-0 ${
                mobileTab !== 'mapa' ? 'text-[#F2F4F2]' : ''
              }`}
            >
              Radio
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('mapa')}
              className={`hover:text-[#F2F4F2] transition-colors whitespace-nowrap shrink-0 ${
                mobileTab === 'mapa' ? 'text-amber-400' : ''
              }`}
            >
              Mapa Topo
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('bandas')}
              className="hover:text-[#F2F4F2] transition-colors whitespace-nowrap shrink-0"
            >
              6 Bandas
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('esporas')}
              className="hover:text-[#F2F4F2] transition-colors whitespace-nowrap shrink-0"
            >
              Esporas Bluetooth
            </button>
            <button
              type="button"
              onClick={() => scrollToSection('identidad')}
              className="hover:text-[#F2F4F2] transition-colors whitespace-nowrap shrink-0"
            >
              Identidad
            </button>
          </nav>

          {/* Zone 3: Single Primary Contextual Action */}
          <div className="flex items-center gap-2 shrink-0">
            <PWAInstallButton />
            <button
              type="button"
              onClick={() => scrollToSection('identidad')}
              className="min-h-[40px] px-3 py-1.5 rounded-lg border border-[#2A322D] bg-[#141816] text-xs font-medium text-[#F2F4F2] hover:border-emerald-500/50 transition-colors whitespace-nowrap shrink-0 max-w-[160px] truncate"
            >
              {callsign}
            </button>
          </div>
        </div>
      </header>

      {/* Mobile Compact Segmented Switcher (keeps sticky + header under 15% cap) */}
      <div className="lg:hidden border-b border-[#222924] bg-[#111412] px-2 py-1.5">
        <div className="grid grid-cols-5 gap-1 p-1 rounded-xl bg-[#0C0E0D] border border-[#222924]">
          {(
            [
              {id: 'radio', label: 'Radio', Icon: Radio},
              {id: 'mapa', label: 'Mapa', Icon: Compass},
              {id: 'bandas', label: 'Bandas', Icon: Lock},
              {id: 'esporas', label: 'Esporas', Icon: Sprout},
              {id: 'identidad', label: 'Red', Icon: Users},
            ] as const
          ).map(({id, label, Icon}) => {
            const active = mobileTab === id;
            return (
              <button
                key={id}
                type="button"
                onClick={() => setMobileTab(id)}
                className={`min-h-[38px] px-2 rounded-lg text-xs font-medium flex items-center justify-center gap-1.5 transition-colors whitespace-nowrap ${
                  active
                    ? 'bg-[#1D241F] text-amber-400'
                    : 'text-[#949E97] hover:text-[#F2F4F2]'
                }`}
              >
                <Icon className="w-3.5 h-3.5 shrink-0" />
                <span>{label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Main Responsive Tactical Workspace */}
      <main className="flex-1 max-w-7xl w-full mx-auto px-3 sm:px-6 py-4 sm:py-6">
        {!isBrowserOnline && !isNativeAndroid && (
          <div className="mb-4 rounded-xl border border-amber-500/40 bg-amber-500/10 px-4 py-2.5 text-xs text-amber-300 flex items-center justify-between gap-2">
            <span>
              Sin conexión a internet — Canal local entre pestañas y caché PWA activos.
            </span>
            <WifiOff className="w-4 h-4 shrink-0" />
          </div>
        )}

        {audioAutoplayBlocked && (
          <button
            type="button"
            onClick={unlockSpeaker}
            className="mb-4 w-full min-h-[44px] rounded-xl border border-emerald-500/50 bg-emerald-500/15 px-4 py-2.5 text-xs font-semibold text-emerald-300 hover:bg-emerald-500/20 transition-colors flex items-center justify-center gap-2"
          >
            <Radio className="w-4 h-4 shrink-0" />
            <span>Toca aquí para activar el altavoz automático en tiempo real</span>
          </button>
        )}

        <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-start">
          {/* Left Column: 6 Encrypted Bands + Public + Private Band Creation + Identity/Bubble */}
          <div
            id="panel-bandas"
            className={`lg:col-span-3 space-y-5 ${
              mobileTab === 'bandas' ? 'block' : 'hidden lg:block'
            }`}
          >
            <BandSelector
              activeBandId={bandId}
              onSelectBand={(id) => {
                setBandId(id);
                if (mobileTab === 'bandas') setMobileTab('radio');
              }}
              privateBands={privateBands}
              onOpenCreatePrivate={openNewPrivateBandModal}
              onSharePrivateBandQr={openSharePrivateQr}
              onLeavePrivateBand={leaveAndForgetPrivateBand}
              disabled={isRadioOffline}
            />

            <div className="hidden lg:block">
              <IdentityPanel
                deviceId={deviceId}
                callsign={callsign}
                renameFeedback={renameFeedback}
                onClearFeedback={clearRenameFeedback}
                onRenameCallsign={renameCallsign}
              />
            </div>
          </div>

          {/* Center Column: Primary Walkie-Talkie Transceiver OR Offline Topo GNSS Map */}
          <div
            id={mobileTab === 'mapa' ? 'panel-mapa' : 'panel-radio'}
            className={`lg:col-span-6 ${
              mobileTab === 'radio' || mobileTab === 'mapa' ? 'block' : 'hidden lg:block'
            }`}
          >
            {mobileTab === 'mapa' ? (
              <TopoMapPanel
                topo={topo}
                activeBandId={bandId}
                privateBands={privateBands}
                isRadioOffline={isRadioOffline}
                onEnableRadio={enableRadioOnline}
                onShareWaypointOverMesh={async (wp, targetBandId) => {
                  const altPart = typeof wp.alt === 'number' ? ` · ${Math.round(wp.alt)} m` : '';
                  return sendPacket(
                    'amber',
                    {
                      text: `Waypoint ${wp.name}: ${wp.lat.toFixed(5)}, ${wp.lon.toFixed(5)}${altPart}`,
                      waypoint: {
                        name: wp.name,
                        lat: wp.lat,
                        lon: wp.lon,
                        alt: wp.alt,
                        icon: wp.icon,
                        accuracy: wp.accuracy,
                      },
                    },
                    60,
                    undefined,
                    targetBandId
                  );
                }}
                onSuppressFocusShield={setSuppressFocusShield}
              />
            ) : (
              <section className="rounded-2xl border border-[#242B26] bg-[#131614] overflow-hidden flex flex-col">
                {/* Transceiver Frequency & Mesh Link Header */}
                <div className="px-4 py-3 border-b border-[#222924] bg-[#151917] flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <div className="flex items-center gap-2">
                      {activeBand.encrypted ? (
                        <Lock className="w-4 h-4 text-emerald-400 shrink-0" />
                      ) : (
                        <Unlock className="w-4 h-4 text-amber-400 shrink-0" />
                      )}
                      <h1 className="font-display text-lg font-bold tracking-wide uppercase text-[#F2F4F2] truncate">
                        {activeBand.name} · {activeBand.codename}
                      </h1>
                    </div>
                    <div className="mt-0.5 text-xs font-mono tabular-nums text-[#949E97] truncate">
                      {activeBand.frequency} · {getBandCipherCode(bandId, privateBands)} ·{' '}
                      {activeBand.isPrivate
                        ? 'Solo caché local'
                        : activeBand.encrypted
                          ? 'Cifrado por banda'
                          : 'Pública abierta'}
                    </div>
                  </div>

                  <div className="flex items-center gap-2 shrink-0">
                    {activePrivateConfig && (
                      <>
                        <button
                          type="button"
                          onClick={() => openSharePrivateQr(activePrivateConfig)}
                          className="min-h-[36px] px-2.5 rounded-lg border border-amber-500/40 bg-amber-500/12 text-amber-300 text-xs font-medium flex items-center gap-1.5 hover:bg-amber-500/20"
                        >
                          <QrCode className="w-3.5 h-3.5" />
                          <span>QR Privado</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => leaveAndForgetPrivateBand(activePrivateConfig.bandId)}
                          title="Salir y borrar banda de caché"
                          aria-label="Salir y borrar banda de caché"
                          className="min-h-[36px] px-2.5 rounded-lg border border-red-500/40 bg-red-500/10 text-red-300 text-xs font-medium flex items-center gap-1 hover:bg-red-500/20"
                        >
                          <LogOut className="w-3.5 h-3.5" />
                          <span>Salir</span>
                        </button>
                      </>
                    )}
                    {(() => {
                      let statusTone =
                        'border-[#262E29] bg-[#141816] text-[#6B756E] hover:border-[#343E37]';

                      if (!isRadioOffline) {
                        if (isNativeAndroid) {
                          if (!nativeMeshStatus) {
                            statusTone =
                              'border-amber-500/45 bg-amber-500/12 text-amber-400 hover:bg-amber-500/20';
                          } else if (
                            !nativeMeshStatus.permissionsGranted ||
                            !nativeMeshStatus.bluetoothEnabled ||
                            !nativeMeshStatus.locationEnabled ||
                            (nativeMeshStatus.connectedPeers === 0 &&
                              nativeMeshStatus.discoveredPeers === 0)
                          ) {
                            statusTone =
                              'border-red-500/45 bg-red-500/12 text-red-400 hover:bg-red-500/20';
                          } else if (nativeMeshStatus.connectedPeers > 0) {
                            statusTone =
                              'border-emerald-500/45 bg-emerald-500/12 text-emerald-400 hover:bg-emerald-500/20';
                          } else {
                            statusTone =
                              'border-amber-500/45 bg-amber-500/12 text-amber-400 hover:bg-amber-500/20';
                          }
                        } else if (connectionState === 'connected') {
                          statusTone =
                            'border-emerald-500/45 bg-emerald-500/12 text-emerald-400 hover:bg-emerald-500/20';
                        } else if (connectionState === 'connecting') {
                          statusTone =
                            'border-amber-500/45 bg-amber-500/12 text-amber-400 hover:bg-amber-500/20';
                        } else {
                          statusTone =
                            'border-red-500/45 bg-red-500/12 text-red-400 hover:bg-red-500/20';
                        }
                      }

                      return (
                        <button
                          type="button"
                          onClick={() => {
                            if (isNativeAndroid && !isRadioOffline) {
                              void reconnectMesh();
                            }
                          }}
                          aria-label="Estado de enlace"
                          className={`w-9 h-9 rounded-lg border flex items-center justify-center transition-colors shrink-0 ${statusTone}`}
                        >
                          <Radio className="w-4 h-4" />
                        </button>
                      );
                    })()}
                  </div>
                </div>

                {/* Live Ephemeral Group Mesh Feed */}
                <EphemeralFeed
                  band={activeBand}
                  messages={decodedMessages}
                  selfDeviceId={deviceId}
                  playingPacketId={playingPacketId}
                  isVibrationOnly={isVibrationOnly}
                />

                {/* Zello-Style Big PTT Transceiver Deck */}
                <WalkieTalkieDeck
                  band={activeBand}
                  isRadioOffline={isRadioOffline}
                  isVibrationOnly={isVibrationOnly}
                  onToggleOffline={() => setIsRadioOffline((v) => !v)}
                  onToggleVibrationOnly={() => setIsVibrationOnly((v) => !v)}
                  onSendVoice={handleSendVoice}
                  onSendPhoto={handleSendPhoto}
                  onOpenAmberComposer={() => setAmberModalOpen(true)}
                  onWipeFeed={wipeLocalEphemeralFeed}
                  onSuppressFocusShield={setSuppressFocusShield}
                />
              </section>
            )}
          </div>

          {/* Mobile-Only Identity & Network Settings Tab */}
          <div
            id="panel-identidad"
            className={`lg:hidden ${mobileTab === 'identidad' ? 'block' : 'hidden'}`}
          >
            <IdentityPanel
              deviceId={deviceId}
              callsign={callsign}
              renameFeedback={renameFeedback}
              onClearFeedback={clearRenameFeedback}
              onRenameCallsign={renameCallsign}
            />
          </div>

          {/* Right Column: Bluetooth Spore Sharing & Permanent Anti-Capture Shield */}
          <div
            id="panel-esporas"
            className={`lg:col-span-3 ${
              mobileTab === 'esporas' ? 'block' : 'hidden lg:block'
            }`}
          >
            <SporeBluetoothPanel
              callsign={callsign}
              band={activeBand}
              onSuppressFocusShield={setSuppressFocusShield}
            />
          </div>
        </div>
      </main>

      {/* Military Signature Footer: bygrind */}
      <footer className="border-t border-[#1D231F] bg-[#0A0C0B] py-5 px-4">
        <div className="max-w-7xl mx-auto flex flex-col sm:flex-row items-center justify-between gap-3">
          <div className="flex items-center gap-2 text-xs text-[#6B756E]">
            <Shield className="w-3.5 h-3.5 text-[#6B756E]" />
            <span>Sin nube · Borrado automático en RAM · Red Mesh Local</span>
          </div>

          <div
            aria-label="bygrind"
            className="font-display text-lg font-bold tracking-[0.42em] uppercase text-[#C4CCC6] select-none"
          >
            BYGRIND
          </div>
        </div>
      </footer>

      <AmberComposerModal
        open={amberModalOpen}
        band={activeBand}
        onClose={() => setAmberModalOpen(false)}
        onSendBuzz={handleSendAmberBuzz}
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
        bandName={
          activePush
            ? getBandSpec(activePush.packet.bandId, privateBands).name
            : activeBand.name
        }
        currentFix={topo.fix}
        onDismiss={dismissActivePush}
        onSaveWaypoint={(wp) => topo.saveWaypoint(wp)}
        onSaveAndFollowWaypoint={(wp) => {
          const res = topo.saveAndFollowWaypoint(wp);
          if (res.ok) {
            setMobileTab('mapa');
          }
          return res;
        }}
        onFollowOnlyWaypoint={(wp) => {
          topo.followTransientWaypoint(wp);
          setMobileTab('mapa');
        }}
      />
    </div>
  );
}

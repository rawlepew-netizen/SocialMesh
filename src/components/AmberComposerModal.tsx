import React, {useEffect, useRef, useState} from 'react';
import {Crosshair, RefreshCw, Send, X, Zap} from 'lucide-react';
import type {BandSpec} from '../lib/bands';
import type {TacticalNavState} from '../hooks/useTacticalNav';
import {
  FLASH_ALERT_PRESETS,
  FLASH_ALERT_TTL_SECONDS,
  type FlashAlertPreset,
} from '../lib/socialSpots';

interface AmberComposerModalProps {
  open: boolean;
  band: BandSpec;
  nav: TacticalNavState;
  onClose: () => void;
  onSendFlashAlert: (
    preset: FlashAlertPreset,
    lat: number,
    lng: number,
    accM: number
  ) => Promise<boolean>;
}

export const AmberComposerModal: React.FC<AmberComposerModalProps> = ({
  open,
  band,
  nav,
  onClose,
  onSendFlashAlert,
}) => {
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const navRef = useRef(nav);
  navRef.current = nav;

  useEffect(() => {
    if (!open) return;
    setErrorMsg(null);
    if (!navRef.current.hasFix) {
      navRef.current.retryGps();
    }
  }, [open]);

  if (!open) return null;

  const selectedPreset =
    FLASH_ALERT_PRESETS.find((p) => p.id === selectedId) ?? null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedPreset || sending) return;
    if (!nav.hasFix) {
      setErrorMsg('Activa el GPS para marcar el punto obligatorio en el mapa.');
      nav.retryGps();
      return;
    }

    setSending(true);
    setErrorMsg(null);
    try {
      const ok = await onSendFlashAlert(
        selectedPreset,
        nav.lat,
        nav.lng,
        nav.accuracyM
      );
      if (ok) {
        setSelectedId(null);
        onClose();
      } else {
        setErrorMsg('No se pudo enviar la Alert Flash en este momento.');
      }
    } finally {
      setSending(false);
    }
  };

  return (
    <div
      onClick={onClose}
      className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#05020C]/82 p-0 sm:p-4 backdrop-blur-sm"
    >
      <div
        onClick={(e) => e.stopPropagation()}
        className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-[#2563EB]/60 bg-[#130B29] shadow-[0_24px_64px_rgba(0,0,0,0.75)] p-5 max-h-[92vh] overflow-y-auto"
      >
        <div className="w-10 h-1.5 bg-[#3B2A6E] rounded-full mx-auto mb-3 sm:hidden" />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="w-5 h-5 text-[#3B82F6] shrink-0" />
            <h3 className="font-display text-lg font-bold tracking-tight text-[#F7F4FF]">
              Alert Flash
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar Alert Flash"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#9689BE] hover:text-[#F7F4FF] hover:bg-[#23164A] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="mt-1 text-xs text-[#BDB2DC] leading-relaxed">
          Elige una alerta para <strong className="text-[#F7F4FF]">{band.name}</strong>. Marca su
          emoji en tu punto GPS por {FLASH_ALERT_TTL_SECONDS}s de forma anónima, sin mostrar quién
          la envió.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-3.5">
          <div className="grid grid-cols-1 gap-2">
            {FLASH_ALERT_PRESETS.map((preset) => {
              const active = selectedId === preset.id;
              return (
                <button
                  key={preset.id}
                  type="button"
                  onClick={() => {
                    setSelectedId(preset.id);
                    setErrorMsg(null);
                  }}
                  style={{
                    borderColor: active ? preset.color : '#2B2568',
                    boxShadow: active ? `0 0 18px ${preset.color}44` : undefined,
                  }}
                  className={`min-h-[46px] px-3.5 py-2.5 rounded-xl border text-left transition-all flex items-center gap-3 cursor-pointer ${
                    active
                      ? 'bg-[#1B1648] text-white'
                      : 'bg-[#0B061A] text-[#E8E5FF] hover:bg-[#15103B]'
                  }`}
                >
                  <span
                    aria-hidden="true"
                    style={{
                      borderColor: `${preset.color}88`,
                      backgroundColor: `${preset.color}1F`,
                    }}
                    className="w-9 h-9 rounded-full border flex items-center justify-center text-lg shrink-0"
                  >
                    {preset.emoji}
                  </span>
                  <span className="text-sm font-bold leading-snug">{preset.text}</span>
                </button>
              );
            })}
          </div>

          <div
            className={`rounded-xl border px-3 py-2 text-xs flex items-center justify-between gap-2 ${
              nav.hasFix
                ? 'border-[#19F59E]/45 bg-[#07271F] text-[#9EFFD8]'
                : 'border-[#FF8A00]/60 bg-[#FF8A00]/12 text-[#FFD199]'
            }`}
          >
            <span className="flex items-center gap-1.5 min-w-0 truncate">
              <Crosshair className="w-3.5 h-3.5 shrink-0" />
              <span className="truncate">
                {nav.hasFix
                  ? `Punto GPS listo (±${Math.round(nav.accuracyM)}m)`
                  : nav.gpsStatus === 'denied'
                    ? 'Permite el GPS para fijar el waypoint obligatorio.'
                    : 'Esperando tu señal GPS obligatoria...'}
              </span>
            </span>
            {!nav.hasFix && (
              <button
                type="button"
                onClick={nav.retryGps}
                className="font-bold text-[#BFFF00] underline flex items-center gap-1 shrink-0 cursor-pointer"
              >
                <RefreshCw className="w-3 h-3" />
                Reintentar
              </button>
            )}
          </div>

          {errorMsg && (
            <p className="text-xs font-medium text-[#FF6B81]">{errorMsg}</p>
          )}

          <button
            type="submit"
            disabled={!selectedPreset || !nav.hasFix || sending}
            className="w-full min-h-[46px] rounded-xl bg-[#1D4ED8] hover:bg-[#2563EB] text-white font-display font-bold text-sm shadow-[0_6px_22px_rgba(37,99,235,0.42)] flex items-center justify-center gap-2 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed"
          >
            <Send className="w-4 h-4" />
            <span>
              {sending
                ? 'Enviando...'
                : `Enviar Alert Flash (${FLASH_ALERT_TTL_SECONDS}s)`}
            </span>
          </button>
        </form>
      </div>
    </div>
  );
};

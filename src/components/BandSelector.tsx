import React from 'react';
import {Lock, LogOut, Plus, QrCode, Radio, Unlock} from 'lucide-react';
import {
  BANDS,
  type BandId,
  type PrivateBandConfig,
  type PrivateBandId,
} from '../lib/bands';
import {getBandCipherCode} from '../lib/crypto';

interface BandSelectorProps {
  activeBandId: BandId;
  onSelectBand: (bandId: BandId) => void;
  privateBands: PrivateBandConfig[];
  onOpenCreatePrivate: () => void;
  onSharePrivateBandQr: (band: PrivateBandConfig) => void;
  onLeavePrivateBand: (bandId: PrivateBandId) => void;
  disabled?: boolean;
}

export const BandSelector: React.FC<BandSelectorProps> = ({
  activeBandId,
  onSelectBand,
  privateBands,
  onOpenCreatePrivate,
  onSharePrivateBandQr,
  onLeavePrivateBand,
  disabled,
}) => {

  return (
    <section className="rounded-2xl border border-[#242B26] bg-[#131614] p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-amber-500 shrink-0" />
          <h2 className="font-display text-base font-semibold tracking-wide uppercase text-[#F2F4F2]">
            Selector de Bandas
          </h2>
        </div>
        <span className="text-xs font-mono tabular-nums text-[#949E97]">
          6 Cifradas · 1 Pública
        </span>
      </div>

      <p className="text-xs text-[#949E97] leading-relaxed">
        Solo puedes estar en una banda a la vez. Cada banda codificada usa su propia llave AES-256-GCM; la pública es abierta.
      </p>

      <button
        type="button"
        disabled={disabled}
        onClick={onOpenCreatePrivate}
        className="w-full min-h-[44px] px-3.5 rounded-xl border border-emerald-500/50 bg-emerald-500/12 text-emerald-300 text-xs font-semibold hover:bg-emerald-500/20 transition-colors flex items-center justify-center gap-2 disabled:opacity-50"
      >
        <Plus className="w-4 h-4 shrink-0" />
        <span>Nueva Banda Privada (QR + Clave)</span>
      </button>

      {/* Registered Private Bands (cached ONLY on devices that created or scanned them) */}
      {privateBands.length > 0 && (
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-mono text-emerald-400">
            Privadas en tu caché · Ocultas
          </div>
          {privateBands.map((priv) => {
            const isActive = priv.bandId === activeBandId;
            const cipherCode = getBandCipherCode(priv.bandId, privateBands);
            return (
              <div
                key={priv.bandId}
                className={`rounded-xl border p-2.5 space-y-2 ${
                  isActive
                    ? 'bg-emerald-500/12 border-emerald-500/60'
                    : 'bg-[#171B18] border-[#262D28]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onSelectBand(priv.bandId)}
                    className="min-w-0 flex-1 text-left flex items-center gap-2.5 disabled:opacity-50"
                  >
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 font-mono text-xs font-bold ${
                        isActive
                          ? 'bg-emerald-500 text-[#0C0E0D]'
                          : 'bg-[#0C0E0D] text-emerald-400'
                      }`}
                    >
                      PRV
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-semibold text-[#F2F4F2] truncate">
                        {priv.shortName}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[#848F87] truncate">
                        {cipherCode} · Oculta
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSharePrivateBandQr(priv)}
                      title="Compartir QR de banda privada"
                      aria-label="Compartir QR de banda privada"
                      className="min-h-[36px] min-w-[36px] rounded-lg border border-[#2C352F] bg-[#0C0E0D] text-amber-400 hover:border-amber-500/60 flex items-center justify-center"
                    >
                      <QrCode className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onLeavePrivateBand(priv.bandId)}
                      title="Salir y borrar de caché"
                      aria-label="Salir y borrar de caché"
                      className="min-h-[36px] min-w-[36px] rounded-lg border border-[#2C352F] bg-[#0C0E0D] text-red-400 hover:border-red-500/60 flex items-center justify-center"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-1 gap-1.5">
        {BANDS.map((band) => {
          const isActive = band.id === activeBandId;
          const cipherCode = getBandCipherCode(band.id);

          return (
            <button
              key={band.id}
              type="button"
              disabled={disabled}
              onClick={() => onSelectBand(band.id)}
              className={`w-full min-h-[48px] px-3 py-2 rounded-xl border text-left transition-all flex items-center justify-between gap-2 ${
                isActive
                  ? band.encrypted
                    ? 'bg-emerald-500/12 border-emerald-500/60 text-[#F2F4F2]'
                    : 'bg-amber-500/12 border-amber-500/60 text-[#F2F4F2]'
                  : 'bg-[#171B18] border-[#222924] text-[#C4CCC6] hover:border-[#354038] hover:bg-[#1B201D]'
              } disabled:opacity-50`}
            >
              <div className="min-w-0 flex items-center gap-2.5">
                <div
                  className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 font-mono text-xs font-bold tabular-nums ${
                    isActive
                      ? band.encrypted
                        ? 'bg-emerald-500 text-[#0C0E0D]'
                        : 'bg-amber-500 text-[#0C0E0D]'
                      : 'bg-[#0C0E0D] text-[#949E97]'
                  }`}
                >
                  {band.channelNumber === 0 ? 'PUB' : band.channelNumber.toString().padStart(2, '0')}
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-1.5">
                    <span className="text-sm font-semibold truncate">{band.name}</span>
                    <span className="text-xs text-[#949E97] truncate">· {band.codename}</span>
                  </div>
                  <div className="text-[11px] font-mono tabular-nums text-[#848F87] truncate">
                    {band.frequency} · {cipherCode}
                  </div>
                </div>
              </div>

              <div className="flex items-center shrink-0">
                {band.encrypted ? (
                  <Lock className={`w-3.5 h-3.5 ${isActive ? 'text-emerald-400' : 'text-[#6B756E]'}`} />
                ) : (
                  <Unlock className={`w-3.5 h-3.5 ${isActive ? 'text-amber-400' : 'text-[#6B756E]'}`} />
                )}
              </div>
            </button>
          );
        })}
      </div>
    </section>
  );
};

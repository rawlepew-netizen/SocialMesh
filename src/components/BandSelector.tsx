import React from 'react';
import {LogOut, Plus, QrCode, Radio, Unlock} from 'lucide-react';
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
  const publicBand = BANDS[0];
  const isPublicActive = activeBandId === publicBand.id;

  return (
    <section className="rounded-2xl border border-[#2B2568] bg-[#0E0C2B] shadow-[0_10px_32px_rgba(4,3,20,0.6)] p-4 flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Radio className="w-4 h-4 text-[#00E5FF] shrink-0" />
          <h2 className="font-display text-base font-bold tracking-tight text-[#F8F7FF]">
            Bandas
          </h2>
        </div>
        <span className="text-[11px] font-mono text-[#9E97CE]">Pública · Privadas</span>
      </div>

      <p className="text-xs text-[#C8C2F0] leading-relaxed">
        Entra a la banda pública con todos los que estén cerca o crea una privada cifrada con clave
        y QR solo para tus amigos.
      </p>

      {/* Open Public Band */}
      <button
        type="button"
        disabled={disabled}
        onClick={() => onSelectBand(publicBand.id)}
        className={`w-full min-h-[54px] px-3 py-2.5 rounded-xl border text-left transition-all flex items-center justify-between gap-2 cursor-pointer ${
          isPublicActive
            ? 'bg-[#2C0B22] border-[#FF1E7A] text-[#F8F7FF] shadow-[0_0_20px_rgba(255,30,122,0.24)]'
            : 'bg-[#07061C] border-[#2B2568] text-[#F8F7FF] hover:border-[#FF1E7A]/60 hover:bg-[#190B24]'
        } disabled:opacity-45`}
      >
        <div className="min-w-0 flex items-center gap-2.5">
          <div
            className={`w-9 h-9 rounded-lg flex items-center justify-center shrink-0 font-mono text-xs font-extrabold ${
              isPublicActive
                ? 'bg-[#FF1E7A] text-white'
                : 'bg-[#161342] border border-[#2E276E] text-[#FF8BB9]'
            }`}
          >
            PUB
          </div>
          <div className="min-w-0">
            <div className="flex items-center gap-1.5">
              <span className="text-sm font-bold truncate">{publicBand.name}</span>
              <span className="text-xs text-[#C8C2F0] truncate">· {publicBand.codename}</span>
            </div>
            <div className="text-[11px] text-[#9E97CE] truncate">
              Todos en el evento · Encuentro solo a elegidos
            </div>
          </div>
        </div>
        <Unlock
          className={`w-4 h-4 shrink-0 ${isPublicActive ? 'text-[#FF1E7A]' : 'text-[#847EC2]'}`}
        />
      </button>

      {/* Create / Join Private Band CTA */}
      <button
        type="button"
        disabled={disabled}
        onClick={onOpenCreatePrivate}
        className="w-full min-h-[44px] px-3.5 rounded-xl bg-gradient-to-r from-[#5B4BFF] to-[#FF1E7A] hover:from-[#6D5FFF] hover:to-[#FF3B8D] text-white text-xs font-bold shadow-[0_6px_20px_rgba(91,75,255,0.38)] transition-all flex items-center justify-center gap-2 cursor-pointer disabled:opacity-45"
      >
        <Plus className="w-4 h-4 shrink-0" />
        <span>Crear o escanear banda privada</span>
      </button>

      {/* Registered Private Bands */}
      {privateBands.length > 0 ? (
        <div className="space-y-1.5 pt-1">
          <div className="text-[11px] font-mono font-semibold text-[#C4B5FD]">
            Tus bandas privadas · Solo desaparecen al vaciarse
          </div>
          {privateBands.map((priv) => {
            const isActive = priv.bandId === activeBandId;
            const cipherCode = getBandCipherCode(priv.bandId, privateBands);
            return (
              <div
                key={priv.bandId}
                className={`rounded-xl border p-2.5 transition-colors ${
                  isActive
                    ? 'bg-[#07271F] border-[#19F59E] shadow-[0_0_18px_rgba(25,245,158,0.16)]'
                    : 'bg-[#07061C] border-[#2B2568]'
                }`}
              >
                <div className="flex items-center justify-between gap-2">
                  <button
                    type="button"
                    disabled={disabled}
                    onClick={() => onSelectBand(priv.bandId)}
                    className="min-w-0 flex-1 text-left flex items-center gap-2.5 cursor-pointer disabled:opacity-50"
                  >
                    <div
                      className={`w-8 h-8 rounded-lg flex items-center justify-center shrink-0 font-mono text-[11px] font-extrabold ${
                        isActive
                          ? 'bg-[#19F59E] text-[#050414]'
                          : 'bg-[#161342] text-[#C5BFFF] border border-[#3E358E]'
                      }`}
                    >
                      PRV
                    </div>
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#F7F4FF] truncate">
                        {priv.shortName}
                      </div>
                      <div className="text-[11px] font-mono tabular-nums text-[#BDB2DC] truncate">
                        {cipherCode} · Encuentro 1 a 1 o grupal
                      </div>
                    </div>
                  </button>

                  <div className="flex items-center gap-1 shrink-0">
                    <button
                      type="button"
                      onClick={() => onSharePrivateBandQr(priv)}
                      title="Compartir QR de banda privada"
                      aria-label="Compartir QR de banda privada"
                      className="min-h-[34px] min-w-[34px] rounded-lg border border-[#432E87] bg-[#1A1038] text-[#00E5FF] hover:bg-[#261852] flex items-center justify-center cursor-pointer"
                    >
                      <QrCode className="w-4 h-4" />
                    </button>
                    <button
                      type="button"
                      onClick={() => onLeavePrivateBand(priv.bandId)}
                      title="Salir y olvidar banda privada"
                      aria-label="Salir y olvidar banda privada"
                      className="min-h-[34px] min-w-[34px] rounded-lg border border-[#FF4757]/50 bg-[#2A0E1B] text-[#FF7A87] hover:bg-[#3A1324] flex items-center justify-center cursor-pointer"
                    >
                      <LogOut className="w-4 h-4" />
                    </button>
                  </div>
                </div>
              </div>
            );
          })}
        </div>
      ) : (
        <p className="text-[11px] text-[#9689BE] text-center pt-0.5">
          Las bandas privadas se abren con nombre + clave o escaneando el QR de un amigo.
        </p>
      )}
    </section>
  );
};

import React, {useEffect, useState} from 'react';
import {Check, Fingerprint, RefreshCw} from 'lucide-react';
import {generateColorObjectCallsign} from '../lib/bands';
import {getPeerColor} from '../lib/peerColors';
import {GENDER_OPTIONS, type UserGender} from '../lib/socialSpots';

interface IdentityPanelProps {
  deviceId: string;
  callsign: string;
  gender: UserGender | null;
  renameFeedback: {ok: boolean; message: string} | null;
  onClearFeedback: () => void;
  onRenameCallsign: (newName: string) => void;
  onChangeGender: (gender: UserGender) => void;
}

export const IdentityPanel: React.FC<IdentityPanelProps> = ({
  deviceId,
  callsign,
  gender,
  renameFeedback,
  onClearFeedback,
  onRenameCallsign,
  onChangeGender,
}) => {
  const [draft, setDraft] = useState(callsign);
  const myColor = getPeerColor(deviceId);

  useEffect(() => {
    setDraft(callsign);
  }, [callsign]);

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    onRenameCallsign(draft);
  };

  const handleRandomColorObject = () => {
    const seed = `${deviceId}-${Date.now()}-${Math.random()}`;
    const next = generateColorObjectCallsign(new Set([callsign.toLowerCase()]), seed);
    setDraft(next);
    onRenameCallsign(next);
  };

  return (
    <section className="rounded-2xl border border-[#2B2568] bg-[#0E0C2B] shadow-[0_10px_32px_rgba(4,3,20,0.6)] p-4 space-y-3.5">
      <div className="flex items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <Fingerprint className="w-4 h-4 text-[#FF1E7A] shrink-0" />
          <h2 className="font-display text-base font-bold tracking-tight text-[#F8F7FF]">
            Tu Perfil
          </h2>
        </div>
        <span className="text-[11px] font-mono tabular-nums text-[#9E97CE]">{deviceId}</span>
      </div>

      <div className="flex items-center gap-2.5 text-xs text-[#BDB2DC]">
        <span
          style={{
            backgroundColor: myColor.neon,
            boxShadow: `0 0 12px ${myColor.neon}`,
          }}
          className="w-3.5 h-3.5 rounded-full shrink-0"
        />
        <span>
          Tu color base:{' '}
          <strong style={{color: myColor.neon}}>{myColor.name}</strong>
        </span>
      </div>

      {/* Gender Selector */}
      <div className="space-y-1.5">
        <span className="block text-[11px] font-semibold text-[#BDB2DC]">Género visible</span>
        <div className="grid grid-cols-4 gap-1.5">
          {GENDER_OPTIONS.map((opt) => {
            const active = gender === opt.id;
            return (
              <button
                key={opt.id}
                type="button"
                onClick={() => onChangeGender(opt.id)}
                style={
                  active
                    ? {
                        borderColor: opt.accent,
                        backgroundColor: opt.softBg,
                        color: opt.accent,
                      }
                    : undefined
                }
                className={`min-h-[36px] px-1.5 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${
                  active
                    ? ''
                    : 'border-[#2F205C] bg-[#0B061A] text-[#BDB2DC] hover:border-[#4B3494] hover:text-[#F7F4FF]'
                }`}
              >
                {opt.label}
              </button>
            );
          })}
          <button
            type="button"
            onClick={() => onChangeGender('omitido')}
            className={`min-h-[36px] px-1.5 rounded-xl border text-[11px] font-bold transition-colors cursor-pointer ${
              gender === 'omitido'
                ? 'border-[#9689BE] bg-[#241A42] text-[#F7F4FF]'
                : 'border-[#2F205C] bg-[#0B061A] text-[#9689BE] hover:border-[#4B3494] hover:text-[#F7F4FF]'
            }`}
          >
            Omitir
          </button>
        </div>
      </div>

      <p className="text-xs text-[#9689BE] leading-relaxed">
        Elige cómo apareces en el chat y en el radar. No puede repetirse dentro del grupo cercano.
      </p>

      <form onSubmit={handleSubmit} className="space-y-2.5">
        <div className="flex items-center gap-2">
          <input
            type="text"
            value={draft}
            maxLength={24}
            onChange={(e) => {
              setDraft(e.target.value);
              if (renameFeedback) onClearFeedback();
            }}
            placeholder="Ej. Neón-Puma"
            className="flex-1 min-w-0 min-h-[42px] rounded-xl border border-[#2E276E] bg-[#07061C] focus:border-[#00E5FF] focus:outline-none px-3 text-sm font-semibold text-[#F8F7FF] placeholder:text-[#7A73AA]"
          />
          <button
            type="button"
            onClick={handleRandomColorObject}
            title="Generar apodo aleatorio"
            aria-label="Generar apodo aleatorio"
            className="min-h-[42px] min-w-[42px] rounded-xl border border-[#3E358E] bg-[#161342] text-[#00E5FF] hover:bg-[#221D5C] flex items-center justify-center shrink-0 cursor-pointer"
          >
            <RefreshCw className="w-4 h-4" />
          </button>
        </div>

        <button
          type="submit"
          disabled={draft.trim() === callsign || draft.trim().length < 2}
          className="w-full min-h-[40px] rounded-xl bg-[#19F59E] hover:bg-[#49FFBA] text-[#050414] text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
        >
          <Check className="w-4 h-4" />
          <span>Guardar apodo</span>
        </button>

        {renameFeedback && (
          <p
            className={`text-xs font-medium leading-snug ${
              renameFeedback.ok ? 'text-[#00F5B4]' : 'text-[#FF7A87]'
            }`}
          >
            {renameFeedback.message}
          </p>
        )}
      </form>
    </section>
  );
};

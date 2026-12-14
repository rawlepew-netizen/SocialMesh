import React, {useState} from 'react';
import {Check, Radio} from 'lucide-react';
import {GENDER_OPTIONS, type UserGender} from '../lib/socialSpots';

interface GenderGateModalProps {
  open: boolean;
  initialCallsign: string;
  onConfirm: (gender: UserGender, customCallsign?: string) => void;
}

export const GenderGateModal: React.FC<GenderGateModalProps> = ({
  open,
  initialCallsign,
  onConfirm,
}) => {
  const [selected, setSelected] = useState<UserGender | null>(null);
  const [nameDraft, setNameDraft] = useState(initialCallsign);

  if (!open) return null;

  const handleEnter = (genderChoice: UserGender) => {
    const clean = nameDraft.trim();
    onConfirm(
      genderChoice,
      clean.length >= 2 && clean !== initialCallsign ? clean : undefined
    );
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="gender-gate-title"
      className="fixed inset-0 z-[95] flex items-center justify-center bg-[#06030E]/92 backdrop-blur-md p-4"
    >
      <div className="w-full max-w-md rounded-3xl p-[1.5px] bg-gradient-to-br from-[#FF1E7A] via-[#5B4BFF] to-[#00E5FF] shadow-[0_20px_60px_rgba(255,30,122,0.28)]">
        <div className="rounded-[calc(1.5rem-1.5px)] bg-[#0E0C2B] p-6 space-y-5">
          <div className="text-center space-y-2">
            <div className="w-12 h-12 rounded-2xl mx-auto bg-gradient-to-br from-[#FF1E7A] to-[#5B4BFF] text-white flex items-center justify-center shadow-[0_8px_24px_rgba(255,30,122,0.4)]">
              <Radio className="w-6 h-6" />
            </div>
            <h1
              id="gender-gate-title"
              className="font-display text-2xl font-extrabold tracking-tight text-[#F8F7FF] text-balance"
            >
              Bienvenido a social mesh
            </h1>
            <p className="text-sm text-[#C8C2F0]">
              Red social fantasma sin señal para festivales, campamentos y eventos: todo desaparece
              en minutos. Elige tu género para entrar.
            </p>
          </div>

          <div className="grid grid-cols-3 gap-2.5">
            {GENDER_OPTIONS.map((opt) => {
              const active = selected === opt.id;
              return (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setSelected(opt.id)}
                  style={{
                    borderColor: active ? opt.accent : '#2B2568',
                    backgroundColor: active ? opt.softBg : '#07061C',
                    boxShadow: active ? `0 0 22px ${opt.softBg}` : undefined,
                  }}
                  className="min-h-[82px] rounded-2xl border-2 px-2 py-3 flex flex-col items-center justify-center gap-1.5 transition-all cursor-pointer active:scale-[0.97]"
                >
                  <span
                    style={{
                      backgroundColor: active ? opt.accent : '#161342',
                      color: active ? (opt.id === 'mujer' ? '#FFFFFF' : '#050414') : opt.accent,
                    }}
                    className="w-8 h-8 rounded-full font-display text-sm font-extrabold flex items-center justify-center transition-colors"
                  >
                    {active ? <Check className="w-4 h-4" /> : opt.shortLabel}
                  </span>
                  <span className="text-sm font-bold text-[#F8F7FF]">{opt.label}</span>
                </button>
              );
            })}
          </div>

          <div className="space-y-1.5">
            <label
              htmlFor="gate-callsign"
              className="block text-xs font-semibold text-[#C8C2F0]"
            >
              Tu apodo en el grupo
            </label>
            <input
              id="gate-callsign"
              type="text"
              maxLength={24}
              value={nameDraft}
              onChange={(e) => setNameDraft(e.target.value)}
              placeholder="Ej. Cian-Prisma"
              className="w-full min-h-[44px] rounded-xl border border-[#2E276E] bg-[#07061C] px-3.5 text-sm font-semibold text-[#F8F7FF] placeholder:text-[#7A73AA] focus:outline-none focus:border-[#00E5FF]"
            />
          </div>

          <div className="space-y-2.5">
            <button
              type="button"
              disabled={!selected}
              onClick={() => selected && handleEnter(selected)}
              className="w-full min-h-[48px] rounded-xl bg-[#19F59E] hover:bg-[#49FFBA] text-[#050414] font-display text-sm font-extrabold shadow-[0_8px_24px_rgba(25,245,158,0.3)] transition-all cursor-pointer disabled:opacity-35 disabled:cursor-not-allowed"
            >
              Entrar ahora
            </button>

            <button
              type="button"
              onClick={() => handleEnter('omitido')}
              className="w-full py-1.5 text-xs font-medium text-[#9689BE] hover:text-[#F7F4FF] transition-colors cursor-pointer"
            >
              Prefiero no especificar
            </button>
          </div>
        </div>
      </div>
    </div>
  );
};

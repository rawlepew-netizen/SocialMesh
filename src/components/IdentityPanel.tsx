import React, {useEffect, useState} from 'react';
import {Check, Fingerprint, RefreshCw} from 'lucide-react';
import {generateColorObjectCallsign} from '../lib/bands';

interface IdentityPanelProps {
  deviceId: string;
  callsign: string;
  renameFeedback: {ok: boolean; message: string} | null;
  onClearFeedback: () => void;
  onRenameCallsign: (newName: string) => void;
}

export const IdentityPanel: React.FC<IdentityPanelProps> = ({
  deviceId,
  callsign,
  renameFeedback,
  onClearFeedback,
  onRenameCallsign,
}) => {
  const [draft, setDraft] = useState(callsign);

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
    <div className="space-y-4">
      <section className="rounded-2xl border border-[#242B26] bg-[#131614] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Fingerprint className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="font-display text-base font-semibold tracking-wide uppercase text-[#F2F4F2]">
              Identidad del Dispositivo
            </h2>
          </div>
          <span className="text-[11px] font-mono tabular-nums text-[#848F87]">{deviceId}</span>
        </div>

        <p className="text-xs text-[#949E97] leading-relaxed">
          Tu ID único asigna un nombre clave Color-Objeto. Puedes cambiarlo, pero no puede repetirse en la burbuja mesh conectada.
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
              placeholder="Ej. Ámbar-Halcón"
              className="flex-1 min-w-0 min-h-[44px] rounded-xl border border-[#2C352F] bg-[#0C0E0D] px-3 text-sm font-medium text-[#F2F4F2] focus:outline-none focus:border-emerald-500"
            />
            <button
              type="button"
              onClick={handleRandomColorObject}
              title="Generar clave Color-Objeto disponible"
              aria-label="Generar clave Color-Objeto disponible"
              className="min-h-[44px] min-w-[44px] rounded-xl border border-[#2C352F] bg-[#181D1A] text-[#C4CCC6] hover:text-[#F2F4F2] hover:border-[#3A453D] flex items-center justify-center shrink-0"
            >
              <RefreshCw className="w-4 h-4" />
            </button>
          </div>

          <button
            type="submit"
            disabled={draft.trim() === callsign || draft.trim().length < 2}
            className="w-full min-h-[42px] rounded-xl bg-[#1E2521] border border-[#323D35] text-xs font-semibold text-[#F2F4F2] hover:bg-[#262F2A] transition-colors flex items-center justify-center gap-1.5 disabled:opacity-40"
          >
            <Check className="w-4 h-4 text-emerald-400" />
            <span>Registrar Nombre Clave</span>
          </button>

          {renameFeedback && (
            <p
              className={`text-xs leading-snug ${
                renameFeedback.ok ? 'text-emerald-400' : 'text-red-400'
              }`}
            >
              {renameFeedback.message}
            </p>
          )}
        </form>
      </section>
    </div>
  );
};

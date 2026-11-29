import React, {useState} from 'react';
import {AlertTriangle, Send, X} from 'lucide-react';
import type {BandSpec} from '../lib/bands';

interface AmberComposerModalProps {
  open: boolean;
  band: BandSpec;
  onClose: () => void;
  onSendBuzz: (text: string, ttlSeconds: number) => Promise<void>;
}

const PRESET_BUZZES = [
  'Punto de reunión inmediato',
  'Cambio de frecuencia necesario',
  'Alerta en el perímetro · responder por voz',
  'Sin señal celular · mantener enlace mesh',
];

export const AmberComposerModal: React.FC<AmberComposerModalProps> = ({
  open,
  band,
  onClose,
  onSendBuzz,
}) => {
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);

  if (!open) return null;

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = text.trim();
    if (!cleaned || sending) return;
    setSending(true);
    try {
      await onSendBuzz(cleaned, 45);
      setText('');
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/75 p-0 sm:p-4 backdrop-blur-sm">
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-amber-500/40 bg-[#141816] p-5">
        <div className="w-10 h-1.5 bg-[#2C352F] rounded-full mx-auto mb-3 sm:hidden" />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <AlertTriangle className="w-5 h-5 text-amber-500 shrink-0" />
            <h3 className="font-display text-lg font-bold tracking-wide uppercase text-amber-400">
              Zumbido · Alerta Amber
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar alerta"
            className="min-h-[44px] min-w-[44px] flex items-center justify-center rounded-xl text-[#949E97] hover:text-[#F2F4F2]"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="mt-1 text-xs text-[#949E97]">
          Emite un zumbido sonoro y vibración en toda la {band.name}. El mensaje se autodestruirá automáticamente.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <div className="flex items-center justify-between text-xs text-[#949E97] mb-1.5">
              <span>Mensaje corto urgente</span>
              <span className="font-mono tabular-nums">{text.length}/140</span>
            </div>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 140))}
              rows={3}
              placeholder="Escribe la alerta breve para la banda..."
              className="w-full rounded-xl border border-[#2C352F] bg-[#0C0E0D] px-3.5 py-2.5 text-sm text-[#F2F4F2] placeholder:text-[#667069] focus:outline-none focus:border-amber-500"
              autoFocus
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PRESET_BUZZES.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setText(preset)}
                className="px-2.5 py-1.5 rounded-lg border border-[#262D28] bg-[#191E1B] text-[11px] text-[#C4CCC6] hover:border-amber-500/50 hover:text-amber-300 transition-colors text-left"
              >
                {preset}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={!text.trim() || sending}
            className="w-full min-h-[48px] rounded-xl bg-amber-500 text-[#0C0E0D] font-semibold text-sm flex items-center justify-center gap-2 hover:bg-amber-400 active:scale-[0.99] transition-all disabled:opacity-40"
          >
            <Send className="w-4 h-4" />
            <span>Enviar Zumbido Amber</span>
          </button>
        </form>
      </div>
    </div>
  );
};

import React, {useState} from 'react';
import {Send, X, Zap} from 'lucide-react';
import type {BandSpec} from '../lib/bands';

interface AmberComposerModalProps {
  open: boolean;
  band: BandSpec;
  onClose: () => void;
  onSendBuzz: (text: string, ttlSeconds: number) => Promise<void>;
}

const PRESET_BUZZES = [
  '🎉 Aquí se armó la fiesta',
  '🍻 Aquí hay chelas / barra',
  '⛺ Nos vemos en el camp',
  '💧 Aquí hay agua / sombra',
  '🔋 ¿Quién trae pila o cable?',
  '💋 Busco plan o cita por aquí',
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
      await onSendBuzz(cleaned.slice(0, 140), 45);
      setText('');
      onClose();
    } finally {
      setSending(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#05020C]/80 p-0 sm:p-4 backdrop-blur-sm">
      <div className="w-full sm:max-w-md rounded-t-3xl sm:rounded-2xl border border-[#38266B] bg-[#130B29] shadow-[0_24px_64px_rgba(0,0,0,0.72)] p-5 max-h-[90vh] overflow-y-auto">
        <div className="w-10 h-1.5 bg-[#3B2A6E] rounded-full mx-auto mb-3 sm:hidden" />

        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Zap className="w-5 h-5 text-[#FF9F2E] shrink-0" />
            <h3 className="font-display text-lg font-bold tracking-tight text-[#F7F4FF]">
              Zumbido rápido
            </h3>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar zumbido"
            className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-xl text-[#9689BE] hover:text-[#F7F4FF] hover:bg-[#23164A] cursor-pointer"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <p className="mt-1 text-xs text-[#BDB2DC]">
          Llama la atención de <strong className="text-[#F7F4FF]">{band.name}</strong> con un aviso
          fugaz en pantalla y vibración. Desaparece solo en segundos.
        </p>

        <form onSubmit={handleSubmit} className="mt-4 space-y-4">
          <div>
            <div className="flex items-center justify-between text-xs text-[#BDB2DC] mb-1.5">
              <span>Mensaje corto</span>
              <span className="font-mono tabular-nums text-[#9689BE]">{text.length}/140</span>
            </div>
            <textarea
              value={text}
              onChange={(e) => setText(e.target.value.slice(0, 140))}
              rows={3}
              placeholder="Ej. Ya estamos frente al escenario principal..."
              className="w-full rounded-xl border border-[#2F205C] bg-[#0B061A] focus:border-[#FF8A00] focus:outline-none px-3.5 py-2.5 text-sm text-[#F7F4FF] placeholder:text-[#8678B0]"
              autoFocus
            />
          </div>

          <div className="flex flex-wrap gap-1.5">
            {PRESET_BUZZES.map((preset) => (
              <button
                key={preset}
                type="button"
                onClick={() => setText(preset)}
                className="px-2.5 py-1.5 rounded-lg border border-[#FF8A00]/45 bg-[#26140B] text-[11px] font-medium text-[#FFD096] hover:bg-[#351B0E] transition-colors text-left cursor-pointer"
              >
                {preset}
              </button>
            ))}
          </div>

          <button
            type="submit"
            disabled={!text.trim() || sending}
            className="w-full min-h-[46px] rounded-xl bg-gradient-to-r from-[#FF6B00] to-[#FF2E97] hover:from-[#FF7F1F] hover:to-[#FF4DA6] text-white font-display font-bold text-sm shadow-[0_6px_22px_rgba(255,46,151,0.36)] flex items-center justify-center gap-2 active:scale-[0.99] transition-all cursor-pointer disabled:opacity-40"
          >
            <Send className="w-4 h-4" />
            <span>Enviar zumbido</span>
          </button>
        </form>
      </div>
    </div>
  );
};

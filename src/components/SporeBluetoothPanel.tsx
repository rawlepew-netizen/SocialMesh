import React, {useState} from 'react';
import {
  Download,
  Share2,
  ShieldCheck,
  Sprout,
} from 'lucide-react';
import {
  downloadSporeInstallerHtml,
  shareSporeViaSystemSheet,
} from '../lib/bluetoothSpore';
import type {BandSpec} from '../lib/bands';

interface SporeBluetoothPanelProps {
  callsign: string;
  band: BandSpec;
  onSuppressFocusShield: (suppress: boolean) => void;
}

export const SporeBluetoothPanel: React.FC<SporeBluetoothPanelProps> = ({
  callsign,
  band,
  onSuppressFocusShield,
}) => {
  const [btStatus, setBtStatus] = useState<string | null>(null);

  const shareUrl = typeof window !== 'undefined' ? window.location.origin : '';

  const handleShareViaOS = async () => {
    setBtStatus(null);
    onSuppressFocusShield(true);
    try {
      const res = await shareSporeViaSystemSheet(shareUrl, callsign, band.name);
      if (res.ok) {
        setBtStatus('Espora enviada al menú Bluetooth / Quick Share del dispositivo.');
      } else if (res.error) {
        setBtStatus(res.error);
      }
    } finally {
      onSuppressFocusShield(false);
    }
  };

  const handleDownloadSpore = () => {
    const safeBand = band.isPrivate ? 'public' : band.id;
    downloadSporeInstallerHtml(shareUrl, safeBand, callsign);
    setBtStatus('Archivo "mesh-chat-espora.html" generado. Envíalo por Bluetooth para instalar en otro equipo.');
  };

  return (
    <div className="space-y-4">
      <section className="rounded-2xl border border-[#242B26] bg-[#131614] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sprout className="w-4 h-4 text-emerald-400 shrink-0" />
            <h2 className="font-display text-base font-semibold tracking-wide uppercase text-[#F2F4F2]">
              Esporas Bluetooth
            </h2>
          </div>
          <span className="text-[11px] font-mono text-[#848F87]">Sigiloso</span>
        </div>

        <p className="text-xs text-[#949E97] leading-relaxed">
          Propaga mesh chat como esporas de hongo para instalar la app en otros dispositivos. Una vez instalada, la red funciona en modo sigiloso sin mostrar nodos cercanos.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleShareViaOS()}
            className="min-h-[44px] px-3 rounded-xl bg-emerald-500 text-[#0C0E0D] text-xs font-bold hover:bg-emerald-400 transition-colors flex items-center justify-center gap-1.5"
          >
            <Share2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Enviar Bluetooth</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadSpore}
            className="min-h-[44px] px-3 rounded-xl border border-[#2C352F] bg-[#171B18] text-xs font-medium text-[#F2F4F2] hover:border-emerald-500/60 transition-colors flex items-center justify-center gap-1.5"
          >
            <Download className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
            <span className="truncate">Archivo Espora</span>
          </button>
        </div>

        {btStatus && (
          <p className="text-xs text-[#C4CCC6] bg-[#171B18] border border-[#262D28] rounded-xl px-3 py-2 leading-relaxed">
            {btStatus}
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-[#242B26] bg-[#131614] p-4 space-y-2.5">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0" />
            <h3 className="font-display text-base font-semibold tracking-wide uppercase text-[#F2F4F2]">
              Escudo Anti-Captura
            </h3>
          </div>
          <span className="text-[11px] font-mono text-emerald-400">Siempre activo</span>
        </div>

        <p className="text-xs text-[#949E97] leading-relaxed">
          Protección permanente: bloquea selección, menú contextual, impresión y oculta la pantalla al instante si cambias de app o presionas PrintScreen. Las fotos cifradas exigen mantener pulsado para verse y todo se borra de la RAM sin pasar por la nube.
        </p>
      </section>
    </div>
  );
};

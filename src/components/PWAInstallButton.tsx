import React, {useState} from 'react';
import {Download, Share2, X} from 'lucide-react';
import {usePWAInstall} from '../hooks/usePWAInstall';

export const PWAInstallButton: React.FC = () => {
  const {isInstallable, isInstalled, isIOS, install} = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <button
        type="button"
        onClick={() => void install()}
        className="min-h-[36px] px-3 py-1.5 rounded-lg bg-[#BFFF00] hover:bg-[#CCF533] text-[#080412] text-xs font-extrabold active:scale-[0.98] transition-all flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
      >
        <Download className="w-3.5 h-3.5 shrink-0" />
        <span>Instalar</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="min-h-[36px] px-3 py-1.5 rounded-lg border border-[#3E2B7A] bg-[#1A1038] text-[#F7F4FF] text-xs font-semibold hover:bg-[#251750] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Share2 className="w-3.5 h-3.5 text-[#FF2E97] shrink-0" />
          <span>iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-[#05020C]/80 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-[#38266B] bg-[#130B29] shadow-[0_24px_64px_rgba(0,0,0,0.72)] p-6">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-bold text-[#F8F7FF]">
                  Instalar social mesh en iOS
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Cerrar"
                  className="min-h-[38px] min-w-[38px] flex items-center justify-center rounded-lg text-[#9E97CE] hover:text-[#F8F7FF] hover:bg-[#1E1A54] cursor-pointer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm text-[#C8C2F0]">
                <li>1. Toca el botón Compartir en la barra inferior de Safari.</li>
                <li>2. Desliza y selecciona Agregar a pantalla de inicio.</li>
                <li>3. Abre social mesh desde tu pantalla de inicio.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full min-h-[42px] rounded-xl bg-[#7C3AED] text-white text-sm font-bold hover:bg-[#8B5CF6] transition-colors cursor-pointer"
              >
                Entendido
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
};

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
        className="min-h-[40px] px-3.5 py-2 rounded-lg bg-amber-500 text-[#0C0E0D] text-xs font-semibold hover:bg-amber-400 active:scale-[0.98] transition-all flex items-center gap-2 whitespace-nowrap shrink-0"
      >
        <Download className="w-4 h-4 shrink-0" />
        <span>Instalar App</span>
      </button>
    );
  }

  if (isIOS) {
    return (
      <>
        <button
          type="button"
          onClick={() => setShowIOSGuide(true)}
          className="min-h-[40px] px-3 py-2 rounded-lg border border-[#2C352F] bg-[#161A18] text-[#F2F4F2] text-xs font-medium hover:bg-[#1E2420] transition-colors flex items-center gap-1.5 whitespace-nowrap shrink-0"
        >
          <Share2 className="w-3.5 h-3.5 text-amber-500 shrink-0" />
          <span>Instalar iOS</span>
        </button>

        {showIOSGuide && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm">
            <div className="w-full max-w-sm rounded-2xl border border-[#2A322D] bg-[#141816] p-6">
              <div className="flex items-center justify-between">
                <h3 className="font-display text-lg font-semibold tracking-wide uppercase text-[#F2F4F2]">
                  Instalar mesh chat en iOS
                </h3>
                <button
                  type="button"
                  onClick={() => setShowIOSGuide(false)}
                  aria-label="Cerrar"
                  className="min-h-[40px] min-w-[40px] flex items-center justify-center rounded-lg text-[#949E97] hover:text-[#F2F4F2]"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <ol className="mt-4 space-y-2.5 text-sm text-[#C4CCC6]">
                <li>1. Toca el botón Compartir en la barra inferior de Safari.</li>
                <li>2. Desliza y selecciona Agregar a pantalla de inicio.</li>
                <li>3. Abre mesh chat desde tu pantalla para radio en segundo plano.</li>
              </ol>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-5 w-full min-h-[44px] rounded-xl bg-amber-500 text-[#0C0E0D] text-sm font-semibold hover:bg-amber-400 transition-colors"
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

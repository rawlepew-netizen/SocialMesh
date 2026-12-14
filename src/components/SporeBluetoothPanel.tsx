import React, {useEffect, useState} from 'react';
import {
  ArrowUpCircle,
  Download,
  ExternalLink,
  RefreshCw,
  Settings2,
  Share2,
  ShieldCheck,
  Sprout,
} from 'lucide-react';
import {
  downloadSporeInstallerHtml,
  shareSporeViaSystemSheet,
} from '../lib/bluetoothSpore';
import type {BandSpec} from '../lib/bands';
import type {GithubAutoUpdateState} from '../hooks/useGithubAutoUpdate';

interface SporeBluetoothPanelProps {
  callsign: string;
  band: BandSpec;
  isNativeAndroid: boolean;
  githubUpdate: GithubAutoUpdateState;
  onSuppressFocusShield: (suppress: boolean) => void;
}

export const SporeBluetoothPanel: React.FC<SporeBluetoothPanelProps> = ({
  callsign,
  band,
  isNativeAndroid,
  githubUpdate,
  onSuppressFocusShield,
}) => {
  const [btStatus, setBtStatus] = useState<string | null>(null);
  const [editingRepo, setEditingRepo] = useState(!githubUpdate.repoSlug);
  const [repoDraft, setRepoDraft] = useState(githubUpdate.repoSlug ?? '');

  useEffect(() => {
    if (githubUpdate.repoSlug) {
      setRepoDraft(githubUpdate.repoSlug);
    }
  }, [githubUpdate.repoSlug]);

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
    setBtStatus(
      'Archivo "social-mesh-espora.html" generado. Compártelo por Bluetooth para pasarlo a otro teléfono.'
    );
  };

  return (
    <div className="space-y-4">

      <section className="rounded-2xl border border-[#2B2568] bg-[#0E0C2B] shadow-[0_10px_32px_rgba(4,3,20,0.6)] p-4 space-y-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <Sprout className="w-4 h-4 text-[#19F59E] shrink-0" />
            <h2 className="font-display text-base font-bold tracking-tight text-[#F8F7FF]">
              Compartir App
            </h2>
          </div>
          <span className="text-[11px] font-mono text-[#9E97CE]">Bluetooth</span>
        </div>

        <p className="text-xs text-[#C8C2F0] leading-relaxed">
          Pasa <strong className="text-[#F8F7FF]">social mesh</strong> sin internet a tu grupo por
          Bluetooth o Quick Share antes de entrar al festival.
        </p>

        <div className="grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void handleShareViaOS()}
            className="min-h-[42px] px-3 rounded-xl bg-[#19F59E] hover:bg-[#49FFBA] text-[#050414] text-xs font-extrabold transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Share2 className="w-3.5 h-3.5 shrink-0" />
            <span className="truncate">Enviar Bluetooth</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadSpore}
            className="min-h-[42px] px-3 rounded-xl border border-[#3E358E] bg-[#161342] text-xs font-semibold text-[#E8E5FF] hover:bg-[#221D5C] transition-colors flex items-center justify-center gap-1.5 cursor-pointer"
          >
            <Download className="w-3.5 h-3.5 text-[#00E5FF] shrink-0" />
            <span className="truncate">Archivo Espora</span>
          </button>
        </div>

        {btStatus && (
          <p className="text-xs text-[#7DFFCA] bg-[#07271F] border border-[#19F59E]/45 rounded-xl px-3 py-2 leading-relaxed">
            {btStatus}
          </p>
        )}
      </section>

      <section className="rounded-2xl border border-[#2B2568] bg-[#0E0C2B] shadow-[0_10px_32px_rgba(4,3,20,0.6)] p-4 space-y-2">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <ShieldCheck className="w-4 h-4 text-[#19F59E] shrink-0" />
            <h3 className="font-display text-sm font-bold text-[#F8F7FF]">Privacidad local</h3>
          </div>
          <span className="text-[11px] font-mono text-[#19F59E] font-semibold">En RAM</span>
        </div>

        <p className="text-xs text-[#C8C2F0] leading-relaxed">
          Red social fantasma para festivales, campamentos y eventos sin señal. Todo vive en RAM y
          desaparece con los minutos cuando se vacía el lugar; tu radar de encuentro solo se enciende
          con quien acepte tu invitación.
        </p>
      </section>

      <section
        id="panel-actualizacion"
        className="rounded-2xl border border-[#2B2568] bg-[#0E0C2B] shadow-[0_10px_32px_rgba(4,3,20,0.6)] p-4 space-y-3"
      >
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0">
            <ArrowUpCircle className="w-4 h-4 text-[#19F59E] shrink-0" />
            <h3 className="font-display text-sm font-bold text-[#F8F7FF] truncate">
              Actualización GitHub
            </h3>
          </div>
          <div className="flex items-center gap-1.5 shrink-0">
            <span className="text-[11px] font-mono text-[#00E5FF]">
              v{githubUpdate.currentVersion}
            </span>
            <button
              type="button"
              onClick={() => setEditingRepo((v) => !v)}
              aria-label="Configurar repositorio GitHub"
              title="Configurar repositorio GitHub"
              className="p-1 rounded-lg border border-[#2E276E] bg-[#07061C] text-[#9E97CE] hover:text-white cursor-pointer"
            >
              <Settings2 className="w-3.5 h-3.5" />
            </button>
          </div>
        </div>

        {(editingRepo || !githubUpdate.repoSlug) && (
          <form
            onSubmit={(e) => {
              e.preventDefault();
              const saved = githubUpdate.setRepoSlug(repoDraft);
              if (saved) {
                setEditingRepo(false);
                void githubUpdate.checkForUpdates(saved);
              } else {
                void githubUpdate.checkForUpdates(repoDraft);
              }
            }}
            className="flex items-center gap-1.5"
          >
            <input
              type="text"
              value={repoDraft}
              onChange={(e) => setRepoDraft(e.target.value)}
              placeholder="usuario/social-mesh"
              aria-label="Repositorio de GitHub (usuario/repositorio)"
              className="flex-1 min-w-0 min-h-[36px] rounded-xl border border-[#2E276E] bg-[#07061C] focus:border-[#00E5FF] focus:outline-none px-2.5 text-xs font-mono text-[#F8F7FF] placeholder:text-[#7A73AA]"
            />
            <button
              type="submit"
              className="min-h-[36px] px-3 rounded-xl bg-[#00E5FF] hover:bg-[#3CEBFF] text-[#050414] text-xs font-extrabold cursor-pointer shrink-0"
            >
              Guardar
            </button>
          </form>
        )}

        {githubUpdate.repoSlug && !editingRepo && (
          <div className="text-[11px] font-mono text-[#9E97CE] truncate">
            Repo: <span className="text-[#E8E5FF]">{githubUpdate.repoSlug}</span>
          </div>
        )}

        <button
          type="button"
          disabled={githubUpdate.checking || githubUpdate.downloading}
          onClick={() => void githubUpdate.checkForUpdates()}
          className="w-full min-h-[40px] px-3 rounded-xl border border-[#3E358E] bg-[#161342] hover:bg-[#221D5C] text-[#E8E5FF] text-xs font-bold transition-colors flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
        >
          <RefreshCw className={`w-3.5 h-3.5 text-[#00E5FF] ${githubUpdate.checking ? 'animate-spin' : ''}`} />
          <span>
            {githubUpdate.checking ? 'Buscando en GitHub...' : 'Buscar actualización'}
          </span>
        </button>

        {githubUpdate.updateInfo?.hasUpdate && (
          <div className="rounded-xl border border-[#19F59E]/65 bg-[#07271F] p-3 space-y-2">
            <div className="flex items-center justify-between gap-2">
              <span className="text-xs font-extrabold text-[#B8FFE2]">
                Disponible: {githubUpdate.updateInfo.tagName}
              </span>
              {githubUpdate.updateInfo.apkSizeBytes > 0 && (
                <span className="text-[10px] font-mono text-[#19F59E]">
                  {(githubUpdate.updateInfo.apkSizeBytes / (1024 * 1024)).toFixed(1)} MB
                </span>
              )}
            </div>

            {githubUpdate.updateInfo.releaseNotes && (
              <p className="text-[11px] text-[#C8FCE7] leading-snug line-clamp-3">
                {githubUpdate.updateInfo.releaseNotes}
              </p>
            )}

            {githubUpdate.downloading && githubUpdate.downloadPercent !== null && (
              <div className="space-y-1">
                <div className="h-2 w-full rounded-full bg-[#041812] overflow-hidden">
                  <div
                    style={{width: `${githubUpdate.downloadPercent}%`}}
                    className="h-full bg-[#19F59E] transition-all duration-150"
                  />
                </div>
                <div className="text-[10px] font-mono text-[#B8FFE2] text-right">
                  {githubUpdate.downloadPercent}%
                </div>
              </div>
            )}

            <div className="flex items-center gap-2">
              {isNativeAndroid && githubUpdate.updateInfo.apkUrl ? (
                <button
                  type="button"
                  disabled={githubUpdate.downloading}
                  onClick={() => void githubUpdate.installUpdate()}
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#19F59E] hover:bg-[#49FFBA] text-[#050414] text-xs font-extrabold flex items-center justify-center gap-1.5 cursor-pointer disabled:opacity-55"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>
                    {githubUpdate.downloading ? 'Descargando APK...' : 'Descargar e instalar APK'}
                  </span>
                </button>
              ) : (
                <a
                  href={githubUpdate.updateInfo.apkUrl ?? githubUpdate.updateInfo.releaseUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex-1 min-h-[38px] px-3 rounded-xl bg-[#19F59E] hover:bg-[#49FFBA] text-[#050414] text-xs font-extrabold flex items-center justify-center gap-1.5"
                >
                  <ExternalLink className="w-3.5 h-3.5" />
                  <span>
                    {githubUpdate.updateInfo.apkUrl ? 'Descargar APK' : 'Ver release en GitHub'}
                  </span>
                </a>
              )}
            </div>
          </div>
        )}

        {githubUpdate.statusMessage && !githubUpdate.updateInfo?.hasUpdate && (
          <p className="text-[11px] text-[#9EEFFF] bg-[#071D2E] border border-[#00E5FF]/40 rounded-xl px-3 py-2 leading-relaxed">
            {githubUpdate.statusMessage}
          </p>
        )}

        {githubUpdate.errorMessage && (
          <p className="text-[11px] text-[#FFD97D] bg-[#221807] border border-[#FFB800]/45 rounded-xl px-3 py-2 leading-relaxed">
            {githubUpdate.errorMessage}
          </p>
        )}
      </section>
    </div>
  );
};

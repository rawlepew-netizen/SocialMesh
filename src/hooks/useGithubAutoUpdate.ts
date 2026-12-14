import {useCallback, useEffect, useState} from 'react';
import {
  APP_VERSION,
  AUTO_CHECK_INTERVAL_MS,
  checkGithubReleaseUpdate,
  dismissUpdateTag,
  getConfiguredGithubRepo,
  getDismissedUpdateTag,
  getLastAutoCheckAt,
  isTrustedGithubUrl,
  markAutoCheckNow,
  refreshWebServiceWorkerUpdate,
  saveConfiguredGithubRepo,
  type GitHubUpdateInfo,
} from '../lib/githubUpdater';
import {
  downloadAndInstallApkViaBridge,
  getNativeAppVersionInfo,
  isNativeAndroidApp,
  subscribeApkUpdateProgress,
} from '../lib/nativeMeshBridge';

export interface GithubAutoUpdateState {
  currentVersion: string;
  repoSlug: string | null;
  updateInfo: GitHubUpdateInfo | null;
  checking: boolean;
  downloading: boolean;
  downloadPercent: number | null;
  statusMessage: string | null;
  errorMessage: string | null;
  bannerDismissed: boolean;
  setRepoSlug: (raw: string) => string | null;
  checkForUpdates: (overrideRepo?: string) => Promise<void>;
  installUpdate: () => Promise<void>;
  dismissBanner: () => void;
}

export function useGithubAutoUpdate(isRadioOffline: boolean): GithubAutoUpdateState {
  const [currentVersion, setCurrentVersion] = useState(APP_VERSION);
  const [repoSlug, setRepoSlugState] = useState<string | null>(() => getConfiguredGithubRepo());
  const [updateInfo, setUpdateInfo] = useState<GitHubUpdateInfo | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [downloadPercent, setDownloadPercent] = useState<number | null>(null);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [bannerDismissed, setBannerDismissed] = useState(false);

  // Sync actual installed Android APK versionName if running inside Capacitor Android
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    let cancelled = false;
    void getNativeAppVersionInfo().then((info) => {
      if (!cancelled && info?.versionName) {
        setCurrentVersion(info.versionName);
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  // Subscribe to native APK download progress events
  useEffect(() => {
    if (!isNativeAndroidApp()) return;
    return subscribeApkUpdateProgress((percent) => {
      setDownloadPercent(percent);
    });
  }, []);

  const setRepoSlug = useCallback((raw: string): string | null => {
    const saved = saveConfiguredGithubRepo(raw);
    setRepoSlugState(saved);
    setErrorMessage(null);
    return saved;
  }, []);

  const checkForUpdates = useCallback(
    async (overrideRepo?: string) => {
      const targetRepo = overrideRepo ? saveConfiguredGithubRepo(overrideRepo) : repoSlug;
      if (overrideRepo !== undefined) {
        setRepoSlugState(targetRepo);
      }
      if (!targetRepo) {
        setErrorMessage('Configura tu repositorio GitHub (ej. usuario/social-mesh).');
        setStatusMessage(null);
        return;
      }

      setChecking(true);
      setErrorMessage(null);
      setStatusMessage(null);
      try {
        const info = await checkGithubReleaseUpdate(targetRepo, currentVersion);
        markAutoCheckNow();
        setUpdateInfo(info);
        if (info.hasUpdate) {
          setBannerDismissed(false);
          setStatusMessage(
            `Nueva versión ${info.tagName} disponible${info.apkUrl ? ' con APK listo' : ''}.`
          );
        } else {
          setStatusMessage(`Ya tienes la última versión (v${currentVersion}).`);
        }
        if (!isNativeAndroidApp()) {
          void refreshWebServiceWorkerUpdate();
        }
      } catch (err) {
        setErrorMessage(
          err instanceof Error ? err.message : 'No se pudo consultar GitHub en este momento.'
        );
      } finally {
        setChecking(false);
      }
    },
    [currentVersion, repoSlug]
  );

  // Silent automatic check at launch when online & repo is configured (throttled every 4h)
  useEffect(() => {
    if (!repoSlug || isRadioOffline) return;
    if (typeof navigator !== 'undefined' && navigator.onLine === false) return;
    if (Date.now() - getLastAutoCheckAt() < AUTO_CHECK_INTERVAL_MS) return;

    let cancelled = false;
    const timer = setTimeout(() => {
      void checkGithubReleaseUpdate(repoSlug, currentVersion)
        .then((info) => {
          if (cancelled) return;
          markAutoCheckNow();
          setUpdateInfo(info);
          if (info.hasUpdate) {
            const dismissedTag = getDismissedUpdateTag();
            setBannerDismissed(dismissedTag === info.tagName);
          }
        })
        .catch(() => {
          // Silent background check: ignore when offline / no signal at festival
        });
    }, 3500);

    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [currentVersion, isRadioOffline, repoSlug]);

  const installUpdate = useCallback(async () => {
    if (!updateInfo) return;
    setErrorMessage(null);

    if (isNativeAndroidApp() && updateInfo.apkUrl && isTrustedGithubUrl(updateInfo.apkUrl)) {
      setDownloading(true);
      setDownloadPercent(0);
      setStatusMessage('Descargando APK desde GitHub...');
      try {
        const res = await downloadAndInstallApkViaBridge(updateInfo.apkUrl);
        if (res.ok) {
          setStatusMessage('Instalador Android abierto. Confirma la actualización.');
        } else {
          setErrorMessage(
            res.error || 'No se pudo descargar el APK. Puedes abrir el release manualmente.'
          );
          setStatusMessage(null);
        }
      } finally {
        setDownloading(false);
      }
      return;
    }

    // Web / PWA or tag-only release fallback
    await refreshWebServiceWorkerUpdate();
    const targetUrl = updateInfo.apkUrl ?? updateInfo.releaseUrl;
    if (isTrustedGithubUrl(targetUrl)) {
      window.location.assign(targetUrl);
    }
  }, [updateInfo]);

  const dismissBanner = useCallback(() => {
    setBannerDismissed(true);
    if (updateInfo?.tagName) {
      dismissUpdateTag(updateInfo.tagName);
    }
  }, [updateInfo]);

  return {
    currentVersion,
    repoSlug,
    updateInfo,
    checking,
    downloading,
    downloadPercent,
    statusMessage,
    errorMessage,
    bannerDismissed,
    setRepoSlug,
    checkForUpdates,
    installUpdate,
    dismissBanner,
  };
}

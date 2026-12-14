export const APP_VERSION = '1.0.0';

const STORAGE_REPO_KEY = 'mesh_github_repo_v1';
const STORAGE_LAST_CHECK_KEY = 'mesh_github_last_check_v1';
const STORAGE_DISMISSED_TAG_KEY = 'mesh_github_dismissed_tag_v1';

export const AUTO_CHECK_INTERVAL_MS = 4 * 60 * 60 * 1000;

export interface GitHubUpdateInfo {
  repo: string;
  currentVersion: string;
  latestVersion: string;
  tagName: string;
  hasUpdate: boolean;
  apkUrl: string | null;
  apkName: string | null;
  apkSizeBytes: number;
  releaseUrl: string;
  releaseNotes: string;
  publishedAt: string | null;
  checkedAt: number;
  source: 'release' | 'tag';
}

export function normalizeGithubRepoSlug(raw: string): string | null {
  const cleaned = raw
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');
  const parts = cleaned.split('/').filter(Boolean);
  if (parts.length < 2) return null;
  const slug = `${parts[0]}/${parts[1]}`;
  return /^[A-Za-z0-9_.-]+\/[A-Za-z0-9_.-]+$/.test(slug) ? slug : null;
}

export function getEnvGithubRepo(): string | null {
  const envVal = (import.meta.env.VITE_GITHUB_REPO as string | undefined) ?? '';
  return normalizeGithubRepoSlug(envVal);
}

export function getConfiguredGithubRepo(): string | null {
  try {
    const saved = localStorage.getItem(STORAGE_REPO_KEY);
    if (saved) {
      const normalized = normalizeGithubRepoSlug(saved);
      if (normalized) return normalized;
    }
  } catch {
    // Ignore storage restriction
  }
  return getEnvGithubRepo();
}

export function saveConfiguredGithubRepo(raw: string): string | null {
  const normalized = normalizeGithubRepoSlug(raw);
  try {
    if (normalized) {
      localStorage.setItem(STORAGE_REPO_KEY, normalized);
    } else {
      localStorage.removeItem(STORAGE_REPO_KEY);
    }
  } catch {
    // Ignore storage restriction
  }
  return normalized;
}

export function getLastAutoCheckAt(): number {
  try {
    const v = Number(localStorage.getItem(STORAGE_LAST_CHECK_KEY) || '0');
    return Number.isFinite(v) ? v : 0;
  } catch {
    return 0;
  }
}

export function markAutoCheckNow(ts: number = Date.now()): void {
  try {
    localStorage.setItem(STORAGE_LAST_CHECK_KEY, String(ts));
  } catch {
    // Ignore
  }
}

export function getDismissedUpdateTag(): string | null {
  try {
    return localStorage.getItem(STORAGE_DISMISSED_TAG_KEY);
  } catch {
    return null;
  }
}

export function dismissUpdateTag(tagName: string): void {
  try {
    localStorage.setItem(STORAGE_DISMISSED_TAG_KEY, tagName);
  } catch {
    // Ignore
  }
}

function parseVersionParts(raw: string): number[] {
  const clean = raw.trim().replace(/^v/i, '').split('-')[0].split('+')[0];
  return clean
    .split('.')
    .map((p) => {
      const n = parseInt(p.replace(/[^0-9]/g, ''), 10);
      return Number.isFinite(n) ? n : 0;
    });
}

/** Returns >0 if remote > current, 0 if equal, <0 if remote < current. */
export function compareVersions(remoteRaw: string, currentRaw: string): number {
  const r = parseVersionParts(remoteRaw);
  const c = parseVersionParts(currentRaw);
  const len = Math.max(r.length, c.length, 3);
  for (let i = 0; i < len; i++) {
    const rv = r[i] ?? 0;
    const cv = c[i] ?? 0;
    if (rv > cv) return 1;
    if (rv < cv) return -1;
  }
  return 0;
}

export function isTrustedGithubUrl(rawUrl: string | null | undefined): rawUrl is string {
  if (!rawUrl) return false;
  try {
    const u = new URL(rawUrl);
    if (u.protocol !== 'https:') return false;
    const host = u.hostname.toLowerCase();
    return (
      host === 'github.com' ||
      host === 'api.github.com' ||
      host.endsWith('.githubusercontent.com')
    );
  } catch {
    return false;
  }
}

interface GithubAssetJson {
  name?: string;
  browser_download_url?: string;
  size?: number;
}

interface GithubReleaseJson {
  tag_name?: string;
  name?: string;
  body?: string;
  html_url?: string;
  published_at?: string;
  draft?: boolean;
  assets?: GithubAssetJson[];
}

export async function checkGithubReleaseUpdate(
  repoSlug: string,
  currentVersion: string = APP_VERSION
): Promise<GitHubUpdateInfo> {
  const repo = normalizeGithubRepoSlug(repoSlug);
  if (!repo) {
    throw new Error('Repositorio inválido. Usa formato usuario/repositorio.');
  }

  const headers: Record<string, string> = {
    Accept: 'application/vnd.github+json',
  };

  let release: GithubReleaseJson | null = null;
  const latestRes = await fetch(`https://api.github.com/repos/${repo}/releases/latest`, {
    headers,
    cache: 'no-store',
  });

  if (latestRes.ok) {
    release = (await latestRes.json()) as GithubReleaseJson;
  } else if (latestRes.status === 404) {
    // Fallback: repo may have prereleases or only tags
    const listRes = await fetch(`https://api.github.com/repos/${repo}/releases?per_page=3`, {
      headers,
      cache: 'no-store',
    });
    if (listRes.ok) {
      const list = (await listRes.json()) as GithubReleaseJson[];
      release = list.find((r) => !r.draft) ?? null;
    } else if (listRes.status === 404) {
      throw new Error(`Repositorio "${repo}" no encontrado o privado en GitHub.`);
    }
  } else if (latestRes.status === 403) {
    throw new Error('Límite de consultas de GitHub alcanzado. Intenta en unos minutos.');
  } else {
    throw new Error(`GitHub respondió HTTP ${latestRes.status}.`);
  }

  if (release && release.tag_name) {
    const tag = release.tag_name.trim();
    const assets = Array.isArray(release.assets) ? release.assets : [];
    const apkAssets = assets.filter(
      (a) =>
        typeof a.name === 'string' &&
        a.name.toLowerCase().endsWith('.apk') &&
        isTrustedGithubUrl(a.browser_download_url)
    );
    const preferredApk =
      apkAssets.find((a) => a.name!.toLowerCase().includes('release')) ?? apkAssets[0] ?? null;

    const cleanLatest = tag.replace(/^v/i, '');
    const hasUpdate = compareVersions(tag, currentVersion) > 0;
    const releaseUrl = isTrustedGithubUrl(release.html_url)
      ? release.html_url
      : `https://github.com/${repo}/releases`;

    return {
      repo,
      currentVersion,
      latestVersion: cleanLatest || tag,
      tagName: tag,
      hasUpdate,
      apkUrl: preferredApk?.browser_download_url ?? null,
      apkName: preferredApk?.name ?? null,
      apkSizeBytes: typeof preferredApk?.size === 'number' ? preferredApk.size : 0,
      releaseUrl,
      releaseNotes: (release.body || release.name || '').trim().slice(0, 420),
      publishedAt: release.published_at ?? null,
      checkedAt: Date.now(),
      source: 'release',
    };
  }

  // Secondary fallback: check git tags if no GitHub Releases have been published yet
  const tagsRes = await fetch(`https://api.github.com/repos/${repo}/tags?per_page=1`, {
    headers,
    cache: 'no-store',
  });
  if (tagsRes.ok) {
    const tags = (await tagsRes.json()) as Array<{name?: string}>;
    const topTag = tags[0]?.name?.trim();
    if (topTag) {
      const hasUpdate = compareVersions(topTag, currentVersion) > 0;
      return {
        repo,
        currentVersion,
        latestVersion: topTag.replace(/^v/i, ''),
        tagName: topTag,
        hasUpdate,
        apkUrl: null,
        apkName: null,
        apkSizeBytes: 0,
        releaseUrl: `https://github.com/${repo}/releases`,
        releaseNotes: 'Etiqueta detectada sin APK adjunto aún en Releases.',
        publishedAt: null,
        checkedAt: Date.now(),
        source: 'tag',
      };
    }
  }

  return {
    repo,
    currentVersion,
    latestVersion: currentVersion,
    tagName: `v${currentVersion}`,
    hasUpdate: false,
    apkUrl: null,
    apkName: null,
    apkSizeBytes: 0,
    releaseUrl: `https://github.com/${repo}/releases`,
    releaseNotes: 'Sin releases publicados todavía en este repositorio.',
    publishedAt: null,
    checkedAt: Date.now(),
    source: 'release',
  };
}

export async function refreshWebServiceWorkerUpdate(): Promise<boolean> {
  if (typeof navigator === 'undefined' || !('serviceWorker' in navigator)) return false;
  try {
    const regs = await navigator.serviceWorker.getRegistrations();
    await Promise.all(regs.map((r) => r.update()));
    return regs.length > 0;
  } catch {
    return false;
  }
}

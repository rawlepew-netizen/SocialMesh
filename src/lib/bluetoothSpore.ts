import {shareInstalledApkViaNativeBridge} from './nativeMeshBridge';

export async function shareSporeViaSystemSheet(
  appUrl: string,
  callsign: string,
  bandLabel: string
): Promise<{ok: boolean; error?: string}> {
  const nativeRes = await shareInstalledApkViaNativeBridge();
  if (nativeRes.handled && nativeRes.ok) {
    return {ok: true};
  }

  if (typeof navigator !== 'undefined' && 'share' in navigator) {
    try {
      await navigator.share({
        title: 'social mesh — Walkie-Talkie & Radar Festival',
        text: `Únete a la red social fantasma con ${callsign} en ${bandLabel}. Abre e instala social mesh (sin nube):`,
        url: appUrl,
      });
      return {ok: true};
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      if (msg.toLowerCase().includes('abort')) {
        return {ok: false, error: 'Envío cancelado.'};
      }
    }
  }
  return {
    ok: false,
    error: 'Compartir nativo no disponible aquí; descarga el archivo Espora HTML para enviarlo por Bluetooth.',
  };
}

export function downloadSporeInstallerHtml(appUrl: string, bandId: string, senderCallsign: string): void {
  const safeUrl = `${appUrl}${appUrl.includes('?') ? '&' : '?'}band=${encodeURIComponent(bandId)}&spore=${encodeURIComponent(senderCallsign)}`;
  const html = `<!doctype html>
<html lang="es">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width,initial-scale=1" />
  <title>Espora · social mesh</title>
  <style>
    body{margin:0;background:#060518;color:#f8f7ff;font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px;text-align:center}
    .card{max-width:420px;background:#0e0c2b;border:1px solid #2b2568;border-radius:18px;padding:28px}
    h1{margin:0 0 8px;font-size:24px;letter-spacing:.08em;text-transform:uppercase;color:#00e5ff}
    p{color:#c8c2f0;font-size:14px;line-height:1.5;margin:0 0 20px}
    a{display:inline-block;background:#19f59e;color:#050414;text-decoration:none;font-weight:800;padding:14px 22px;border-radius:12px;font-size:15px}
    .brand{margin-top:22px;font-size:12px;letter-spacing:.28em;color:#7a73aa;text-transform:uppercase;font-weight:700}
  </style>
</head>
<body>
  <div class="card">
    <h1>social mesh</h1>
    <p>Espora enviada por <strong>${senderCallsign.replace(/[<>&"]/g, '')}</strong>. Abre la red social fantasma sin señal e instálala en tu teléfono para expandir la malla.</p>
    <a href="${safeUrl}">Abrir e Instalar social mesh</a>
    <div class="brand">bygrind</div>
  </div>
</body>
</html>`;

  const blob = new Blob([html], {type: 'text/html;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'social-mesh-espora.html';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

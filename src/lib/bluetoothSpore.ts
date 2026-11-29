import {shareInstalledApkViaNativeBridge} from './nativeMeshBridge';

export interface DiscoveredBluetoothPeer {
  id: string;
  name: string;
  discoveredAt: number;
  gattConnected: boolean;
}

export function isWebBluetoothAvailable(): boolean {
  return typeof navigator !== 'undefined' && 'bluetooth' in navigator;
}

export async function scanNearbyBluetoothDevice(): Promise<{
  peer?: DiscoveredBluetoothPeer;
  error?: string;
}> {
  if (!isWebBluetoothAvailable()) {
    return {
      error:
        'Este navegador no expone Web Bluetooth directo (usa Chrome en Android/Desktop o comparte la espora por Quick Share / Bluetooth del sistema).',
    };
  }

  try {
    const bt = (navigator as unknown as {
      bluetooth: {
        requestDevice: (opts: {
          acceptAllDevices: boolean;
          optionalServices?: string[];
        }) => Promise<{id: string; name?: string; gatt?: {connect: () => Promise<unknown>}}>;
      };
    }).bluetooth;

    const device = await bt.requestDevice({
      acceptAllDevices: true,
      optionalServices: ['generic_access', 'device_information', 'battery_service'],
    });

    let gattConnected = false;
    try {
      if (device.gatt) {
        await device.gatt.connect();
        gattConnected = true;
      }
    } catch {
      gattConnected = false;
    }

    return {
      peer: {
        id: device.id,
        name: device.name || 'Dispositivo Bluetooth Cercano',
        discoveredAt: Date.now(),
        gattConnected,
      },
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (msg.toLowerCase().includes('cancel')) {
      return {error: 'Búsqueda Bluetooth cancelada por el usuario.'};
    }
    return {
      error:
        'El selector Bluetooth fue bloqueado por el navegador o contexto iframe. Usa "Enviar Espora" (Quick Share / Bluetooth del sistema) o el archivo instalador portátil.',
    };
  }
}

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
        title: 'mesh chat — Instala el Walkie-Talkie Mesh',
        text: `Únete a la burbuja mesh con ${callsign} en ${bandLabel}. Abre e instala mesh chat (sin nube):`,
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
  <title>Espora · mesh chat</title>
  <style>
    body{margin:0;background:#0c0e0d;color:#f2f4f2;font-family:system-ui,-apple-system,sans-serif;display:grid;place-items:center;min-height:100vh;padding:24px;text-align:center}
    .card{max-width:420px;background:#141816;border:1px solid #262d28;border-radius:18px;padding:28px}
    h1{margin:0 0 8px;font-size:24px;letter-spacing:.08em;text-transform:uppercase}
    p{color:#949e97;font-size:14px;line-height:1.5;margin:0 0 20px}
    a{display:inline-block;background:#f59e0b;color:#0c0e0d;text-decoration:none;font-weight:700;padding:14px 22px;border-radius:12px;font-size:15px}
    .brand{margin-top:22px;font-size:12px;letter-spacing:.28em;color:#6b756e;text-transform:uppercase;font-weight:700}
  </style>
</head>
<body>
  <div class="card">
    <h1>mesh chat</h1>
    <p>Espora enviada por <strong>${senderCallsign.replace(/[<>&"]/g, '')}</strong>. Abre el transmisor walkie-talkie fuera de la nube e instálalo en tu dispositivo para expandir la red mesh.</p>
    <a href="${safeUrl}">Abrir e Instalar mesh chat</a>
    <div class="brand">bygrind</div>
  </div>
</body>
</html>`;

  const blob = new Blob([html], {type: 'text/html;charset=utf-8'});
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = 'mesh-chat-espora.html';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  setTimeout(() => URL.revokeObjectURL(url), 1500);
}

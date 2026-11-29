# CLAUDE.md — Handoff Completo de **mesh chat** (BYGRIND) para GitHub & APK Android

Este documento contiene toda la especificación técnica, reglas exactas de producto y el plan paso a paso para que Claude tome este repositorio tal cual está en GitHub y compile la **APK nativa de Android** (con Capacitor + Kotlin nativo y GitHub Actions) conservando al 100% el comportamiento actual.

---

## 1. Reglas Inquebrantables de **mesh chat** (NO modificar ni revertir)

**mesh chat** (firma militar al pie: **BYGRIND**) es un walkie-talkie táctico tipo Zello/Nextel **fuera de la nube**, efímero en RAM, sigiloso y con arquitectura mesh.

1. **Cero nube / Cero base de datos / Borrado silencioso sin cuentas regresivas**:
   - Todo mensaje de voz, foto cifrada o alerta Amber existe únicamente en **memoria RAM** con TTL y se elimina automáticamente en silencio.
   - **Prohibido mostrar cuentas regresivas** o segundos restantes (`Borra en Xs`, `45s`, selectores de duración) en tarjetas, banners o modales.
   - No guardar mensajes en SQLite, Room, Firebase ni archivos persistentes.
2. **Modo Sigiloso Total**:
   - **Prohibido** mostrar listas de nodos conectados, contadores de usuarios por banda, dispositivos Bluetooth cercanos detectados ni avisos de presencia en vivo (`TX VIVO`).
   - Los teléfonos con la app instalada se descubren y enlazan **en automático** para crear la red mesh sin emparejamiento manual.
   - **Sin botón para apagar/encender Bluetooth** ni interruptor de segundo plano: el nodo mesh y el servicio en segundo plano permanecen siempre activos de forma automática e invisible.
3. **Escudo Anti-Captura Permanente**:
   - Siempre activo sin botón para desactivarlo o pausarlo.
   - En Android APK aplicar `WindowManager.LayoutParams.FLAG_SECURE` en `MainActivity` y en cualquier modal/diálogo nativo para bloquear capturas de pantalla y grabación de video a nivel de sistema.
   - Las fotos cifradas (`AES-256-GCM`, sin metadatos EXIF) solo se revelan mientras se mantiene presionado el dedo y llevan marca de agua `PROHIBIDA CAPTURA · <callsign>`.
4. **Bandas de Comunicación y QR Privado con Cámara**:
   - **6 Bandas cifradas** (`band-01` .. `band-06`, cifrado `AES-256-GCM` único por banda) + **1 Banda Pública** (`public`, abierta/sin cifrado).
   - **Bandas Privadas Ocultas**:
     - Se crean con **nombre corto** (máx. 16 caracteres) y **contraseña**.
     - También cuentan con **escáner QR con cámara en vivo** (y respaldo por imagen QR) dentro de `PrivateBandModal` para escanear una banda privada ya creada y unirse al instante sin teclear la contraseña.
     - Viven únicamente en caché local de los equipos que la crearon o escanearon; permanecen ocultas para los demás y desaparecen en cuanto el último nodo sale o se desconecta.
     - Solo puedes estar en **una banda a la vez** y **no existen mensajes privados 1-a-1**.
     - El código **QR es exclusivo para bandas privadas** (`#priv=...`), nunca en Esporas Bluetooth.
5. **Audio Nextel, Límite 20s, TTS Automático y Audífonos**:
   - **Botón PTT grande tipo Zello** limitado a un **máximo de 20 segundos** por grabación con corte automático al llegar a `20.0s`.
   - **Tonos clásicos tipo Nextel**: tono táctico al presionar grabar, tono Roger al terminar y el clásico sonido Nextel justo antes de reproducir cada mensaje de voz entrante.
   - **Sin configuraciones de red/audio ni botones manuales estorbosos**: sin "Fijar micrófono", sin mapeo de teclas, sin botón manual "Leer TTS" y sin interruptor para apagar/encender TTS o audífonos.
   - **Lectura automática TTS siempre activa**: todas las alertas Amber entrantes se leen automáticamente por voz.
   - **Audífonos inteligentes**: integración automática con botones de audífonos Bluetooth/cableados (`MediaSession` / eventos nativos Android `KEYCODE_MEDIA_PLAY_PAUSE`, `KEYCODE_HEADSETHOOK`).
   - **Modo Silencioso por Vibración (`Vibración`)**: silencia mensajes de voz del radio (solo vibra), pero las **Alertas Amber** sí rompen el silencio con tono + vibración + TTS automático.
   - **Modo `Offline Nodo`**: detiene transmisión y audio local, pero el dispositivo sigue trabajando como nodo pasivo de retransmisión mesh en segundo plano.
6. **Identidad Única por Dispositivo**:
   - ID único de dispositivo (`MC-XXXX-XXXX`) + nombre clave automático `Color-Objeto` en español, editable y validado para que no se repita en la burbuja mesh.
7. **Esporas Bluetooth (Distribución sin nube)**:
   - Permite enviar el instalador de la app por Bluetooth / Quick Share del sistema o descargar `mesh-chat-espora.html` sin escanear ni listar dispositivos cercanos. En Android APK, **"Enviar Bluetooth"** debe compartir directamente el archivo `.apk` instalado (`ApplicationInfo.sourceDir` vía `FileProvider` + `Intent.ACTION_SEND`).

---

## 2. Inventario Actual del Proyecto

- `package.json` — React 19, Vite 8, Tailwind v4, `vite-plugin-pwa`, `express`, `ws`, `qrcode`, `jsqr`, `lucide-react`.
- `server.ts` — Relay WebSocket efímero en RAM (`/mesh-ws`) sin disco ni base de datos, con modo sigiloso (no emite listas de nodos ni contadores) y limpieza automática de bandas privadas vacías.
- `src/App.tsx` — Shell responsivo, escudo anti-captura permanente, pie militar **BYGRIND**.
- `src/hooks/useMeshNetwork.ts` — Estado efímero en RAM, limpieza silenciosa por TTL cada 1s, cifrado por banda, cola de audio secuencial, TTS automático para Amber y WakeLock permanente.
- `src/lib/bands.ts` — 6 bandas cifradas + 1 pública + helpers de bandas privadas + generador `Color-Objeto`.
- `src/lib/crypto.ts` — `AES-256-GCM` por banda, derivación SHA-256 para bandas privadas, `encodePrivateInviteHash` / `decodePrivateInviteFromQr`.
- `src/lib/audioRadio.ts` — Grabación WebAudio, tono PTT Nextel, tono Roger, chirp Nextel previo a mensajes entrantes, tono Amber, vibración, TTS y cola secuencial.
- `src/lib/imageEncrypt.ts` — Compresión y eliminación total de EXIF antes de cifrar fotos.
- `src/lib/bluetoothSpore.ts` — Compartir por hoja del sistema (Bluetooth / Quick Share) y descarga de espora HTML portátil.
- `src/components/`:
  - `WalkieTalkieDeck.tsx` — PTT Zello (tope 20s), Zumbido Amber, Foto cifrada, `Audio On / Vibración`, `En Línea / Offline Nodo`, `Purgar RAM` y soporte de audífonos `MediaSession`.
  - `EphemeralFeed.tsx` — Feed temporal sin cuentas regresivas ni segundos visibles y fotos *Hold-to-View*.
  - `BandSelector.tsx` — Selector sigiloso de 6 bandas + Pública + bandas privadas en caché local (sin conteos de nodos).
  - `PrivateBandModal.tsx` — Crear/entrar por nombre corto + contraseña, **escanear QR con cámara en vivo** (`jsqr` + imagen QR fallback) y mostrar QR privado.
  - `AmberComposerModal.tsx` — Redactor de alertas Amber de texto corto (sin selector de segundos).
  - `IdentityPanel.tsx` — Identidad del dispositivo (`MC-XXXX-XXXX` y clave `Color-Objeto` única).
  - `SporeBluetoothPanel.tsx` — Esporas Bluetooth sigilosas y estado permanente del escudo anti-captura.

---

## 3. Plan para Claude: Convertir este Repo en APK Android Real

Cuando el usuario te entregue este repositorio en GitHub y te pida generar la **APK para Android**, implementa lo siguiente:

1. **Capacitor + Android**:
   - Instala `@capacitor/core`, `@capacitor/cli` y `@capacitor/android`.
   - Configura `capacitor.config.ts` (`appId: "com.bygrind.meshchat"`, `appName: "mesh chat"`, `webDir: "dist"`).
   - Ejecuta `npm run build` y `npx cap add android`.
2. **Seguridad y Permisos en Android**:
   - En `MainActivity`, activa permanentemente `window.addFlags(WindowManager.LayoutParams.FLAG_SECURE)`.
   - En `AndroidManifest.xml`, declara `RECORD_AUDIO`, `CAMERA`, `POST_NOTIFICATIONS`, `BLUETOOTH_SCAN`, `BLUETOOTH_ADVERTISE`, `BLUETOOTH_CONNECT`, `ACCESS_FINE_LOCATION` (para BLE en Android <= 11), `NEARBY_WIFI_DEVICES`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_CONNECTED_DEVICE`, `WAKE_LOCK`, `VIBRATE` y configura un `FileProvider` para compartir el APK.
3. **Servicio Mesh Offline en Segundo Plano (Kotlin)**:
   - Crea un `ForegroundService` (`MeshRelayService`) con `PARTIAL_WAKE_LOCK` que arranque con la app y mantenga la red mesh activa en segundo plano de forma invisible/sigilosa.
   - Implementa un plugin nativo Capacitor (`MeshNativePlugin`) usando **Google Nearby Connections (Strategy.P2P_CLUSTER) y/o BLE GATT + Wi-Fi Direct** para que los teléfonos con `mesh chat` instalado se descubran y retransmitan `MeshPacket` cifrados automáticamente entre sí sin internet y sin emparejamiento manual ni mostrar listas de nodos cercanos.
   - Implementa `shareApkSpore()` en Kotlin leyendo `applicationContext.applicationInfo.sourceDir` y lanzando `Intent.ACTION_SEND` (`application/vnd.android.package-archive`) para enviar el instalador `.apk` por Bluetooth desde el botón **Enviar Bluetooth**.
   - Conecta `MediaSessionCompat` nativo + `TextToSpeech` Android para botones de audífonos Bluetooth y lectura automática de alertas Amber incluso con pantalla apagada.
4. **Compilación Automática en GitHub Actions**:
   - Crea `.github/workflows/build-apk.yml` (Ubuntu + Node 22 + Java 17 + Android SDK) que ejecute `npm ci && npm run build && npx cap sync android && cd android && ./gradlew assembleDebug` y suba `app-debug.apk` como Artifact descargable.

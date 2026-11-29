# Guía Termux + GitHub para Montar **mesh chat** (BYGRIND) en Android APK

Esta guía te permite usar **Termux** en tu teléfono Android junto con **GitHub** para compilar automáticamente la `.apk` real (sin necesidad de instalar Android Studio ni SDK pesados dentro de Termux) y también ejecutar el nodo relay local en Termux si lo deseas.

---

## Parte 1: Preparar Termux y subir este proyecto a GitHub

Abre **Termux** en tu Android y ejecuta estos comandos en orden:

```bash
pkg update -y && pkg upgrade -y
pkg install -y git nodejs-lts openssh
```

### 1.1 Configurar Git y tu proyecto descargado
Si descargaste el `.zip` de Google AI Studio en tu carpeta de Descargas (`/sdcard/Download`):

```bash
termux-setup-storage
mkdir -p ~/proyectos && cd ~/proyectos
unzip /sdcard/Download/*.zip -d mesh-chat
cd mesh-chat
```
*(Si ya exportaste directamente a GitHub desde AI Studio, solo clona tu repo con `git clone https://github.com/TU_USUARIO/mesh-chat.git && cd mesh-chat`.)*

### 1.2 Subir a tu repositorio de GitHub
```bash
git config --global user.name "Tu Nombre"
git config --global user.email "tu-correo@ejemplo.com"

git init
git add .
git commit -m "mesh chat Android APK + GitHub Actions"
git branch -M main
git remote add origin https://github.com/TU_USUARIO/mesh-chat.git
git push -u origin main
```
*(Cuando Git te pida contraseña en GitHub, usa un **Personal Access Token** generado en GitHub -> Settings -> Developer settings -> Personal access tokens.)*

---

## Parte 2: Descargar tu APK compilada automáticamente desde GitHub

Este repositorio ya incluye `.github/workflows/build-apk.yml` y el proyecto `android/` configurado con:
- **Red mesh P2P real sin internet (`Google Nearby Connections P2P_CLUSTER`)**: usa automáticamente las antenas de **Bluetooth Clásico + BLE + Wi-Fi Direct** en segundo plano con retransmisión multi-salto tipo alerta Amber, sin mostrar listas de equipos cercanos ni avisos de unión a la red.
- **`FLAG_SECURE`** permanente (bloqueo de capturas de pantalla y grabación de video a nivel Android).
- **`MeshForegroundService`** + solicitud automática para ignorar optimización de batería y mantener la radio activa sin cortes.
- **`AudioFocus` nativo** + compresión ligera de voz (20 kbps) y fotos cifradas (640 px) para transferencia rápida por radio/Bluetooth.
- **Permisos nativos** de micrófono, cámara (para escanear QR de bandas privadas), Bluetooth, Wi-Fi cercano, ubicación, vibración y notificaciones.
- **`MeshBridgePlugin`** para compartir directamente el archivo `.apk` instalado por Bluetooth / Quick Share desde el botón **Enviar Bluetooth**.

Pasos para obtener la `.apk`:
1. Entra a tu repositorio en **GitHub** desde el navegador.
2. Toca la pestaña **Actions**.
3. Abre la ejecución de **Build Android APK** (tarda ~3 minutos).
4. Baja hasta **Artifacts** y descarga **`mesh-chat-android-apk`**.
5. Descomprime el archivo descargado e instala **`app-debug.apk`** en tu Android.
*(Opcional: si configuras los Repository Secrets `ANDROID_KEYSTORE_BASE64`, `ANDROID_KEYSTORE_PASSWORD`, `ANDROID_KEY_ALIAS` y `ANDROID_KEY_PASSWORD` en GitHub, también generará el artifact firmado **`mesh-chat-android-release-apk`**.)*

---

## Parte 3 (Opcional): Correr el nodo relay local en Termux

Si quieres levantar un nodo relay local directo en tu Android desde Termux (por ejemplo en una red Wi-Fi local o zona compartida sin internet):

```bash
cd ~/proyectos/mesh-chat
npm install
npm run build
npm start
```
El servidor quedará escuchando en `http://0.0.0.0:3000` (y WebSocket en `ws://127.0.0.1:3000/mesh-ws`).

Si compilas la APK apuntando a un servidor específico en tu red local, puedes definir el secreto/variable `VITE_MESH_RELAY_URL` (por ejemplo `ws://192.168.43.1:3000/mesh-ws`) en GitHub Actions -> Repository Variables antes de lanzar el workflow.

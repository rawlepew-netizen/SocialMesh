package com.bygrind.meshchat;

import android.Manifest;
import android.content.Context;
import android.content.pm.PackageManager;
import android.media.AudioManager;
import android.media.MediaRecorder;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Base64;

import androidx.core.content.ContextCompat;

import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.util.Arrays;

public final class NativeRadioRecorder {
    private static final int MAX_DURATION_MS = 21_000;
    private static final int MIN_DURATION_MS = 250;

    private final Handler mainHandler = new Handler(Looper.getMainLooper());
    private MediaRecorder mediaRecorder;
    private File tempFile;
    private long startedAtMs = 0L;
    private volatile boolean recording = false;

    public static final class StopResult {
        public final boolean ok;
        public final boolean tooShort;
        public final String base64;
        public final String mimeType;
        public final int durationMs;
        public final String error;

        private StopResult(boolean ok, boolean tooShort, String base64, String mimeType, int durationMs, String error) {
            this.ok = ok;
            this.tooShort = tooShort;
            this.base64 = base64;
            this.mimeType = mimeType;
            this.durationMs = durationMs;
            this.error = error;
        }

        static StopResult success(String base64, int durationMs) {
            return new StopResult(true, false, base64, "audio/mp4", durationMs, "");
        }

        static StopResult tooShort() {
            return new StopResult(false, true, "", "audio/mp4", 0, "");
        }

        static StopResult error(String msg) {
            return new StopResult(false, false, "", "audio/mp4", 0, msg != null ? msg : "Error de grabación");
        }
    }

    private final Runnable amplitudeTicker = new Runnable() {
        @Override
        public void run() {
            MediaRecorder mr = mediaRecorder;
            if (!recording || mr == null) {
                return;
            }
            try {
                int amp = mr.getMaxAmplitude();
                double normalized = Math.min(1.0, Math.sqrt(Math.max(0, amp) / 32767.0) * 1.15);
                MeshBridgePlugin.emitMicLevel(normalized);
            } catch (Exception ignored) {
                // Ignore amplitude poll glitch
            }
            if (recording) {
                mainHandler.postDelayed(this, 70L);
            }
        }
    };

    public synchronized boolean startRecording(Context context, StringBuilder outError) {
        if (context == null) {
            if (outError != null) outError.append("Contexto no disponible");
            return false;
        }
        if (ContextCompat.checkSelfPermission(context, Manifest.permission.RECORD_AUDIO)
            != PackageManager.PERMISSION_GRANTED) {
            if (outError != null) outError.append("Permiso de micrófono requerido");
            return false;
        }

        cancelRecording();
        MeshForegroundService.stopNativePlayback();

        try {
            AudioManager am = (AudioManager) context.getSystemService(Context.AUDIO_SERVICE);
            if (am != null && am.getMode() != AudioManager.MODE_NORMAL) {
                am.setMode(AudioManager.MODE_NORMAL);
            }
        } catch (Exception ignored) {
            // Ignore audio mode reset failure
        }

        int[] sources = new int[]{
            MediaRecorder.AudioSource.MIC,
            MediaRecorder.AudioSource.VOICE_RECOGNITION,
            MediaRecorder.AudioSource.DEFAULT
        };

        Exception lastErr = null;
        for (int source : sources) {
            if (tryStartWithSource(context, source)) {
                return true;
            }
            lastErr = new IllegalStateException("AudioSource " + source + " failed");
        }

        cancelRecording();
        if (outError != null) {
            outError.append(lastErr != null ? lastErr.getMessage() : "No se pudo abrir el micrófono");
        }
        return false;
    }

    @SuppressWarnings("deprecation")
    private boolean tryStartWithSource(Context context, int audioSource) {
        File candidateFile = null;
        MediaRecorder mr = null;
        try {
            candidateFile = File.createTempFile("tx_voice_", ".m4a", context.getCacheDir());
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                mr = new MediaRecorder(context);
            } else {
                mr = new MediaRecorder();
            }
            mr.setAudioSource(audioSource);
            mr.setOutputFormat(MediaRecorder.OutputFormat.MPEG_4);
            mr.setAudioEncoder(MediaRecorder.AudioEncoder.AAC);
            mr.setAudioChannels(1);
            mr.setAudioSamplingRate(44100);
            mr.setAudioEncodingBitRate(48000);
            mr.setMaxDuration(MAX_DURATION_MS);
            mr.setOutputFile(candidateFile.getAbsolutePath());
            mr.prepare();
            mr.start();

            this.mediaRecorder = mr;
            this.tempFile = candidateFile;
            this.startedAtMs = System.currentTimeMillis();
            this.recording = true;
            mainHandler.postDelayed(amplitudeTicker, 70L);
            return true;
        } catch (Exception e) {
            if (mr != null) {
                try {
                    mr.reset();
                } catch (Exception ignored) {}
                try {
                    mr.release();
                } catch (Exception ignored) {}
            }
            if (candidateFile != null && candidateFile.exists()) {
                //noinspection ResultOfMethodCallIgnored
                candidateFile.delete();
            }
            return false;
        }
    }

    public synchronized StopResult stopRecording() {
        mainHandler.removeCallbacks(amplitudeTicker);
        MeshBridgePlugin.emitMicLevel(0.0);

        MediaRecorder mr = mediaRecorder;
        File file = tempFile;
        long start = startedAtMs;
        mediaRecorder = null;
        tempFile = null;
        recording = false;

        if (mr == null || file == null) {
            shredAndDelete(file);
            return StopResult.error("Grabación no activa");
        }

        int durationMs = (int) Math.max(0L, System.currentTimeMillis() - start);
        boolean stoppedCleanly = false;
        try {
            mr.stop();
            stoppedCleanly = true;
        } catch (RuntimeException ignored) {
            // Stop fails if clip is shorter than a single frame
        } finally {
            try {
                mr.reset();
            } catch (Exception ignored) {}
            try {
                mr.release();
            } catch (Exception ignored) {}
        }

        try {
            if (!stoppedCleanly || durationMs < MIN_DURATION_MS || !file.exists() || file.length() < 256) {
                return StopResult.tooShort();
            }

            byte[] audioBytes = readFileBytes(file);
            if (audioBytes.length < 256) {
                return StopResult.tooShort();
            }
            String b64 = Base64.encodeToString(audioBytes, Base64.NO_WRAP);
            Arrays.fill(audioBytes, (byte) 0);
            return StopResult.success(b64, Math.min(20_000, durationMs));
        } catch (Exception e) {
            return StopResult.error(e.getMessage());
        } finally {
            shredAndDelete(file);
        }
    }

    public synchronized void cancelRecording() {
        mainHandler.removeCallbacks(amplitudeTicker);
        MeshBridgePlugin.emitMicLevel(0.0);
        recording = false;
        MediaRecorder mr = mediaRecorder;
        File file = tempFile;
        mediaRecorder = null;
        tempFile = null;

        if (mr != null) {
            try {
                mr.stop();
            } catch (Exception ignored) {}
            try {
                mr.reset();
            } catch (Exception ignored) {}
            try {
                mr.release();
            } catch (Exception ignored) {}
        }
        shredAndDelete(file);
    }

    private byte[] readFileBytes(File file) throws Exception {
        try (FileInputStream fis = new FileInputStream(file);
             ByteArrayOutputStream bos = new ByteArrayOutputStream()) {
            byte[] buf = new byte[8192];
            int len;
            while ((len = fis.read(buf)) != -1) {
                bos.write(buf, 0, len);
            }
            return bos.toByteArray();
        }
    }

    private void shredAndDelete(File file) {
        if (file != null && file.exists()) {
            //noinspection ResultOfMethodCallIgnored
            file.delete();
        }
    }
}

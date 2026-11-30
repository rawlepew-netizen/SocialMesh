package com.bygrind.meshchat;

import android.content.Context;
import android.media.AudioAttributes;
import android.media.AudioFocusRequest;
import android.media.AudioFormat;
import android.media.AudioManager;
import android.media.AudioTrack;
import android.media.MediaDataSource;
import android.media.MediaPlayer;
import android.os.Build;
import android.os.VibrationEffect;
import android.os.Vibrator;
import android.os.VibratorManager;
import android.speech.tts.TextToSpeech;
import android.util.Base64;

import java.io.File;
import java.io.FileOutputStream;
import java.util.Locale;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicReference;

public final class NativeRadioAudioPlayer {
    private static final int SAMPLE_RATE = 22050;
    private static final int MAX_CLIP_WAIT_SECONDS = 25;

    private final Context appContext;
    private final ExecutorService queueExecutor = Executors.newSingleThreadExecutor();
    private final AtomicReference<MediaPlayer> activeMediaPlayer = new AtomicReference<>(null);
    private final Object ttsLock = new Object();

    private TextToSpeech tts;
    private volatile boolean ttsReady = false;
    private AudioFocusRequest activeAudioFocusRequest;
    private final AudioManager.OnAudioFocusChangeListener legacyFocusListener = focusChange -> {};

    public NativeRadioAudioPlayer(Context context) {
        this.appContext = context.getApplicationContext();
        initTts();
    }

    private void initTts() {
        try {
            tts = new TextToSpeech(appContext, status -> {
                if (status == TextToSpeech.SUCCESS) {
                    synchronized (ttsLock) {
                        if (tts != null) {
                            int res = tts.setLanguage(new Locale("es", "MX"));
                            if (res == TextToSpeech.LANG_MISSING_DATA || res == TextToSpeech.LANG_NOT_SUPPORTED) {
                                tts.setLanguage(Locale.getDefault());
                            }
                            tts.setSpeechRate(1.05f);
                            ttsReady = true;
                        }
                    }
                }
            });
        } catch (Exception ignored) {
            ttsReady = false;
        }
    }

    public void enqueueVoiceClip(String packetId, String base64Audio, boolean playIncomingChirp) {
        if (base64Audio == null || base64Audio.isEmpty()) return;
        queueExecutor.execute(() -> {
            byte[] audioBytes;
            try {
                audioBytes = Base64.decode(base64Audio, Base64.DEFAULT);
            } catch (Exception e) {
                return;
            }
            if (audioBytes == null || audioBytes.length == 0) return;

            if (packetId != null && !packetId.isEmpty()) {
                MeshBridgePlugin.emitPlaybackState(packetId, true);
            }
            requestAudioFocus();
            try {
                if (playIncomingChirp) {
                    playNextelIncomingChirpSync();
                }
                playAudioBytesSync(audioBytes);
            } finally {
                abandonAudioFocus();
                if (packetId != null && !packetId.isEmpty()) {
                    MeshBridgePlugin.emitPlaybackState(packetId, false);
                }
            }
        });
    }

    public void triggerAmberAlert(String senderCallsign, String messageText) {
        vibratePattern(new long[]{0, 220, 90, 220, 90, 380});
        queueExecutor.execute(() -> {
            requestAudioFocus();
            try {
                playAmberBuzzSync();
                if (messageText != null && !messageText.trim().isEmpty()) {
                    String spoken = "Alerta de " + (senderCallsign != null ? senderCallsign : "radio") + ": " + messageText;
                    speakTextSync(spoken);
                }
            } finally {
                abandonAudioFocus();
            }
        });
    }

    public void vibrateSilentMessage() {
        vibratePattern(new long[]{0, 90});
    }

    public void stopActivePlayback() {
        MediaPlayer mp = activeMediaPlayer.getAndSet(null);
        if (mp != null) {
            try {
                if (mp.isPlaying()) {
                    mp.stop();
                }
            } catch (Exception ignored) {
                // Ignore
            }
            try {
                mp.release();
            } catch (Exception ignored) {
                // Ignore
            }
        }
        synchronized (ttsLock) {
            if (tts != null && ttsReady) {
                try {
                    tts.stop();
                } catch (Exception ignored) {
                    // Ignore
                }
            }
        }
        abandonAudioFocus();
    }

    public void shutdown() {
        stopActivePlayback();
        queueExecutor.shutdownNow();
        synchronized (ttsLock) {
            if (tts != null) {
                try {
                    tts.shutdown();
                } catch (Exception ignored) {
                    // Ignore
                }
                tts = null;
                ttsReady = false;
            }
        }
    }

    private void playAudioBytesSync(byte[] audioBytes) {
        MediaPlayer mp = new MediaPlayer();
        CountDownLatch latch = new CountDownLatch(1);
        activeMediaPlayer.set(mp);
        File tempFile = null;

        try {
            mp.setAudioAttributes(
                new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build()
            );
            mp.setOnCompletionListener(player -> latch.countDown());
            mp.setOnErrorListener((player, what, extra) -> {
                latch.countDown();
                return true;
            });

            try {
                tempFile = File.createTempFile("rx_", ".webm", appContext.getCacheDir());
                try (FileOutputStream fos = new FileOutputStream(tempFile)) {
                    fos.write(audioBytes);
                    fos.flush();
                }
                mp.setDataSource(tempFile.getAbsolutePath());
            } catch (Exception fileErr) {
                mp.setDataSource(new InMemoryMediaDataSource(audioBytes));
            }

            mp.prepare();
            mp.start();
            latch.await(MAX_CLIP_WAIT_SECONDS, TimeUnit.SECONDS);
        } catch (Exception ignored) {
            // Ignore malformed or interrupted clip
        } finally {
            activeMediaPlayer.compareAndSet(mp, null);
            try {
                if (mp.isPlaying()) {
                    mp.stop();
                }
            } catch (Exception ignored) {
                // Ignore
            }
            try {
                mp.release();
            } catch (Exception ignored) {
                // Ignore
            }
            if (tempFile != null && tempFile.exists()) {
                // Ephemeral wipe immediately after playback
                //noinspection ResultOfMethodCallIgnored
                tempFile.delete();
            }
        }
    }

    private void speakTextSync(String text) {
        synchronized (ttsLock) {
            if (tts == null || !ttsReady) return;
            try {
                tts.speak(text, TextToSpeech.QUEUE_ADD, null, "amber-" + System.currentTimeMillis());
            } catch (Exception ignored) {
                return;
            }
        }
        try {
            Thread.sleep(Math.min(5000L, Math.max(1200L, text.length() * 65L)));
        } catch (InterruptedException ignored) {
            Thread.currentThread().interrupt();
        }
    }

    private void playNextelIncomingChirpSync() {
        // 4 crisp pulses at 2050Hz / 2560Hz (~230ms total)
        int totalSamples = (int) (SAMPLE_RATE * 0.23);
        short[] pcm = new short[totalSamples];
        int[][] pulses = {
            {0, 32, 2050},
            {52, 84, 2560},
            {104, 136, 2050},
            {156, 201, 2560}
        };
        for (int[] p : pulses) {
            int start = (p[0] * SAMPLE_RATE) / 1000;
            int end = Math.min(totalSamples, (p[1] * SAMPLE_RATE) / 1000);
            double freq = p[2];
            for (int i = start; i < end; i++) {
                double phase = (2.0 * Math.PI * freq * (i - start)) / SAMPLE_RATE;
                double square = Math.sin(phase) >= 0 ? 1.0 : -1.0;
                pcm[i] = (short) (square * 3200);
            }
        }
        playPcmStaticSync(pcm, 250);
    }

    private void playAmberBuzzSync() {
        // Dual-tone emergency attention signal (853 Hz + 960 Hz)
        int totalSamples = (int) (SAMPLE_RATE * 0.52);
        short[] pcm = new short[totalSamples];
        int[][] pulses = {
            {0, 220},
            {280, 500}
        };
        for (int[] p : pulses) {
            int start = (p[0] * SAMPLE_RATE) / 1000;
            int end = Math.min(totalSamples, (p[1] * SAMPLE_RATE) / 1000);
            for (int i = start; i < end; i++) {
                double t = (double) (i - start) / SAMPLE_RATE;
                double wave = 0.5 * Math.sin(2.0 * Math.PI * 853.0 * t)
                    + 0.5 * Math.sin(2.0 * Math.PI * 960.0 * t);
                pcm[i] = (short) (wave * 6800);
            }
        }
        playPcmStaticSync(pcm, 530);
    }

    private void playPcmStaticSync(short[] pcm, long durationMs) {
        AudioTrack track = null;
        try {
            track = new AudioTrack.Builder()
                .setAudioAttributes(
                    new AudioAttributes.Builder()
                        .setUsage(AudioAttributes.USAGE_MEDIA)
                        .setContentType(AudioAttributes.CONTENT_TYPE_SONIFICATION)
                        .build()
                )
                .setAudioFormat(
                    new AudioFormat.Builder()
                        .setEncoding(AudioFormat.ENCODING_PCM_16BIT)
                        .setSampleRate(SAMPLE_RATE)
                        .setChannelMask(AudioFormat.CHANNEL_OUT_MONO)
                        .build()
                )
                .setTransferMode(AudioTrack.MODE_STATIC)
                .setBufferSizeInBytes(pcm.length * 2)
                .build();
            track.write(pcm, 0, pcm.length);
            track.play();
            Thread.sleep(durationMs);
        } catch (Exception ignored) {
            // Ignore audio track error
        } finally {
            if (track != null) {
                try {
                    track.stop();
                } catch (Exception ignored) {
                    // Ignore
                }
                try {
                    track.release();
                } catch (Exception ignored) {
                    // Ignore
                }
            }
        }
    }

    @SuppressWarnings("deprecation")
    private void vibratePattern(long[] pattern) {
        try {
            Vibrator vibrator;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) {
                VibratorManager vm = (VibratorManager) appContext.getSystemService(Context.VIBRATOR_MANAGER_SERVICE);
                vibrator = vm != null ? vm.getDefaultVibrator() : null;
            } else {
                vibrator = (Vibrator) appContext.getSystemService(Context.VIBRATOR_SERVICE);
            }
            if (vibrator == null || !vibrator.hasVibrator()) return;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                vibrator.vibrate(VibrationEffect.createWaveform(pattern, -1));
            } else {
                vibrator.vibrate(pattern, -1);
            }
        } catch (Exception ignored) {
            // Ignore vibration failure
        }
    }

    @SuppressWarnings("deprecation")
    public void requestAudioFocus() {
        AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (activeAudioFocusRequest == null) {
                AudioAttributes attrs = new AudioAttributes.Builder()
                    .setUsage(AudioAttributes.USAGE_MEDIA)
                    .setContentType(AudioAttributes.CONTENT_TYPE_SPEECH)
                    .build();
                activeAudioFocusRequest = new AudioFocusRequest.Builder(
                    AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
                )
                    .setAudioAttributes(attrs)
                    .setOnAudioFocusChangeListener(legacyFocusListener)
                    .build();
            }
            am.requestAudioFocus(activeAudioFocusRequest);
        } else {
            am.requestAudioFocus(
                legacyFocusListener,
                AudioManager.STREAM_MUSIC,
                AudioManager.AUDIOFOCUS_GAIN_TRANSIENT_MAY_DUCK
            );
        }
    }

    @SuppressWarnings("deprecation")
    public void abandonAudioFocus() {
        AudioManager am = (AudioManager) appContext.getSystemService(Context.AUDIO_SERVICE);
        if (am == null) return;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            if (activeAudioFocusRequest != null) {
                am.abandonAudioFocusRequest(activeAudioFocusRequest);
            }
        } else {
            am.abandonAudioFocus(legacyFocusListener);
        }
    }

    private static final class InMemoryMediaDataSource extends MediaDataSource {
        private final byte[] data;

        InMemoryMediaDataSource(byte[] data) {
            this.data = data;
        }

        @Override
        public int readAt(long position, byte[] buffer, int offset, int size) {
            if (position < 0 || position >= data.length) {
                return -1;
            }
            int remaining = data.length - (int) position;
            int count = Math.min(size, remaining);
            System.arraycopy(data, (int) position, buffer, offset, count);
            return count;
        }

        @Override
        public long getSize() {
            return data.length;
        }

        @Override
        public void close() {
            // Pure RAM buffer; nothing to close
        }
    }
}

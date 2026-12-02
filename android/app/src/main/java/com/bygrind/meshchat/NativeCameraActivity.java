package com.bygrind.meshchat;

import android.Manifest;
import android.app.Activity;
import android.content.Context;
import android.content.pm.PackageManager;
import android.graphics.Bitmap;
import android.graphics.BitmapFactory;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.ColorMatrix;
import android.graphics.ColorMatrixColorFilter;
import android.graphics.ImageFormat;
import android.graphics.Matrix;
import android.graphics.Paint;
import android.graphics.SurfaceTexture;
import android.graphics.drawable.GradientDrawable;
import android.hardware.camera2.CameraAccessException;
import android.hardware.camera2.CameraCaptureSession;
import android.hardware.camera2.CameraCharacteristics;
import android.hardware.camera2.CameraDevice;
import android.hardware.camera2.CameraManager;
import android.hardware.camera2.CameraMetadata;
import android.hardware.camera2.CaptureRequest;
import android.hardware.camera2.params.StreamConfigurationMap;
import android.media.ExifInterface;
import android.media.Image;
import android.media.ImageReader;
import android.os.Bundle;
import android.os.Handler;
import android.os.HandlerThread;
import android.util.Size;
import android.util.SparseIntArray;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.Surface;
import android.view.TextureView;
import android.view.View;
import android.view.WindowManager;
import android.widget.Button;
import android.widget.FrameLayout;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.annotation.NonNull;
import androidx.appcompat.app.AppCompatActivity;
import androidx.core.app.ActivityCompat;
import androidx.core.content.ContextCompat;

import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.nio.ByteBuffer;
import java.util.Arrays;
import java.util.Collections;
import java.util.Comparator;
import java.util.concurrent.atomic.AtomicReference;

public class NativeCameraActivity extends AppCompatActivity {
    private static final int CAMERA_PERM_REQ = 4488;
    private static final int MAX_PHOTO_DIM = 720;
    private static final int JPEG_QUALITY = 78;

    private static final AtomicReference<byte[]> pendingPhotoHolder = new AtomicReference<>(null);

    private static final SparseIntArray ORIENTATIONS = new SparseIntArray();
    static {
        ORIENTATIONS.append(Surface.ROTATION_0, 90);
        ORIENTATIONS.append(Surface.ROTATION_90, 0);
        ORIENTATIONS.append(Surface.ROTATION_180, 270);
        ORIENTATIONS.append(Surface.ROTATION_270, 180);
    }

    public static byte[] consumePendingJpegBytes() {
        return pendingPhotoHolder.getAndSet(null);
    }

    private TextureView textureView;
    private ImageView previewImageView;
    private View shutterButton;
    private View flashButton;
    private View flipButton;
    private TextView flashText;
    private LinearLayout captureControlsBar;
    private LinearLayout confirmControlsBar;
    private TextView statusLabel;

    private CameraManager cameraManager;
    private CameraDevice cameraDevice;
    private CameraCaptureSession captureSession;
    private ImageReader imageReader;
    private Surface previewSurface;
    private HandlerThread backgroundThread;
    private Handler backgroundHandler;

    private String activeCameraId;
    private Size previewSize = new Size(1280, 960);
    private int sensorOrientation = 90;
    private boolean useFrontCamera = false;
    private boolean flashOn = false;
    private boolean hdrSupported = false;
    private volatile boolean captureInFlight = false;
    private volatile byte[] capturedJpegBytes = null;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        pendingPhotoHolder.set(null);

        cameraManager = (CameraManager) getSystemService(Context.CAMERA_SERVICE);
        buildCameraUi();

        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            ActivityCompat.requestPermissions(this, new String[]{Manifest.permission.CAMERA}, CAMERA_PERM_REQ);
        }
    }

    @Override
    protected void onResume() {
        super.onResume();
        getWindow().addFlags(WindowManager.LayoutParams.FLAG_SECURE);
        startBackgroundThread();
        if (capturedJpegBytes == null && ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) == PackageManager.PERMISSION_GRANTED) {
            if (textureView.isAvailable()) {
                openCamera(textureView.getWidth(), textureView.getHeight());
            } else {
                textureView.setSurfaceTextureListener(surfaceTextureListener);
            }
        }
    }

    @Override
    protected void onPause() {
        closeCamera();
        stopBackgroundThread();
        super.onPause();
    }

    @Override
    protected void onDestroy() {
        capturedJpegBytes = null;
        super.onDestroy();
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, @NonNull String[] permissions, @NonNull int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode == CAMERA_PERM_REQ) {
            if (grantResults.length > 0 && grantResults[0] == PackageManager.PERMISSION_GRANTED) {
                if (textureView.isAvailable()) {
                    openCamera(textureView.getWidth(), textureView.getHeight());
                } else {
                    textureView.setSurfaceTextureListener(surfaceTextureListener);
                }
            } else {
                statusLabel.setText("Permiso de cámara requerido");
                statusLabel.setVisibility(View.VISIBLE);
            }
        }
    }

    private void buildCameraUi() {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.BLACK);

        textureView = new TextureView(this);
        root.addView(textureView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        previewImageView = new ImageView(this);
        previewImageView.setScaleType(ImageView.ScaleType.FIT_CENTER);
        previewImageView.setBackgroundColor(Color.BLACK);
        previewImageView.setVisibility(View.GONE);
        root.addView(previewImageView, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.MATCH_PARENT
        ));

        statusLabel = new TextView(this);
        statusLabel.setTextColor(Color.WHITE);
        statusLabel.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        statusLabel.setGravity(Gravity.CENTER);
        statusLabel.setVisibility(View.GONE);
        root.addView(statusLabel, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.WRAP_CONTENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        ));

        // Top Bar (Close, Flash, Flip)
        LinearLayout topBar = new LinearLayout(this);
        topBar.setOrientation(LinearLayout.HORIZONTAL);
        topBar.setGravity(Gravity.CENTER_VERTICAL);
        int pad = dp(16);
        topBar.setPadding(pad, dp(36), pad, pad);

        Button closeBtn = createPillButton("✕", Color.argb(150, 12, 14, 13), Color.WHITE);
        closeBtn.setOnClickListener(v -> {
            pendingPhotoHolder.set(null);
            setResult(Activity.RESULT_CANCELED);
            finish();
        });

        View spacer = new View(this);
        LinearLayout.LayoutParams spacerParams = new LinearLayout.LayoutParams(0, 1, 1f);

        Button fBtn = createPillButton("⚡ OFF", Color.argb(150, 12, 14, 13), Color.WHITE);
        flashText = fBtn;
        flashButton = fBtn;
        fBtn.setOnClickListener(v -> {
            flashOn = !flashOn;
            flashText.setText(flashOn ? "⚡ ON" : "⚡ OFF");
            flashText.setTextColor(flashOn ? Color.rgb(251, 191, 36) : Color.WHITE);
            updatePreviewRequest();
        });

        Button swBtn = createPillButton("↻", Color.argb(150, 12, 14, 13), Color.WHITE);
        flipButton = swBtn;
        swBtn.setOnClickListener(v -> {
            useFrontCamera = !useFrontCamera;
            flashOn = false;
            flashText.setText("⚡ OFF");
            flashText.setTextColor(Color.WHITE);
            closeCamera();
            if (textureView.isAvailable()) {
                openCamera(textureView.getWidth(), textureView.getHeight());
            }
        });

        topBar.addView(closeBtn);
        topBar.addView(spacer, spacerParams);
        LinearLayout.LayoutParams flashLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.WRAP_CONTENT,
            dp(42)
        );
        flashLp.setMarginEnd(dp(10));
        topBar.addView(fBtn, flashLp);
        topBar.addView(swBtn);

        root.addView(topBar, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.TOP
        ));

        // Bottom Capture Bar
        captureControlsBar = new LinearLayout(this);
        captureControlsBar.setOrientation(LinearLayout.HORIZONTAL);
        captureControlsBar.setGravity(Gravity.CENTER);
        captureControlsBar.setPadding(pad, dp(16), pad, dp(34));

        FrameLayout shutterOuter = new FrameLayout(this);
        GradientDrawable outerRing = new GradientDrawable();
        outerRing.setShape(GradientDrawable.OVAL);
        outerRing.setColor(Color.TRANSPARENT);
        outerRing.setStroke(dp(4), Color.WHITE);
        shutterOuter.setBackground(outerRing);
        int outerSize = dp(78);

        View shutterInner = new View(this);
        GradientDrawable innerDot = new GradientDrawable();
        innerDot.setShape(GradientDrawable.OVAL);
        innerDot.setColor(Color.WHITE);
        shutterInner.setBackground(innerDot);
        FrameLayout.LayoutParams innerLp = new FrameLayout.LayoutParams(dp(62), dp(62), Gravity.CENTER);
        shutterOuter.addView(shutterInner, innerLp);

        shutterButton = shutterOuter;
        shutterOuter.setOnClickListener(v -> takeInstantPicture());

        captureControlsBar.addView(shutterOuter, new LinearLayout.LayoutParams(outerSize, outerSize));
        root.addView(captureControlsBar, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        ));

        // Bottom Confirm Bar (Repetir / Enviar)
        confirmControlsBar = new LinearLayout(this);
        confirmControlsBar.setOrientation(LinearLayout.HORIZONTAL);
        confirmControlsBar.setGravity(Gravity.CENTER);
        confirmControlsBar.setPadding(dp(20), dp(16), dp(20), dp(34));
        confirmControlsBar.setVisibility(View.GONE);

        Button retakeBtn = createPillButton("Repetir", Color.argb(200, 30, 36, 32), Color.WHITE);
        LinearLayout.LayoutParams retakeLp = new LinearLayout.LayoutParams(0, dp(50), 1f);
        retakeLp.setMarginEnd(dp(12));
        retakeBtn.setOnClickListener(v -> resetToLivePreview());

        Button sendBtn = createPillButton("Enviar Foto", Color.rgb(16, 185, 129), Color.rgb(10, 14, 12));
        LinearLayout.LayoutParams sendLp = new LinearLayout.LayoutParams(0, dp(50), 1f);
        sendBtn.setOnClickListener(v -> {
            byte[] jpeg = capturedJpegBytes;
            if (jpeg != null && jpeg.length > 0) {
                pendingPhotoHolder.set(jpeg);
                setResult(Activity.RESULT_OK);
            } else {
                pendingPhotoHolder.set(null);
                setResult(Activity.RESULT_CANCELED);
            }
            finish();
        });

        confirmControlsBar.addView(retakeBtn, retakeLp);
        confirmControlsBar.addView(sendBtn, sendLp);
        root.addView(confirmControlsBar, new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.BOTTOM
        ));

        setContentView(root);
    }

    private Button createPillButton(String text, int bgColor, int textColor) {
        Button btn = new Button(this);
        btn.setText(text);
        btn.setAllCaps(false);
        btn.setTextColor(textColor);
        btn.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14);
        GradientDrawable bg = new GradientDrawable();
        bg.setCornerRadius(dp(24));
        bg.setColor(bgColor);
        bg.setStroke(dp(1), Color.argb(65, 255, 255, 255));
        btn.setBackground(bg);
        btn.setPadding(dp(18), 0, dp(18), 0);
        btn.setMinHeight(dp(42));
        return btn;
    }

    private int dp(int value) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            value,
            getResources().getDisplayMetrics()
        ));
    }

    private final TextureView.SurfaceTextureListener surfaceTextureListener = new TextureView.SurfaceTextureListener() {
        @Override
        public void onSurfaceTextureAvailable(@NonNull SurfaceTexture surface, int width, int height) {
            if (ContextCompat.checkSelfPermission(NativeCameraActivity.this, Manifest.permission.CAMERA)
                == PackageManager.PERMISSION_GRANTED) {
                openCamera(width, height);
            }
        }

        @Override
        public void onSurfaceTextureSizeChanged(@NonNull SurfaceTexture surface, int width, int height) {
            configureTransform(width, height);
        }

        @Override
        public boolean onSurfaceTextureDestroyed(@NonNull SurfaceTexture surface) {
            return true;
        }

        @Override
        public void onSurfaceTextureUpdated(@NonNull SurfaceTexture surface) {}
    };

    private void startBackgroundThread() {
        if (backgroundThread != null) return;
        backgroundThread = new HandlerThread("NativeCameraBg");
        backgroundThread.start();
        backgroundHandler = new Handler(backgroundThread.getLooper());
    }

    private void stopBackgroundThread() {
        if (backgroundThread != null) {
            backgroundThread.quitSafely();
            try {
                backgroundThread.join();
            } catch (InterruptedException ignored) {
                Thread.currentThread().interrupt();
            }
            backgroundThread = null;
            backgroundHandler = null;
        }
    }

    private void openCamera(int viewWidth, int viewHeight) {
        if (cameraManager == null) return;
        if (ContextCompat.checkSelfPermission(this, Manifest.permission.CAMERA) != PackageManager.PERMISSION_GRANTED) {
            return;
        }
        try {
            int targetFacing = useFrontCamera
                ? CameraCharacteristics.LENS_FACING_FRONT
                : CameraCharacteristics.LENS_FACING_BACK;

            String chosenId = null;
            CameraCharacteristics chosenChars = null;
            for (String id : cameraManager.getCameraIdList()) {
                CameraCharacteristics chars = cameraManager.getCameraCharacteristics(id);
                Integer facing = chars.get(CameraCharacteristics.LENS_FACING);
                if (facing != null && facing == targetFacing) {
                    chosenId = id;
                    chosenChars = chars;
                    break;
                }
            }
            if (chosenId == null && cameraManager.getCameraIdList().length > 0) {
                chosenId = cameraManager.getCameraIdList()[0];
                chosenChars = cameraManager.getCameraCharacteristics(chosenId);
            }
            if (chosenId == null || chosenChars == null) return;

            activeCameraId = chosenId;
            Integer sensorOrd = chosenChars.get(CameraCharacteristics.SENSOR_ORIENTATION);
            sensorOrientation = sensorOrd != null ? sensorOrd : 90;

            hdrSupported = false;
            int[] sceneModes = chosenChars.get(CameraCharacteristics.CONTROL_AVAILABLE_SCENE_MODES);
            if (sceneModes != null) {
                for (int mode : sceneModes) {
                    if (mode == CameraMetadata.CONTROL_SCENE_MODE_HDR) {
                        hdrSupported = true;
                        break;
                    }
                }
            }

            StreamConfigurationMap map = chosenChars.get(CameraCharacteristics.SCALER_STREAM_CONFIGURATION_MAP);
            Size captureSize = new Size(1280, 960);
            if (map != null) {
                Size[] jpegSizes = map.getOutputSizes(ImageFormat.JPEG);
                if (jpegSizes != null && jpegSizes.length > 0) {
                    captureSize = pickOptimalSize(jpegSizes, 1600, 1200);
                }
                Size[] previewSizes = map.getOutputSizes(SurfaceTexture.class);
                if (previewSizes != null && previewSizes.length > 0) {
                    previewSize = pickOptimalSize(previewSizes, 1280, 960);
                }
            }

            if (imageReader != null) {
                imageReader.close();
            }
            imageReader = ImageReader.newInstance(captureSize.getWidth(), captureSize.getHeight(), ImageFormat.JPEG, 2);
            imageReader.setOnImageAvailableListener(onImageAvailableListener, backgroundHandler);

            configureTransform(viewWidth, viewHeight);
            cameraManager.openCamera(activeCameraId, cameraStateCallback, backgroundHandler);
        } catch (CameraAccessException | SecurityException e) {
            runOnUiThread(() -> {
                statusLabel.setText("Error al abrir cámara");
                statusLabel.setVisibility(View.VISIBLE);
            });
        }
    }

    private Size pickOptimalSize(Size[] choices, int maxWidth, int maxHeight) {
        Size best = choices[0];
        int bestArea = 0;
        for (Size s : choices) {
            if (s.getWidth() <= maxWidth && s.getHeight() <= maxHeight) {
                int area = s.getWidth() * s.getHeight();
                if (area > bestArea) {
                    bestArea = area;
                    best = s;
                }
            }
        }
        if (bestArea > 0) return best;
        return Collections.min(Arrays.asList(choices), Comparator.comparingInt(s -> s.getWidth() * s.getHeight()));
    }

    private void configureTransform(int viewWidth, int viewHeight) {
        if (textureView == null || viewWidth <= 0 || viewHeight <= 0) return;
        Matrix matrix = new Matrix();
        float viewW = viewWidth;
        float viewH = viewHeight;
        float previewW = previewSize.getHeight();
        float previewH = previewSize.getWidth();
        float scale = Math.max(viewW / previewW, viewH / previewH);
        float scaledW = previewW * scale;
        float scaledH = previewH * scale;
        matrix.setScale(scaledW / viewW, scaledH / viewH, viewW / 2f, viewH / 2f);
        runOnUiThread(() -> textureView.setTransform(matrix));
    }

    private final CameraDevice.StateCallback cameraStateCallback = new CameraDevice.StateCallback() {
        @Override
        public void onOpened(@NonNull CameraDevice camera) {
            cameraDevice = camera;
            createCaptureSession();
        }

        @Override
        public void onDisconnected(@NonNull CameraDevice camera) {
            camera.close();
            cameraDevice = null;
        }

        @Override
        public void onError(@NonNull CameraDevice camera, int error) {
            camera.close();
            cameraDevice = null;
        }
    };

    private void createCaptureSession() {
        if (cameraDevice == null || imageReader == null || !textureView.isAvailable()) return;
        try {
            SurfaceTexture texture = textureView.getSurfaceTexture();
            if (texture == null) return;
            texture.setDefaultBufferSize(previewSize.getWidth(), previewSize.getHeight());
            if (previewSurface != null) {
                previewSurface.release();
            }
            previewSurface = new Surface(texture);
            Surface captureSurface = imageReader.getSurface();

            cameraDevice.createCaptureSession(
                Arrays.asList(previewSurface, captureSurface),
                new CameraCaptureSession.StateCallback() {
                    @Override
                    public void onConfigured(@NonNull CameraCaptureSession session) {
                        if (cameraDevice == null) return;
                        captureSession = session;
                        updatePreviewRequest();
                    }

                    @Override
                    public void onConfigureFailed(@NonNull CameraCaptureSession session) {}
                },
                backgroundHandler
            );
        } catch (CameraAccessException ignored) {}
    }

    private void applyCameraTuning(CaptureRequest.Builder builder, boolean stillCapture) {
        builder.set(CaptureRequest.CONTROL_AF_MODE, CaptureRequest.CONTROL_AF_MODE_CONTINUOUS_PICTURE);
        if (hdrSupported) {
            builder.set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_USE_SCENE_MODE);
            builder.set(CaptureRequest.CONTROL_SCENE_MODE, CameraMetadata.CONTROL_SCENE_MODE_HDR);
        } else {
            builder.set(CaptureRequest.CONTROL_MODE, CameraMetadata.CONTROL_MODE_AUTO);
        }
        builder.set(CaptureRequest.CONTROL_AWB_MODE, CaptureRequest.CONTROL_AWB_MODE_AUTO);
        if (flashOn && !useFrontCamera) {
            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
            builder.set(CaptureRequest.FLASH_MODE, stillCapture ? CaptureRequest.FLASH_MODE_SINGLE : CaptureRequest.FLASH_MODE_TORCH);
        } else {
            builder.set(CaptureRequest.CONTROL_AE_MODE, CaptureRequest.CONTROL_AE_MODE_ON);
            builder.set(CaptureRequest.FLASH_MODE, CaptureRequest.FLASH_MODE_OFF);
        }
    }

    private void updatePreviewRequest() {
        if (cameraDevice == null || captureSession == null || previewSurface == null || !previewSurface.isValid()) return;
        try {
            CaptureRequest.Builder builder = cameraDevice.createCaptureRequest(CameraDevice.TEMPLATE_PREVIEW);
            builder.addTarget(previewSurface);
            applyCameraTuning(builder, false);
            captureSession.setRepeatingRequest(builder.build(), null, backgroundHandler);
        } catch (CameraAccessException ignored) {}
    }

    private void takeInstantPicture() {
        if (cameraDevice == null || captureSession == null || imageReader == null || captureInFlight) return;
        captureInFlight = true;
        shutterButton.setEnabled(false);

        try {
            CaptureRequest.Builder captureBuilder = cameraDevice.createCaptureRequest(CameraDevice.TEMPLATE_STILL_CAPTURE);
            captureBuilder.addTarget(imageReader.getSurface());
            applyCameraTuning(captureBuilder, true);

            int rotation = getWindowManager().getDefaultDisplay().getRotation();
            int jpegOrientation = (ORIENTATIONS.get(rotation) + sensorOrientation + 270) % 360;
            captureBuilder.set(CaptureRequest.JPEG_ORIENTATION, jpegOrientation);

            captureSession.stopRepeating();
            captureSession.capture(captureBuilder.build(), new CameraCaptureSession.CaptureCallback() {}, backgroundHandler);
        } catch (CameraAccessException e) {
            captureInFlight = false;
            shutterButton.setEnabled(true);
        }
    }

    private final ImageReader.OnImageAvailableListener onImageAvailableListener = reader -> {
        try (Image image = reader.acquireLatestImage()) {
            if (image == null) return;
            ByteBuffer buffer = image.getPlanes()[0].getBuffer();
            byte[] rawBytes = new byte[buffer.remaining()];
            buffer.get(rawBytes);

            int exifDegrees = 0;
            try (ByteArrayInputStream exifIs = new ByteArrayInputStream(rawBytes)) {
                ExifInterface exif = new ExifInterface(exifIs);
                int orientation = exif.getAttributeInt(
                    ExifInterface.TAG_ORIENTATION,
                    ExifInterface.ORIENTATION_NORMAL
                );
                if (orientation == ExifInterface.ORIENTATION_ROTATE_90) exifDegrees = 90;
                else if (orientation == ExifInterface.ORIENTATION_ROTATE_180) exifDegrees = 180;
                else if (orientation == ExifInterface.ORIENTATION_ROTATE_270) exifDegrees = 270;
            } catch (Exception ignored) {}

            Bitmap decoded = BitmapFactory.decodeByteArray(rawBytes, 0, rawBytes.length);
            if (decoded == null) return;

            if (exifDegrees != 0) {
                Matrix rotMatrix = new Matrix();
                rotMatrix.postRotate(exifDegrees);
                Bitmap rotated = Bitmap.createBitmap(
                    decoded, 0, 0, decoded.getWidth(), decoded.getHeight(), rotMatrix, true
                );
                if (rotated != decoded) {
                    decoded.recycle();
                    decoded = rotated;
                }
            }

            int srcW = decoded.getWidth();
            int srcH = decoded.getHeight();
            float scale = Math.min(1f, (float) MAX_PHOTO_DIM / Math.max(srcW, srcH));
            int dstW = Math.max(1, Math.round(srcW * scale));
            int dstH = Math.max(1, Math.round(srcH * scale));

            Bitmap output = Bitmap.createBitmap(dstW, dstH, Bitmap.Config.ARGB_8888);
            Canvas canvas = new Canvas(output);
            Paint paint = new Paint(Paint.ANTI_ALIAS_FLAG | Paint.FILTER_BITMAP_FLAG);

            // Clean crisp HDR-style contrast & color boost in RAM
            ColorMatrix cm = new ColorMatrix();
            cm.setSaturation(1.15f);
            float contrast = 1.08f;
            float translate = (-0.5f * contrast + 0.5f) * 255f;
            ColorMatrix contrastMatrix = new ColorMatrix(new float[]{
                contrast, 0, 0, 0, translate,
                0, contrast, 0, 0, translate,
                0, 0, contrast, 0, translate,
                0, 0, 0, 1, 0
            });
            cm.postConcat(contrastMatrix);
            paint.setColorFilter(new ColorMatrixColorFilter(cm));

            Matrix drawMatrix = new Matrix();
            if (useFrontCamera) {
                drawMatrix.postScale(-1f, 1f, srcW / 2f, srcH / 2f);
            }
            drawMatrix.postScale((float) dstW / srcW, (float) dstH / srcH);
            canvas.drawBitmap(decoded, drawMatrix, paint);
            decoded.recycle();

            ByteArrayOutputStream bos = new ByteArrayOutputStream();
            output.compress(Bitmap.CompressFormat.JPEG, JPEG_QUALITY, bos);
            byte[] finalJpeg = bos.toByteArray();
            capturedJpegBytes = finalJpeg;

            runOnUiThread(() -> {
                previewImageView.setImageBitmap(output);
                previewImageView.setVisibility(View.VISIBLE);
                textureView.setVisibility(View.INVISIBLE);
                captureControlsBar.setVisibility(View.GONE);
                confirmControlsBar.setVisibility(View.VISIBLE);
                flashButton.setVisibility(View.INVISIBLE);
                flipButton.setVisibility(View.INVISIBLE);
                captureInFlight = false;
                shutterButton.setEnabled(true);
            });
        } catch (Exception ignored) {
            runOnUiThread(() -> {
                captureInFlight = false;
                shutterButton.setEnabled(true);
                resetToLivePreview();
            });
        }
    };

    private void resetToLivePreview() {
        capturedJpegBytes = null;
        previewImageView.setImageDrawable(null);
        previewImageView.setVisibility(View.GONE);
        textureView.setVisibility(View.VISIBLE);
        confirmControlsBar.setVisibility(View.GONE);
        captureControlsBar.setVisibility(View.VISIBLE);
        flashButton.setVisibility(View.VISIBLE);
        flipButton.setVisibility(View.VISIBLE);
        if (cameraDevice == null && textureView.isAvailable()) {
            openCamera(textureView.getWidth(), textureView.getHeight());
        } else {
            updatePreviewRequest();
        }
    }

    private void closeCamera() {
        if (captureSession != null) {
            try {
                captureSession.close();
            } catch (Exception ignored) {}
            captureSession = null;
        }
        if (cameraDevice != null) {
            cameraDevice.close();
            cameraDevice = null;
        }
        if (previewSurface != null) {
            previewSurface.release();
            previewSurface = null;
        }
        if (imageReader != null) {
            imageReader.close();
            imageReader = null;
        }
    }
}

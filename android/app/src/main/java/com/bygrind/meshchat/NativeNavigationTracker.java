package com.bygrind.meshchat;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Build;
import android.os.Bundle;
import android.os.Looper;
import android.view.Display;
import android.view.Surface;
import android.view.WindowManager;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

public final class NativeNavigationTracker implements SensorEventListener, LocationListener {
    private static final float COMPASS_ALPHA = 0.28f;
    private static final long SENSOR_PRIORITY_STALE_MS = 1200L;
    private static final long COMPASS_GPS_FALLBACK_STALE_MS = 3000L;

    private final Context appContext;
    private LocationManager locationManager;
    private SensorManager sensorManager;

    private boolean tracking = false;
    private boolean hasBarometer = false;
    private boolean hasLocationUpdates = false;
    private boolean sensorsRegistered = false;

    private final float[] rotationMatrix = new float[9];
    private final float[] remappedMatrix = new float[9];
    private final float[] orientationAngles = new float[3];
    private final float[] accelValues = new float[3];
    private final float[] magnetValues = new float[3];
    private boolean hasAccel = false;
    private boolean hasMagnet = false;

    private long lastRotVecMs = 0L;
    private long lastGeomagneticRotVecMs = 0L;
    private long lastCompassSensorMs = 0L;

    private double lastLat = 0.0;
    private double lastLng = 0.0;
    private double lastAccM = 999.0;
    private double lastAltM = 0.0;
    private double lastSpeedMps = 0.0;
    private boolean hasLocationFix = false;

    private Double baseBaroAltM = null;
    private Double baroOffsetToGpsM = null;
    private double smoothedHeadingDeg = 0.0;
    private boolean hasHeading = false;
    private long lastCompassEmitMs = 0L;

    public NativeNavigationTracker(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public synchronized void refreshIfTracking() {
        if (!tracking) return;
        registerSensorsIfNeeded();
        registerLocationIfPermitted();
        emitSnapshot();
    }

    @SuppressLint("MissingPermission")
    public synchronized void start() {
        if (!tracking) {
            tracking = true;
            locationManager = (LocationManager) appContext.getSystemService(Context.LOCATION_SERVICE);
            sensorManager = (SensorManager) appContext.getSystemService(Context.SENSOR_SERVICE);
        }

        registerSensorsIfNeeded();
        registerLocationIfPermitted();
        emitSnapshot();
    }

    private void registerSensorsIfNeeded() {
        if (sensorsRegistered || sensorManager == null) return;
        sensorsRegistered = true;

        Sensor rotSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
        if (rotSensor != null) {
            sensorManager.registerListener(this, rotSensor, SensorManager.SENSOR_DELAY_GAME);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT) {
            Sensor geoRotSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR);
            if (geoRotSensor != null) {
                sensorManager.registerListener(this, geoRotSensor, SensorManager.SENSOR_DELAY_GAME);
            }
        }

        // Always also register accel + magnetometer fallback in case virtual rotation vector stalls
        Sensor accel = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
        Sensor magnet = sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD);
        if (accel != null && magnet != null) {
            sensorManager.registerListener(this, accel, SensorManager.SENSOR_DELAY_UI);
            sensorManager.registerListener(this, magnet, SensorManager.SENSOR_DELAY_UI);
        }

        Sensor pressureSensor = sensorManager.getDefaultSensor(Sensor.TYPE_PRESSURE);
        if (pressureSensor != null) {
            hasBarometer = true;
            sensorManager.registerListener(this, pressureSensor, SensorManager.SENSOR_DELAY_NORMAL);
        } else {
            hasBarometer = false;
        }
    }

    @SuppressLint("MissingPermission")
    private void registerLocationIfPermitted() {
        if (locationManager == null || !hasLocationPermission() || hasLocationUpdates) return;

        try {
            Location lastGps = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            Location lastNet = locationManager.getLastKnownLocation(LocationManager.NETWORK_PROVIDER);
            Location bestLast = pickBetterLocation(lastGps, lastNet);
            if (bestLast != null) {
                applyLocation(bestLast);
            }
        } catch (Exception ignored) {
            // Ignore last known query issue
        }

        boolean registeredAny = false;
        try {
            if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    1000L,
                    1.0f,
                    this,
                    Looper.getMainLooper()
                );
                registeredAny = true;
            }
        } catch (Exception ignored) {}

        try {
            if (locationManager.isProviderEnabled(LocationManager.NETWORK_PROVIDER)) {
                locationManager.requestLocationUpdates(
                    LocationManager.NETWORK_PROVIDER,
                    2500L,
                    5.0f,
                    this,
                    Looper.getMainLooper()
                );
                registeredAny = true;
            }
        } catch (Exception ignored) {}

        hasLocationUpdates = registeredAny;
    }

    public synchronized void stop() {
        if (!tracking) return;
        tracking = false;
        sensorsRegistered = false;
        hasLocationUpdates = false;
        if (sensorManager != null) {
            sensorManager.unregisterListener(this);
        }
        if (locationManager != null) {
            try {
                locationManager.removeUpdates(this);
            } catch (Exception ignored) {}
        }
    }

    private boolean hasLocationPermission() {
        return ContextCompat.checkSelfPermission(appContext, Manifest.permission.ACCESS_FINE_LOCATION)
            == PackageManager.PERMISSION_GRANTED
            || ContextCompat.checkSelfPermission(appContext, Manifest.permission.ACCESS_COARSE_LOCATION)
            == PackageManager.PERMISSION_GRANTED;
    }

    private Location pickBetterLocation(Location a, Location b) {
        if (a == null) return b;
        if (b == null) return a;
        if (a.hasAccuracy() && b.hasAccuracy()) {
            return a.getAccuracy() <= b.getAccuracy() ? a : b;
        }
        return a.getTime() >= b.getTime() ? a : b;
    }

    @Override
    public void onLocationChanged(@NonNull Location location) {
        applyLocation(location);
        emitSnapshot();
    }

    @Override
    public void onStatusChanged(String provider, int status, Bundle extras) {}

    @Override
    public void onProviderEnabled(@NonNull String provider) {}

    @Override
    public void onProviderDisabled(@NonNull String provider) {}

    private void applyLocation(Location location) {
        if (hasLocationFix && location.hasAccuracy() && location.getAccuracy() > 60f && lastAccM <= 32.0) {
            // Avoid overwriting a sharp <=32m GPS fix with a noisy coarse cell/network update
            return;
        }
        lastLat = location.getLatitude();
        lastLng = location.getLongitude();
        lastAccM = location.hasAccuracy() ? location.getAccuracy() : 32.0;
        lastSpeedMps = location.hasSpeed() ? location.getSpeed() : 0.0;
        if (location.hasAltitude()) {
            double gpsAlt = location.getAltitude();
            if (baseBaroAltM != null) {
                double newOffset = gpsAlt - baseBaroAltM;
                baroOffsetToGpsM = baroOffsetToGpsM == null
                    ? newOffset
                    : (baroOffsetToGpsM * 0.7 + newOffset * 0.3);
                lastAltM = baseBaroAltM + baroOffsetToGpsM;
            } else {
                lastAltM = gpsAlt;
            }
        }
        hasLocationFix = true;

        long now = System.currentTimeMillis();
        if (location.hasBearing() && lastSpeedMps >= 0.7 && (now - lastCompassSensorMs) > COMPASS_GPS_FALLBACK_STALE_MS) {
            updateCompassHeading(location.getBearing(), false);
        }
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event == null || event.sensor == null) return;
        int type = event.sensor.getType();
        long now = System.currentTimeMillis();

        if (type == Sensor.TYPE_ROTATION_VECTOR) {
            lastRotVecMs = now;
            lastCompassSensorMs = now;
            SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values);
            double deg = extractAzimuthDeg(rotationMatrix);
            updateCompassHeading(deg, true);
        } else if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.KITKAT && type == Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR) {
            lastGeomagneticRotVecMs = now;
            if ((now - lastRotVecMs) > SENSOR_PRIORITY_STALE_MS) {
                lastCompassSensorMs = now;
                SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values);
                double deg = extractAzimuthDeg(rotationMatrix);
                updateCompassHeading(deg, true);
            }
        } else if (type == Sensor.TYPE_ACCELEROMETER) {
            System.arraycopy(event.values, 0, accelValues, 0, Math.min(3, event.values.length));
            hasAccel = true;
            if ((now - lastRotVecMs) > SENSOR_PRIORITY_STALE_MS
                && (now - lastGeomagneticRotVecMs) > SENSOR_PRIORITY_STALE_MS) {
                computeFallbackOrientation();
            }
        } else if (type == Sensor.TYPE_MAGNETIC_FIELD) {
            System.arraycopy(event.values, 0, magnetValues, 0, Math.min(3, event.values.length));
            hasMagnet = true;
            if ((now - lastRotVecMs) > SENSOR_PRIORITY_STALE_MS
                && (now - lastGeomagneticRotVecMs) > SENSOR_PRIORITY_STALE_MS) {
                computeFallbackOrientation();
            }
        } else if (type == Sensor.TYPE_PRESSURE && event.values.length > 0) {
            float hpa = event.values[0];
            if (hpa > 200f && hpa < 1200f) {
                double rawBaro = SensorManager.getAltitude(SensorManager.PRESSURE_STANDARD_ATMOSPHERE, hpa);
                baseBaroAltM = rawBaro;
                if (baroOffsetToGpsM != null) {
                    lastAltM = rawBaro + baroOffsetToGpsM;
                } else if (!hasLocationFix) {
                    lastAltM = rawBaro;
                }
            }
        }
    }

    @Override
    public void onAccuracyChanged(Sensor sensor, int accuracy) {}

    private void computeFallbackOrientation() {
        if (!hasAccel || !hasMagnet) return;
        if (SensorManager.getRotationMatrix(rotationMatrix, null, accelValues, magnetValues)) {
            lastCompassSensorMs = System.currentTimeMillis();
            double deg = extractAzimuthDeg(rotationMatrix);
            updateCompassHeading(deg, true);
        }
    }

    private double extractAzimuthDeg(float[] rawMatrix) {
        // When user holds phone upright/tilted (> ~45 deg pitch), remap Z to screen forward axis
        float[] target = rawMatrix;
        if (Math.abs(rawMatrix[7]) > 0.70f) {
            if (SensorManager.remapCoordinateSystem(rawMatrix, SensorManager.AXIS_X, SensorManager.AXIS_Z, remappedMatrix)) {
                target = remappedMatrix;
            }
        }
        SensorManager.getOrientation(target, orientationAngles);
        double deg = Math.toDegrees(orientationAngles[0]);

        // Adjust for display rotation if rotated sideways
        int rot = getDisplayRotation();
        if (rot == Surface.ROTATION_90) {
            deg += 90.0;
        } else if (rot == Surface.ROTATION_180) {
            deg += 180.0;
        } else if (rot == Surface.ROTATION_270) {
            deg += 270.0;
        }
        return ((deg % 360.0) + 360.0) % 360.0;
    }

    @SuppressWarnings("deprecation")
    private int getDisplayRotation() {
        try {
            WindowManager wm = (WindowManager) appContext.getSystemService(Context.WINDOW_SERVICE);
            if (wm != null) {
                Display d = wm.getDefaultDisplay();
                if (d != null) return d.getRotation();
            }
        } catch (Exception ignored) {
            // Fallback to natural portrait
        }
        return Surface.ROTATION_0;
    }

    private void updateCompassHeading(double rawDeg, boolean throttledEmit) {
        if (!hasHeading) {
            smoothedHeadingDeg = rawDeg;
            hasHeading = true;
        } else {
            double delta = ((rawDeg - smoothedHeadingDeg + 540.0) % 360.0) - 180.0;
            smoothedHeadingDeg = (smoothedHeadingDeg + COMPASS_ALPHA * delta + 360.0) % 360.0;
        }
        if (!throttledEmit) return;
        long now = System.currentTimeMillis();
        if (now - lastCompassEmitMs >= 55L) {
            lastCompassEmitMs = now;
            emitSnapshot();
        }
    }

    private void emitSnapshot() {
        MeshBridgePlugin.emitNavTelemetry(
            hasLocationFix,
            lastLat,
            lastLng,
            lastAccM,
            lastAltM,
            hasBarometer,
            hasHeading,
            smoothedHeadingDeg,
            lastSpeedMps
        );
    }
}

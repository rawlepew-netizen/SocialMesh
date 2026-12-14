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
import android.os.Bundle;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

public final class NativeNavigationTracker implements SensorEventListener, LocationListener {
    private static final float COMPASS_ALPHA = 0.22f;

    private final Context appContext;
    private LocationManager locationManager;
    private SensorManager sensorManager;

    private boolean tracking = false;
    private boolean hasBarometer = false;

    private final float[] rotationMatrix = new float[9];
    private final float[] orientationAngles = new float[3];
    private final float[] accelValues = new float[3];
    private final float[] magnetValues = new float[3];
    private boolean hasAccel = false;
    private boolean hasMagnet = false;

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

    @SuppressLint("MissingPermission")
    public synchronized void start() {
        if (tracking) {
            emitSnapshot();
            return;
        }
        tracking = true;
        locationManager = (LocationManager) appContext.getSystemService(Context.LOCATION_SERVICE);
        sensorManager = (SensorManager) appContext.getSystemService(Context.SENSOR_SERVICE);

        if (sensorManager != null) {
            Sensor rotSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
            if (rotSensor != null) {
                sensorManager.registerListener(this, rotSensor, SensorManager.SENSOR_DELAY_UI);
            } else {
                Sensor accel = sensorManager.getDefaultSensor(Sensor.TYPE_ACCELEROMETER);
                Sensor magnet = sensorManager.getDefaultSensor(Sensor.TYPE_MAGNETIC_FIELD);
                if (accel != null && magnet != null) {
                    sensorManager.registerListener(this, accel, SensorManager.SENSOR_DELAY_UI);
                    sensorManager.registerListener(this, magnet, SensorManager.SENSOR_DELAY_UI);
                }
            }

            Sensor pressureSensor = sensorManager.getDefaultSensor(Sensor.TYPE_PRESSURE);
            if (pressureSensor != null) {
                hasBarometer = true;
                sensorManager.registerListener(this, pressureSensor, SensorManager.SENSOR_DELAY_NORMAL);
            } else {
                hasBarometer = false;
            }
        }

        if (locationManager != null && hasLocationPermission()) {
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

            try {
                if (locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER)) {
                    locationManager.requestLocationUpdates(
                        LocationManager.GPS_PROVIDER,
                        1000L,
                        1.0f,
                        this,
                        Looper.getMainLooper()
                    );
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
                }
            } catch (Exception ignored) {}
        }

        emitSnapshot();
    }

    public synchronized void stop() {
        if (!tracking) return;
        tracking = false;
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
            // Avoid overwriting a sharp Garmin <=32m GPS fix with a noisy coarse cell/network update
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
    }

    @Override
    public void onSensorChanged(SensorEvent event) {
        if (event == null || event.sensor == null) return;
        int type = event.sensor.getType();
        if (type == Sensor.TYPE_ROTATION_VECTOR) {
            SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values);
            SensorManager.getOrientation(rotationMatrix, orientationAngles);
            double deg = Math.toDegrees(orientationAngles[0]);
            if (deg < 0) deg += 360.0;
            updateCompassHeading(deg);
        } else if (type == Sensor.TYPE_ACCELEROMETER) {
            System.arraycopy(event.values, 0, accelValues, 0, Math.min(3, event.values.length));
            hasAccel = true;
            computeFallbackOrientation();
        } else if (type == Sensor.TYPE_MAGNETIC_FIELD) {
            System.arraycopy(event.values, 0, magnetValues, 0, Math.min(3, event.values.length));
            hasMagnet = true;
            computeFallbackOrientation();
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
            SensorManager.getOrientation(rotationMatrix, orientationAngles);
            double deg = Math.toDegrees(orientationAngles[0]);
            if (deg < 0) deg += 360.0;
            updateCompassHeading(deg);
        }
    }

    private void updateCompassHeading(double rawDeg) {
        if (!hasHeading) {
            smoothedHeadingDeg = rawDeg;
            hasHeading = true;
        } else {
            double delta = ((rawDeg - smoothedHeadingDeg + 540.0) % 360.0) - 180.0;
            smoothedHeadingDeg = (smoothedHeadingDeg + COMPASS_ALPHA * delta + 360.0) % 360.0;
        }
        long now = System.currentTimeMillis();
        if (now - lastCompassEmitMs >= 80L) {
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

package com.bygrind.meshchat;

import android.Manifest;
import android.annotation.SuppressLint;
import android.content.Context;
import android.content.pm.PackageManager;
import android.hardware.Sensor;
import android.hardware.SensorEvent;
import android.hardware.SensorEventListener;
import android.hardware.SensorManager;
import android.location.GnssStatus;
import android.location.Location;
import android.location.LocationListener;
import android.location.LocationManager;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;

import androidx.annotation.NonNull;
import androidx.core.content.ContextCompat;

import com.getcapacitor.JSObject;

public final class NativeGnssTracker {
    private final Context appContext;
    private final Handler mainHandler = new Handler(Looper.getMainLooper());

    private LocationManager locationManager;
    private SensorManager sensorManager;
    private Sensor rotationSensor;
    private volatile boolean active = false;
    private long lastSatEmitMs = 0L;
    private long lastCompassEmitMs = 0L;

    private final float[] rotationMatrix = new float[9];
    private final float[] orientationAngles = new float[3];

    public NativeGnssTracker(Context context) {
        this.appContext = context.getApplicationContext();
    }

    public synchronized void start() {
        if (active) return;

        boolean hasFine = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.ACCESS_FINE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED;
        boolean hasCoarse = ContextCompat.checkSelfPermission(
            appContext,
            Manifest.permission.ACCESS_COARSE_LOCATION
        ) == PackageManager.PERMISSION_GRANTED;

        if (!hasFine && !hasCoarse) {
            JSObject status = new JSObject();
            status.put("permissionMissing", true);
            status.put("providerEnabled", false);
            MeshBridgePlugin.emitGnssEvent("gnssSatellites", status);
            return;
        }

        locationManager = (LocationManager) appContext.getSystemService(Context.LOCATION_SERVICE);
        sensorManager = (SensorManager) appContext.getSystemService(Context.SENSOR_SERVICE);
        active = true;

        mainHandler.post(() -> {
            if (!active) return;
            startGnssInternal();
            startCompassInternal();
        });
    }

    public synchronized void stop() {
        active = false;
        mainHandler.post(() -> {
            if (locationManager != null) {
                try {
                    locationManager.removeUpdates(locationListener);
                    locationManager.unregisterGnssStatusCallback(gnssStatusCallback);
                } catch (Exception ignored) {
                    // Ignore cleanup errors
                }
            }
            if (sensorManager != null) {
                try {
                    sensorManager.unregisterListener(compassListener);
                } catch (Exception ignored) {
                    // Ignore
                }
            }
        });
    }

    @SuppressLint("MissingPermission")
    private void startGnssInternal() {
        if (locationManager == null) return;
        try {
            boolean gpsEnabled = locationManager.isProviderEnabled(LocationManager.GPS_PROVIDER);
            JSObject initial = new JSObject();
            initial.put("providerEnabled", gpsEnabled);
            initial.put("permissionMissing", false);
            MeshBridgePlugin.emitGnssEvent("gnssSatellites", initial);

            Location lastKnown = locationManager.getLastKnownLocation(LocationManager.GPS_PROVIDER);
            if (lastKnown == null) {
                lastKnown = locationManager.getLastKnownLocation(LocationManager.PASSIVE_PROVIDER);
            }
            if (lastKnown != null) {
                emitFix(lastKnown);
            }

            if (gpsEnabled) {
                locationManager.requestLocationUpdates(
                    LocationManager.GPS_PROVIDER,
                    1000L,
                    0f,
                    locationListener,
                    Looper.getMainLooper()
                );
            }
            locationManager.registerGnssStatusCallback(gnssStatusCallback, mainHandler);
        } catch (Exception ignored) {
            // Ignore provider errors
        }
    }

    private void startCompassInternal() {
        if (sensorManager == null) return;
        rotationSensor = sensorManager.getDefaultSensor(Sensor.TYPE_ROTATION_VECTOR);
        if (rotationSensor == null) {
            rotationSensor = sensorManager.getDefaultSensor(Sensor.TYPE_GEOMAGNETIC_ROTATION_VECTOR);
        }
        if (rotationSensor != null) {
            sensorManager.registerListener(
                compassListener,
                rotationSensor,
                SensorManager.SENSOR_DELAY_UI
            );
        }
    }

    private void emitFix(@NonNull Location loc) {
        JSObject obj = new JSObject();
        obj.put("lat", loc.getLatitude());
        obj.put("lon", loc.getLongitude());
        if (loc.hasAltitude()) {
            obj.put("alt", loc.getAltitude());
        }
        if (loc.hasAccuracy()) {
            obj.put("accuracy", loc.getAccuracy());
        }
        obj.put("speed", loc.hasSpeed() ? loc.getSpeed() : 0.0);
        if (loc.hasBearing()) {
            obj.put("bearing", loc.getBearing());
        }
        obj.put("time", loc.getTime());
        MeshBridgePlugin.emitGnssEvent("gnssFix", obj);
    }

    private final LocationListener locationListener = new LocationListener() {
        @Override
        public void onLocationChanged(@NonNull Location location) {
            emitFix(location);
        }

        @Override
        public void onStatusChanged(String provider, int status, Bundle extras) {
            // Legacy callback kept for compatibility
        }

        @Override
        public void onProviderEnabled(@NonNull String provider) {
            JSObject obj = new JSObject();
            obj.put("providerEnabled", true);
            obj.put("permissionMissing", false);
            MeshBridgePlugin.emitGnssEvent("gnssSatellites", obj);
        }

        @Override
        public void onProviderDisabled(@NonNull String provider) {
            JSObject obj = new JSObject();
            obj.put("providerEnabled", false);
            obj.put("permissionMissing", false);
            MeshBridgePlugin.emitGnssEvent("gnssSatellites", obj);
        }
    };

    private final GnssStatus.Callback gnssStatusCallback = new GnssStatus.Callback() {
        @Override
        public void onSatelliteStatusChanged(@NonNull GnssStatus status) {
            long now = System.currentTimeMillis();
            if (now - lastSatEmitMs < 800L) return;
            lastSatEmitMs = now;

            int total = status.getSatelliteCount();
            int used = 0;
            int gps = 0;
            int glonass = 0;
            int galileo = 0;
            int beidou = 0;
            int gpsVis = 0;
            int glonassVis = 0;
            int galileoVis = 0;
            int beidouVis = 0;

            for (int i = 0; i < total; i++) {
                int type = status.getConstellationType(i);
                boolean inFix = status.usedInFix(i);
                if (inFix) used++;

                if (type == GnssStatus.CONSTELLATION_GPS) {
                    gpsVis++;
                    if (inFix) gps++;
                } else if (type == GnssStatus.CONSTELLATION_GLONASS) {
                    glonassVis++;
                    if (inFix) glonass++;
                } else if (type == GnssStatus.CONSTELLATION_GALILEO) {
                    galileoVis++;
                    if (inFix) galileo++;
                } else if (type == GnssStatus.CONSTELLATION_BEIDOU) {
                    beidouVis++;
                    if (inFix) beidou++;
                }
            }

            JSObject obj = new JSObject();
            obj.put("providerEnabled", true);
            obj.put("permissionMissing", false);
            obj.put("total", total);
            obj.put("used", used);
            obj.put("gps", gps);
            obj.put("glonass", glonass);
            obj.put("galileo", galileo);
            obj.put("beidou", beidou);
            obj.put("gpsVis", gpsVis);
            obj.put("glonassVis", glonassVis);
            obj.put("galileoVis", galileoVis);
            obj.put("beidouVis", beidouVis);
            MeshBridgePlugin.emitGnssEvent("gnssSatellites", obj);
        }
    };

    private final SensorEventListener compassListener = new SensorEventListener() {
        @Override
        public void onSensorChanged(SensorEvent event) {
            long now = System.currentTimeMillis();
            if (now - lastCompassEmitMs < 150L) return;
            lastCompassEmitMs = now;

            SensorManager.getRotationMatrixFromVector(rotationMatrix, event.values);
            SensorManager.getOrientation(rotationMatrix, orientationAngles);
            double deg = Math.toDegrees(orientationAngles[0]);
            double normalized = (deg + 360.0) % 360.0;

            JSObject obj = new JSObject();
            obj.put("headingDeg", normalized);
            MeshBridgePlugin.emitGnssEvent("compassHeading", obj);
        }

        @Override
        public void onAccuracyChanged(Sensor sensor, int accuracy) {
            // No-op
        }
    };
}

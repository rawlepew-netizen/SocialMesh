package com.bygrind.meshchat;

import android.app.Notification;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.BroadcastReceiver;
import android.content.Context;
import android.content.Intent;
import android.os.Build;
import android.os.PowerManager;

import androidx.core.app.NotificationCompat;
import androidx.core.content.ContextCompat;

public class MeshBootReceiver extends BroadcastReceiver {
    private static final String BOOT_CHANNEL_ID = "mesh_chat_boot_channel";
    private static final int BOOT_RECOVERY_NOTIFICATION_ID = 204;

    @Override
    public void onReceive(Context context, Intent intent) {
        if (context == null || intent == null) return;
        String action = intent.getAction();
        if (!Intent.ACTION_BOOT_COMPLETED.equals(action)
            && !Intent.ACTION_MY_PACKAGE_REPLACED.equals(action)) {
            return;
        }

        if (!MeshForegroundService.hasRequiredPermissions(context)) {
            return;
        }

        boolean batteryExempt = true;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            PowerManager pm = (PowerManager) context.getSystemService(Context.POWER_SERVICE);
            batteryExempt = pm != null && pm.isIgnoringBatteryOptimizations(context.getPackageName());
        }

        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.S || batteryExempt) {
            try {
                Intent serviceIntent = new Intent(context, MeshForegroundService.class);
                ContextCompat.startForegroundService(context, serviceIntent);
                return;
            } catch (Exception ignored) {
                // Fall back to sticky 1-tap notification when OS blocks background FGS start
            }
        }

        postBootRecoveryNotification(context);
    }

    private void postBootRecoveryNotification(Context context) {
        try {
            NotificationManager nm = context.getSystemService(NotificationManager.class);
            if (nm == null) return;

            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
                NotificationChannel ch = new NotificationChannel(
                    BOOT_CHANNEL_ID,
                    "Inicio automático social mesh",
                    NotificationManager.IMPORTANCE_DEFAULT
                );
                ch.setSound(null, null);
                ch.enableVibration(false);
                nm.createNotificationChannel(ch);
            }

            Intent openIntent = new Intent(context, MainActivity.class);
            openIntent.setFlags(Intent.FLAG_ACTIVITY_NEW_TASK | Intent.FLAG_ACTIVITY_CLEAR_TOP);
            int flags = PendingIntent.FLAG_UPDATE_CURRENT;
            if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
                flags |= PendingIntent.FLAG_IMMUTABLE;
            }
            PendingIntent pendingIntent = PendingIntent.getActivity(context, BOOT_RECOVERY_NOTIFICATION_ID, openIntent, flags);

            Notification notif = new NotificationCompat.Builder(context, BOOT_CHANNEL_ID)
                .setContentTitle("social mesh · Nodo en espera")
                .setContentText("Teléfono reiniciado. Toca para activar malla P2P y alertas Amber.")
                .setSmallIcon(android.R.drawable.stat_sys_data_bluetooth)
                .setAutoCancel(true)
                .setContentIntent(pendingIntent)
                .build();
            nm.notify(BOOT_RECOVERY_NOTIFICATION_ID, notif);
        } catch (Exception ignored) {
            // Ignore notification errors on locked boot
        }
    }
}

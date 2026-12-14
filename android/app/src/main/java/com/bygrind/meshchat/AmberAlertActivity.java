package com.bygrind.meshchat;

import android.app.KeyguardManager;
import android.content.Context;
import android.content.Intent;
import android.graphics.Canvas;
import android.graphics.Color;
import android.graphics.Paint;
import android.graphics.Path;
import android.graphics.Typeface;
import android.graphics.drawable.GradientDrawable;
import android.os.Build;
import android.os.Bundle;
import android.os.Handler;
import android.os.Looper;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.View;
import android.view.WindowManager;
import android.widget.FrameLayout;
import android.widget.LinearLayout;
import android.widget.TextView;

import androidx.appcompat.app.AppCompatActivity;

public class AmberAlertActivity extends AppCompatActivity {
    public static final String EXTRA_PACKET_ID = "extra_packet_id";
    public static final String EXTRA_CALLSIGN = "extra_callsign";
    public static final String EXTRA_MESSAGE = "extra_message";
    private static final long AUTO_DISMISS_MS = 10_000L;

    private final Handler handler = new Handler(Looper.getMainLooper());
    private final Runnable autoCloseRunnable = this::closeAlertCleanly;
    private String packetId = "";

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        configureLockScreenAndSecurity();
        handleIntentData(getIntent());
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        handler.removeCallbacks(autoCloseRunnable);
        handleIntentData(intent);
    }

    @SuppressWarnings("deprecation")
    private void configureLockScreenAndSecurity() {
        getWindow().addFlags(
            WindowManager.LayoutParams.FLAG_SECURE
                | WindowManager.LayoutParams.FLAG_KEEP_SCREEN_ON
        );
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O_MR1) {
            setShowWhenLocked(true);
            setTurnScreenOn(true);
            KeyguardManager km = (KeyguardManager) getSystemService(Context.KEYGUARD_SERVICE);
            if (km != null) {
                km.requestDismissKeyguard(this, null);
            }
        } else {
            getWindow().addFlags(
                WindowManager.LayoutParams.FLAG_SHOW_WHEN_LOCKED
                    | WindowManager.LayoutParams.FLAG_TURN_SCREEN_ON
                    | WindowManager.LayoutParams.FLAG_DISMISS_KEYGUARD
            );
        }
    }

    private void handleIntentData(Intent intent) {
        packetId = intent != null ? intent.getStringExtra(EXTRA_PACKET_ID) : "";
        String callsign = intent != null ? intent.getStringExtra(EXTRA_CALLSIGN) : "";
        String message = intent != null ? intent.getStringExtra(EXTRA_MESSAGE) : "";
        if (callsign == null || callsign.isEmpty()) {
            callsign = "Nodo Mesh";
        }
        if (message == null || message.isEmpty()) {
            message = "ALERTA URGENTE";
        }
        buildAlertUi(callsign, message);
        handler.removeCallbacks(autoCloseRunnable);
        handler.postDelayed(autoCloseRunnable, AUTO_DISMISS_MS);
    }

    private void buildAlertUi(String callsign, String message) {
        FrameLayout root = new FrameLayout(this);
        root.setBackgroundColor(Color.argb(242, 6, 7, 7));
        root.setOnClickListener(v -> closeAlertCleanly());

        LinearLayout card = new LinearLayout(this);
        card.setOrientation(LinearLayout.VERTICAL);
        int pad = dp(24);
        card.setPadding(pad, pad, pad, pad);

        GradientDrawable cardBg = new GradientDrawable(
            GradientDrawable.Orientation.TL_BR,
            new int[]{
                Color.rgb(185, 28, 28),
                Color.rgb(153, 27, 27),
                Color.rgb(69, 10, 10)
            }
        );
        cardBg.setCornerRadius(dp(24));
        cardBg.setStroke(dp(2), Color.argb(225, 248, 113, 113));
        card.setBackground(cardBg);
        card.setOnClickListener(v -> closeAlertCleanly());

        TextView senderView = new TextView(this);
        senderView.setText(callsign);
        senderView.setTextColor(Color.rgb(254, 226, 226));
        senderView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 15);
        senderView.setTypeface(Typeface.DEFAULT_BOLD);
        card.addView(senderView);

        TextView msgView = new TextView(this);
        msgView.setText(message);
        msgView.setTextColor(Color.WHITE);
        msgView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 26);
        msgView.setTypeface(Typeface.DEFAULT_BOLD);
        LinearLayout.LayoutParams msgLp = new LinearLayout.LayoutParams(
            LinearLayout.LayoutParams.MATCH_PARENT,
            LinearLayout.LayoutParams.WRAP_CONTENT
        );
        msgLp.topMargin = dp(18);
        msgLp.bottomMargin = dp(24);
        card.addView(msgView, msgLp);

        FrameLayout badgeWrap = new FrameLayout(this);
        GradientDrawable badgeBg = new GradientDrawable();
        badgeBg.setCornerRadius(dp(16));
        badgeBg.setColor(Color.argb(180, 69, 10, 10));
        badgeBg.setStroke(dp(1), Color.argb(160, 252, 165, 165));
        badgeWrap.setBackground(badgeBg);

        TriangleAlertView iconView = new TriangleAlertView(this);
        FrameLayout.LayoutParams iconLp = new FrameLayout.LayoutParams(dp(42), dp(42), Gravity.CENTER);
        badgeWrap.addView(iconView, iconLp);

        LinearLayout.LayoutParams badgeLp = new LinearLayout.LayoutParams(dp(68), dp(68));
        badgeLp.gravity = Gravity.CENTER_HORIZONTAL;
        card.addView(badgeWrap, badgeLp);

        FrameLayout.LayoutParams cardLp = new FrameLayout.LayoutParams(
            FrameLayout.LayoutParams.MATCH_PARENT,
            FrameLayout.LayoutParams.WRAP_CONTENT,
            Gravity.CENTER
        );
        int margin = dp(20);
        cardLp.setMargins(margin, margin, margin, margin);
        root.addView(card, cardLp);

        setContentView(root);
    }

    @Override
    public boolean dispatchKeyEvent(KeyEvent event) {
        if (event.getAction() == KeyEvent.ACTION_DOWN) {
            closeAlertCleanly();
            return true;
        }
        return super.dispatchKeyEvent(event);
    }

    @Override
    protected void onDestroy() {
        handler.removeCallbacks(autoCloseRunnable);
        super.onDestroy();
    }

    private void closeAlertCleanly() {
        handler.removeCallbacks(autoCloseRunnable);
        if (packetId != null && !packetId.isEmpty()) {
            MeshForegroundService.cancelAmberNotification(this);
        }
        finish();
    }

    private int dp(int v) {
        return Math.round(TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP,
            v,
            getResources().getDisplayMetrics()
        ));
    }

    private static final class TriangleAlertView extends View {
        private final Paint strokePaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Paint fillPaint = new Paint(Paint.ANTI_ALIAS_FLAG);
        private final Path triangle = new Path();

        TriangleAlertView(Context context) {
            super(context);
            strokePaint.setColor(Color.rgb(254, 202, 202));
            strokePaint.setStyle(Paint.Style.STROKE);
            strokePaint.setStrokeWidth(7f);
            strokePaint.setStrokeJoin(Paint.Join.ROUND);
            strokePaint.setStrokeCap(Paint.Cap.ROUND);

            fillPaint.setColor(Color.rgb(254, 202, 202));
            fillPaint.setStyle(Paint.Style.FILL);
        }

        @Override
        protected void onDraw(Canvas canvas) {
            super.onDraw(canvas);
            float w = getWidth();
            float h = getHeight();
            triangle.reset();
            triangle.moveTo(w * 0.5f, h * 0.14f);
            triangle.lineTo(w * 0.88f, h * 0.84f);
            triangle.lineTo(w * 0.12f, h * 0.84f);
            triangle.close();
            canvas.drawPath(triangle, strokePaint);
            canvas.drawLine(w * 0.5f, h * 0.40f, w * 0.5f, h * 0.60f, strokePaint);
            canvas.drawCircle(w * 0.5f, h * 0.72f, Math.max(3f, w * 0.045f), fillPaint);
        }
    }
}

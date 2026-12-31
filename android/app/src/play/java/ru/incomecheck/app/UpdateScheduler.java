package ru.incomecheck.app;

import android.content.Context;
import android.content.Intent;
import android.webkit.WebView;

/**
 * Play-flavor no-op stub: zero WorkManager, zero update endpoints, zero self-update code.
 */
public final class UpdateScheduler {

    private UpdateScheduler() {}

    public static void schedulePeriodicCheck(Context context) {
        // Intentionally empty in play flavor
    }

    public static void handleLaunchIntent(Intent intent) {
        // Intentionally empty in play flavor
    }

    public static void dispatchPendingOpen(WebView webView) {
        // Intentionally empty in play flavor
    }
}

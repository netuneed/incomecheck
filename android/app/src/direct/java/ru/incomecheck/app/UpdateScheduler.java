package ru.incomecheck.app;

import android.content.Context;
import android.content.Intent;
import android.webkit.WebView;
import androidx.work.Constraints;
import androidx.work.ExistingPeriodicWorkPolicy;
import androidx.work.NetworkType;
import androidx.work.PeriodicWorkRequest;
import androidx.work.WorkManager;
import java.util.concurrent.TimeUnit;

/**
 * Direct-flavor WorkManager scheduler and push-tap dispatcher.
 */
public final class UpdateScheduler {

    public static final String EXTRA_OPEN_UPDATE_SHEET = "open_update_sheet";
    private static final String UNIQUE_WORK_NAME = "incomecheck_periodic_update_check";
    private static volatile boolean pendingOpenSheet = false;

    private UpdateScheduler() {}

    public static void schedulePeriodicCheck(Context context) {
        if (context == null) return;
        try {
            Constraints constraints = new Constraints.Builder()
                .setRequiredNetworkType(NetworkType.CONNECTED)
                .build();
            PeriodicWorkRequest request = new PeriodicWorkRequest.Builder(
                UpdateCheckWorker.class,
                8,
                TimeUnit.HOURS
            )
                .setConstraints(constraints)
                .build();
            WorkManager.getInstance(context.getApplicationContext()).enqueueUniquePeriodicWork(
                UNIQUE_WORK_NAME,
                ExistingPeriodicWorkPolicy.KEEP,
                request
            );
        } catch (Exception ignored) {
            // Never crash app startup if WorkManager is unavailable
        }
    }

    public static void handleLaunchIntent(Intent intent) {
        if (intent == null) return;
        if (intent.getBooleanExtra(EXTRA_OPEN_UPDATE_SHEET, false)) {
            intent.removeExtra(EXTRA_OPEN_UPDATE_SHEET);
            pendingOpenSheet = true;
        }
    }

    public static void dispatchPendingOpen(WebView webView) {
        if (!pendingOpenSheet || webView == null) return;
        pendingOpenSheet = false;
        final String js =
            "try{window.__incomecheckOpenUpdateSheet=true;" +
            "window.dispatchEvent(new CustomEvent('incomecheck:open-update-sheet'));" +
            "}catch(e){}";
        webView.post(() -> webView.evaluateJavascript(js, null));
    }
}

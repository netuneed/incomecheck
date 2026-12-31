package ru.incomecheck.app;

import android.Manifest;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.app.PendingIntent;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.content.pm.PackageManager;
import android.os.Build;
import androidx.annotation.NonNull;
import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;
import androidx.core.content.ContextCompat;
import androidx.work.Worker;
import androidx.work.WorkerParameters;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import org.json.JSONObject;

/**
 * Direct-flavor only periodic update checker (every 8 hours).
 * Strictly excluded from the Google Play flavor source set.
 */
public final class UpdateCheckWorker extends Worker {

    private static final String VERSION_PATH = "/api/app/version";
    private static final String PREFS_NAME = "incomecheck_updates";
    private static final String KEY_LAST_NOTIFIED_VERSION = "last_notified_version";
    private static final String CHANNEL_ID = "incomecheck_updates";
    private static final int NOTIFICATION_ID = 9801;
    private static final int MAX_RESPONSE_BYTES = 16 * 1024;
    private static final int TIMEOUT_MS = 10_000;
    private static final int ACCENT_COLOR = 0xFF8AB99E;

    public UpdateCheckWorker(@NonNull Context context, @NonNull WorkerParameters params) {
        super(context, params);
    }

    @NonNull
    @Override
    public Result doWork() {
        HttpURLConnection conn = null;
        try {
            String baseUrl = BuildConfig.API_BASE_URL == null ? "" : BuildConfig.API_BASE_URL.trim();
            if (baseUrl.isEmpty() || !baseUrl.startsWith("https://")) {
                return Result.success();
            }
            while (baseUrl.endsWith("/")) {
                baseUrl = baseUrl.substring(0, baseUrl.length() - 1);
            }
            URL url = new URL(baseUrl + VERSION_PATH);
            conn = (HttpURLConnection) url.openConnection();
            conn.setRequestMethod("GET");
            conn.setConnectTimeout(TIMEOUT_MS);
            conn.setReadTimeout(TIMEOUT_MS);
            conn.setRequestProperty("Accept", "application/json");
            conn.setRequestProperty("User-Agent", "IncomeCheck-Android/" + BuildConfig.VERSION_NAME);

            int code = conn.getResponseCode();
            if (code != HttpURLConnection.HTTP_OK) {
                return Result.success();
            }

            String body;
            try (InputStream is = conn.getInputStream()) {
                body = readStreamBounded(is, MAX_RESPONSE_BYTES);
            }

            JSONObject json = new JSONObject(body);
            String latestVersion = normalizeVersion(json.optString("latestVersion", ""));
            String currentVersion = normalizeVersion(BuildConfig.VERSION_NAME);
            if (latestVersion.isEmpty() || !isNewerVersion(latestVersion, currentVersion)) {
                return Result.success();
            }

            Context appContext = getApplicationContext();
            SharedPreferences prefs = appContext.getSharedPreferences(PREFS_NAME, Context.MODE_PRIVATE);
            String lastNotified = normalizeVersion(prefs.getString(KEY_LAST_NOTIFIED_VERSION, ""));
            if (latestVersion.equals(lastNotified)) {
                return Result.success();
            }

            if (!canPostNotifications(appContext)) {
                return Result.success();
            }

            ensureUpdateChannel(appContext);
            postUpdateNotification(appContext, latestVersion);
            prefs.edit().putString(KEY_LAST_NOTIFIED_VERSION, latestVersion).apply();
        } catch (Exception ignored) {
            // Silent background failure; next periodic run will retry automatically
        } finally {
            if (conn != null) {
                conn.disconnect();
            }
        }
        return Result.success();
    }

    private static String readStreamBounded(InputStream is, int maxBytes) throws Exception {
        ByteArrayOutputStream out = new ByteArrayOutputStream();
        byte[] buf = new byte[2048];
        int total = 0;
        int read;
        while ((read = is.read(buf)) != -1) {
            int remaining = maxBytes - total;
            if (remaining <= 0) break;
            int toWrite = Math.min(read, remaining);
            out.write(buf, 0, toWrite);
            total += toWrite;
        }
        return out.toString(StandardCharsets.UTF_8.name());
    }

    static String normalizeVersion(String raw) {
        if (raw == null) return "";
        String trimmed = raw.trim();
        if (trimmed.startsWith("v") || trimmed.startsWith("V")) {
            trimmed = trimmed.substring(1);
        }
        int dashIdx = trimmed.indexOf('-');
        if (dashIdx >= 0) {
            trimmed = trimmed.substring(0, dashIdx);
        }
        return trimmed;
    }

    static boolean isNewerVersion(String candidate, String current) {
        int[] a = parseSemver(candidate);
        int[] b = parseSemver(current);
        for (int i = 0; i < 3; i++) {
            if (a[i] > b[i]) return true;
            if (a[i] < b[i]) return false;
        }
        return false;
    }

    private static int[] parseSemver(String version) {
        int[] out = new int[] { 0, 0, 0 };
        String clean = normalizeVersion(version);
        if (clean.isEmpty()) return out;
        String[] parts = clean.split("\\.");
        for (int i = 0; i < Math.min(3, parts.length); i++) {
            try {
                out[i] = Integer.parseInt(parts[i].trim());
            } catch (NumberFormatException ignored) {
                out[i] = 0;
            }
        }
        return out;
    }

    private static boolean canPostNotifications(Context context) {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU) {
            if (
                ContextCompat.checkSelfPermission(context, Manifest.permission.POST_NOTIFICATIONS)
                    != PackageManager.PERMISSION_GRANTED
            ) {
                return false;
            }
        }
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    private static void ensureUpdateChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager nm = context.getSystemService(NotificationManager.class);
        if (nm == null) return;
        NotificationChannel existing = nm.getNotificationChannel(CHANNEL_ID);
        if (existing != null) return;
        NotificationChannel channel = new NotificationChannel(
            CHANNEL_ID,
            "Обновления IncomeCheck",
            NotificationManager.IMPORTANCE_DEFAULT
        );
        channel.setDescription("Уведомления о новых версиях IncomeCheck");
        nm.createNotificationChannel(channel);
    }

    private static void postUpdateNotification(Context context, String latestVersion) {
        Intent tapIntent = new Intent(context, MainActivity.class);
        tapIntent.setFlags(Intent.FLAG_ACTIVITY_SINGLE_TOP | Intent.FLAG_ACTIVITY_CLEAR_TOP);
        tapIntent.putExtra(UpdateScheduler.EXTRA_OPEN_UPDATE_SHEET, true);

        int flags = PendingIntent.FLAG_UPDATE_CURRENT;
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.M) {
            flags |= PendingIntent.FLAG_IMMUTABLE;
        }
        PendingIntent pendingIntent = PendingIntent.getActivity(context, NOTIFICATION_ID, tapIntent, flags);

        NotificationCompat.Builder builder = new NotificationCompat.Builder(context, CHANNEL_ID)
            .setSmallIcon(R.drawable.ic_stat_plus)
            .setColor(ACCENT_COLOR)
            .setContentTitle("Вышел IncomeCheck v" + latestVersion)
            .setContentText("Нажми, чтобы обновиться")
            .setPriority(NotificationCompat.PRIORITY_DEFAULT)
            .setCategory(NotificationCompat.CATEGORY_STATUS)
            .setAutoCancel(true)
            .setContentIntent(pendingIntent);

        try {
            NotificationManagerCompat.from(context).notify(NOTIFICATION_ID, builder.build());
        } catch (SecurityException ignored) {
            // Permission revoked concurrently
        }
    }
}

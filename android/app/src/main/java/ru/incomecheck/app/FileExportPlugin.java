package ru.incomecheck.app;

import android.content.Intent;
import android.net.Uri;
import androidx.core.content.FileProvider;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;
import java.io.File;
import java.io.FileOutputStream;
import java.nio.charset.StandardCharsets;

/**
 * Shares user-exported JSON/CSV files from app cache via Android FileProvider + ACTION_SEND
 * without requiring any storage permissions or relying on broken WebView blob: downloads.
 */
@CapacitorPlugin(name = "FileExport")
public class FileExportPlugin extends Plugin {

    private String sanitizeFilename(String raw) {
        if (raw == null) return "incomecheck-export.json";
        String cleaned = raw.trim().replaceAll("[^a-zA-Z0-9._-]", "_");
        if (cleaned.isEmpty() || cleaned.startsWith(".")) {
            return "incomecheck-export.json";
        }
        if (!cleaned.endsWith(".json") && !cleaned.endsWith(".csv")) {
            cleaned = cleaned + ".txt";
        }
        return cleaned;
    }

    @PluginMethod
    public void shareTextFile(PluginCall call) {
        String content = call.getString("content");
        String rawFilename = call.getString("filename");
        String mimeType = call.getString("mimeType", "application/json");
        String title = call.getString("title", "IncomeCheck Export");

        if (content == null) {
            call.reject("Missing content");
            return;
        }

        String safeFilename = sanitizeFilename(rawFilename);
        String safeMime = (mimeType != null && (mimeType.startsWith("text/") || mimeType.startsWith("application/json")))
            ? mimeType.split(";")[0].trim()
            : "text/plain";

        try {
            File exportDir = new File(getContext().getCacheDir(), "exports");
            if (!exportDir.exists() && !exportDir.mkdirs()) {
                call.reject("Failed to create export cache directory");
                return;
            }

            File outFile = new File(exportDir, safeFilename);
            try (FileOutputStream fos = new FileOutputStream(outFile, false)) {
                fos.write(content.getBytes(StandardCharsets.UTF_8));
                fos.flush();
            }

            Uri uri = FileProvider.getUriForFile(
                getContext(),
                getContext().getPackageName() + ".fileprovider",
                outFile
            );

            Intent shareIntent = new Intent(Intent.ACTION_SEND);
            shareIntent.setType(safeMime);
            shareIntent.putExtra(Intent.EXTRA_STREAM, uri);
            shareIntent.putExtra(Intent.EXTRA_SUBJECT, safeFilename);
            shareIntent.addFlags(Intent.FLAG_GRANT_READ_URI_PERMISSION);

            Intent chooser = Intent.createChooser(shareIntent, title);
            chooser.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
            getContext().startActivity(chooser);

            JSObject out = new JSObject();
            out.put("shared", true);
            out.put("filename", safeFilename);
            call.resolve(out);
        } catch (Exception ex) {
            call.reject("Failed to export file", ex);
        }
    }
}

package ru.incomecheck.app;

import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.content.pm.ApplicationInfo;
import android.net.Uri;
import com.getcapacitor.JSObject;
import com.getcapacitor.Plugin;
import com.getcapacitor.PluginCall;
import com.getcapacitor.PluginMethod;
import com.getcapacitor.annotation.CapacitorPlugin;

/**
 * Opens trusted HTTPS URLs or Telegram deep links (tg://resolve?domain=...&start=...)
 * via Android ACTION_VIEW so AyuGram / Telegram launches directly without a browser step.
 */
@CapacitorPlugin(name = "ExternalBrowser")
public class ExternalBrowserPlugin extends Plugin {

    private boolean isAllowedUri(Uri uri) {
        if (uri == null) return false;
        String scheme = uri.getScheme();
        String host = uri.getHost();

        if ("tg".equalsIgnoreCase(scheme)) {
            return "resolve".equalsIgnoreCase(host);
        }

        boolean isDebuggable =
            (getContext().getApplicationInfo().flags & ApplicationInfo.FLAG_DEBUGGABLE) != 0;
        boolean isHttps = "https".equalsIgnoreCase(scheme) && host != null && !host.isEmpty();
        boolean isLoopbackHttp =
            isDebuggable &&
            "http".equalsIgnoreCase(scheme) &&
            ("127.0.0.1".equals(host) || "10.0.2.2".equals(host) || "localhost".equals(host));

        return isHttps || isLoopbackHttp;
    }

    private void launchViewIntent(Uri uri) {
        Intent intent = new Intent(Intent.ACTION_VIEW, uri);
        if (!"tg".equalsIgnoreCase(uri.getScheme())) {
            intent.addCategory(Intent.CATEGORY_BROWSABLE);
        }
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        getContext().startActivity(intent);
    }

    @PluginMethod
    public void openUrl(PluginCall call) {
        String rawUrl = call.getString("url");
        String rawFallbackUrl = call.getString("fallbackUrl");
        if (rawUrl == null || rawUrl.trim().isEmpty()) {
            call.reject("Missing url");
            return;
        }

        Uri primaryUri;
        try {
            primaryUri = Uri.parse(rawUrl.trim());
        } catch (Exception ex) {
            call.reject("Invalid url");
            return;
        }

        if (!isAllowedUri(primaryUri)) {
            call.reject("Only https or tg://resolve URLs are allowed");
            return;
        }

        try {
            launchViewIntent(primaryUri);
            JSObject out = new JSObject();
            out.put("opened", true);
            out.put("usedFallback", false);
            call.resolve(out);
            return;
        } catch (ActivityNotFoundException notFound) {
            if (rawFallbackUrl != null && !rawFallbackUrl.trim().isEmpty()) {
                try {
                    Uri fallbackUri = Uri.parse(rawFallbackUrl.trim());
                    if (isAllowedUri(fallbackUri)) {
                        launchViewIntent(fallbackUri);
                        JSObject out = new JSObject();
                        out.put("opened", true);
                        out.put("usedFallback", true);
                        call.resolve(out);
                        return;
                    }
                } catch (Exception fallbackEx) {
                    call.reject("Failed to open fallback url", fallbackEx);
                    return;
                }
            }
            call.reject("No app found to handle url", notFound);
        } catch (Exception ex) {
            call.reject("Failed to open url", ex);
        }
    }
}

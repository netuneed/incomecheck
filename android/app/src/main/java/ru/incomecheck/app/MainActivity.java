package ru.incomecheck.app;

import android.content.Intent;
import android.graphics.Color;
import android.os.Build;
import android.os.Bundle;
import android.view.View;
import android.view.Window;
import android.view.WindowManager;
import android.webkit.WebView;
import androidx.core.graphics.Insets;
import androidx.core.view.ViewCompat;
import androidx.core.view.WindowCompat;
import androidx.core.view.WindowInsetsCompat;
import androidx.core.view.WindowInsetsControllerCompat;
import com.getcapacitor.BridgeActivity;

public class MainActivity extends BridgeActivity {

    private int lastTopInsetDp = 0;
    private int lastBottomInsetDp = 0;
    private int lastImeHeightDp = 0;
    private boolean lastImeOpen = false;
    private final Runnable pushInsetsRunnable = this::pushInsetsToWebView;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        registerPlugin(ContactPickerPlugin.class);
        registerPlugin(ExternalBrowserPlugin.class);
        registerPlugin(FileExportPlugin.class);
        super.onCreate(savedInstanceState);
        UpdateScheduler.schedulePeriodicCheck(getApplicationContext());
        UpdateScheduler.handleLaunchIntent(getIntent());
        applyTransparentEdgeToEdge();
        installInsetBridge();
    }

    @Override
    protected void onNewIntent(Intent intent) {
        super.onNewIntent(intent);
        setIntent(intent);
        UpdateScheduler.handleLaunchIntent(intent);
        if (this.bridge != null && this.bridge.getWebView() != null) {
            UpdateScheduler.dispatchPendingOpen(this.bridge.getWebView());
        }
    }

    @Override
    public void onResume() {
        super.onResume();
        applyTransparentEdgeToEdge();
        pushInsetsToWebView();
        if (this.bridge != null && this.bridge.getWebView() != null) {
            UpdateScheduler.dispatchPendingOpen(this.bridge.getWebView());
        }
    }

    @Override
    public void onDestroy() {
        if (this.bridge != null && this.bridge.getWebView() != null) {
            this.bridge.getWebView().removeCallbacks(pushInsetsRunnable);
        }
        super.onDestroy();
    }

    @SuppressWarnings("deprecation")
    private void applyTransparentEdgeToEdge() {
        Window window = getWindow();
        if (window == null) return;

        WindowCompat.setDecorFitsSystemWindows(window, false);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_STATUS);
        window.clearFlags(WindowManager.LayoutParams.FLAG_TRANSLUCENT_NAVIGATION);
        window.addFlags(WindowManager.LayoutParams.FLAG_DRAWS_SYSTEM_BAR_BACKGROUNDS);

        View decorView = window.getDecorView();
        decorView.setBackgroundColor(Color.BLACK);
        window.setStatusBarColor(Color.TRANSPARENT);
        window.setNavigationBarColor(Color.TRANSPARENT);

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.P) {
            WindowManager.LayoutParams lp = window.getAttributes();
            lp.layoutInDisplayCutoutMode = WindowManager.LayoutParams.LAYOUT_IN_DISPLAY_CUTOUT_MODE_SHORT_EDGES;
            window.setAttributes(lp);
        }

        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.Q) {
            window.setStatusBarContrastEnforced(false);
            window.setNavigationBarContrastEnforced(false);
        }

        WindowInsetsControllerCompat controller = WindowCompat.getInsetsController(window, decorView);
        if (controller != null) {
            controller.setAppearanceLightStatusBars(false);
            controller.setAppearanceLightNavigationBars(false);
        }

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.setBackgroundColor(Color.BLACK);
            webView.setOverScrollMode(View.OVER_SCROLL_NEVER);
        }
    }

    private void installInsetBridge() {
        View contentView = findViewById(android.R.id.content);
        if (contentView == null) return;

        ViewCompat.setOnApplyWindowInsetsListener(contentView, (view, windowInsets) -> {
            Insets sysBars = windowInsets.getInsets(
                WindowInsetsCompat.Type.systemBars() | WindowInsetsCompat.Type.displayCutout()
            );
            Insets ime = windowInsets.getInsets(WindowInsetsCompat.Type.ime());

            // Keep top & side padding strictly 0 so WebView draws freely behind transparent status bar
            // (so TopToast glow never clips). Apply bottom padding ONLY for soft keyboard lift.
            view.setPadding(0, 0, 0, ime.bottom);

            float density = Math.max(1f, getResources().getDisplayMetrics().density);
            lastTopInsetDp = Math.round(sysBars.top / density);
            lastImeHeightDp = Math.round(ime.bottom / density);
            lastImeOpen = ime.bottom > 0;
            lastBottomInsetDp = lastImeOpen ? 0 : Math.round(sysBars.bottom / density);
            pushInsetsToWebView();

            return windowInsets;
        });

        ViewCompat.requestApplyInsets(contentView);

        if (this.bridge != null && this.bridge.getWebView() != null) {
            WebView webView = this.bridge.getWebView();
            webView.postDelayed(pushInsetsRunnable, 350);
            webView.postDelayed(pushInsetsRunnable, 1100);
        }
    }

    private void pushInsetsToWebView() {
        if (this.bridge == null || this.bridge.getWebView() == null) return;
        final WebView webView = this.bridge.getWebView();
        final String js =
            "try{var d=document.documentElement,r=d.style;" +
            "r.setProperty('--native-inset-top','" + lastTopInsetDp + "px');" +
            "r.setProperty('--native-inset-bottom','" + lastBottomInsetDp + "px');" +
            "d.dataset.keyboardOpen='" + (lastImeOpen ? "true" : "false") + "';" +
            "window.dispatchEvent(new CustomEvent('incomecheck:ime',{detail:{open:" +
            (lastImeOpen ? "true" : "false") + ",heightDp:" + lastImeHeightDp + "}}));" +
            "}catch(e){}";
        webView.post(() -> webView.evaluateJavascript(js, null));
        UpdateScheduler.dispatchPendingOpen(webView);
    }
}

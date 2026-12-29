# IncomeCheck R8 / ProGuard keep rules for Capacitor 7 + plugins + ContactPickerPlugin

-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod,Exceptions

# Keep Capacitor core runtime, bridge, and JS interface bindings
-keep class com.getcapacitor.** { *; }
-keep interface com.getcapacitor.** { *; }
-keep class com.capacitorjs.** { *; }

# Keep all Capacitor plugins and annotated plugin methods/callbacks
-keep @com.getcapacitor.annotation.CapacitorPlugin class * { *; }
-keep class * extends com.getcapacitor.Plugin { *; }
-keepclassmembers class * extends com.getcapacitor.Plugin {
    @com.getcapacitor.PluginMethod <methods>;
    @com.getcapacitor.annotation.ActivityCallback <methods>;
    @com.getcapacitor.annotation.PermissionCallback <methods>;
    @android.webkit.JavascriptInterface <methods>;
}

# Keep WebView JS interfaces
-keepclassmembers class * {
    @android.webkit.JavascriptInterface <methods>;
}

# Keep application native activity, ContactPickerPlugin, and notification drawable resources
-keep class ru.incomecheck.app.** { *; }
-keep class ru.incomecheck.app.R$drawable { *; }
-keep class ru.incomecheck.app.R$mipmap { *; }

# Keep AndroidX WebKit and Cordova bridge shim
-keep class androidx.webkit.** { *; }
-keep class org.apache.cordova.** { *; }

-dontwarn com.getcapacitor.**
-dontwarn com.capacitorjs.**
-dontwarn org.apache.cordova.**

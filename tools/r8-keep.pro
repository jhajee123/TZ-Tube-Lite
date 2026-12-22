-dontobfuscate
-dontoptimize
-ignorewarnings
-keep class dev.cobalt.** { *; }
-keep class com.tztube.lite.** { *; }
-keep class org.chromium.** { *; }
-keep class io.gh.reisxd.** { *; }
-keep class gen.** { *; }
-keep class J.** { *; }
-keep class * extends android.app.Application { *; }
-keep class * extends android.app.Activity { *; }
-keep class * extends android.app.Service { *; }
-keep class * extends android.content.BroadcastReceiver { *; }
-keep class * extends android.content.ContentProvider { *; }
-keepclassmembers class * {
    @org.jni_zero.CalledByNative <methods>;
    @org.jni_zero.CalledByNativeUnchecked <methods>;
    @dev.cobalt.coat.javabridge.CobaltJavaScriptInterface <methods>;
    @android.webkit.JavascriptInterface <methods>;
}
-keepattributes *Annotation*,Signature,InnerClasses,EnclosingMethod

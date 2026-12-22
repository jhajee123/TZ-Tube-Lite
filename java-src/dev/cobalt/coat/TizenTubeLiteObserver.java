package dev.cobalt.coat;

import android.content.Context;
import android.util.Log;
import dev.cobalt.coat.javabridge.CobaltJavaScriptInterface;
import java.io.ByteArrayOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.Arrays;
import java.util.List;
import org.chromium.content_public.browser.GlobalRenderFrameHostId;
import org.chromium.content_public.browser.JavascriptInjector;
import org.chromium.content_public.browser.NavigationHandle;
import org.chromium.content_public.browser.Page;
import org.chromium.content_public.browser.WebContents;
import org.chromium.content_public.browser.WebContentsObserver;
import org.chromium.url.GURL;

/**
 * WebContentsObserver that registers the native TzTubeBridge on YouTube TV
 * pages and injects the bundled assets/u.js script cleanly without touching
 * Google sign-in pages (accounts.google.com).
 */
public class TizenTubeLiteObserver extends WebContentsObserver {
  private static final String TAG = "TZ-TubeLite";
  private static volatile String sScript;
  private static volatile TzTubeBridge sBridge;

  public TizenTubeLiteObserver(WebContents webContents, Context appContext) {
    super();
    loadScript(appContext);
    if (sBridge == null && appContext != null) {
      synchronized (TizenTubeLiteObserver.class) {
        if (sBridge == null) {
          sBridge = new TzTubeBridge(appContext.getApplicationContext());
        }
      }
    }
    try {
      JavascriptInjector injector = JavascriptInjector.fromWebContents(webContents);
      if (injector != null && sBridge != null) {
        List<String> rejected =
            injector.addPossiblyUnsafeInterface(
                sBridge,
                "tzBridge",
                CobaltJavaScriptInterface.class,
                Arrays.asList(
                    "https://www.youtube.com",
                    "https://youtube.com",
                    "https://m.youtube.com"));
        Log.i(TAG, "Registered tzBridge JavaBridge interface (rejected=" + rejected + ")");
      } else {
        Log.w(TAG, "tzBridge skipped: injector=" + (injector != null) + " bridge=" + (sBridge != null));
      }
    } catch (Throwable t) {
      Log.e(TAG, "tzBridge registration error", t);
    }
    observe(webContents);
  }

  private static void loadScript(Context ctx) {
    if (sScript != null || ctx == null) {
      return;
    }
    try (InputStream is = ctx.getAssets().open("u.js")) {
      ByteArrayOutputStream baos = new ByteArrayOutputStream();
      byte[] buf = new byte[8192];
      int n;
      while ((n = is.read(buf)) != -1) {
        baos.write(buf, 0, n);
      }
      sScript = baos.toString(StandardCharsets.UTF_8.name());
    } catch (Throwable t) {
      Log.e(TAG, "loadScript error", t);
    }
  }

  private static boolean isYouTubeUrl(GURL url) {
    if (url == null) return true;
    String spec = url.getSpec();
    if (spec == null || spec.isEmpty()) return true;
    return spec.startsWith("https://www.youtube.com/")
        || spec.startsWith("https://youtube.com/")
        || spec.startsWith("https://m.youtube.com/");
  }

  private void injectIfYouTube(GURL urlHint) {
    WebContents wc = getWebContents();
    String js = sScript;
    if (wc == null || js == null) return;
    GURL visible = urlHint != null ? urlHint : wc.getVisibleUrl();
    if (!isYouTubeUrl(visible)) {
      return;
    }
    String spec = visible != null ? visible.getSpec() : "";
    Log.i(TAG, "Injecting u.js (" + js.length() + " chars) into " + spec);
    wc.evaluateJavaScript(
        js,
        new org.chromium.content_public.browser.JavaScriptCallback() {
          @Override
          public void handleJavaScriptResult(String jsonResult) {
            Log.i(
                TAG,
                "u.js eval result: "
                    + (jsonResult != null && jsonResult.length() > 160
                        ? jsonResult.substring(0, 160)
                        : jsonResult));
          }
        });
  }

  @Override
  public void primaryMainDocumentElementAvailable() {
    injectIfYouTube(null);
  }

  @Override
  public void documentLoadedInPrimaryMainFrame(
      Page page, GlobalRenderFrameHostId rfhId, int httpStatusCode) {
    injectIfYouTube(null);
  }

  @Override
  public void didFinishNavigationInPrimaryMainFrame(NavigationHandle navigation) {
    injectIfYouTube(navigation != null ? navigation.getUrl() : null);
  }

  @Override
  public void didFinishLoadInPrimaryMainFrame(
      Page page,
      GlobalRenderFrameHostId rfhId,
      GURL url,
      boolean isKnownValid,
      int rfhLifecycleState) {
    injectIfYouTube(url);
  }

  @Override
  public void didStopLoading(GURL url, boolean isKnownValid) {
    injectIfYouTube(url);
  }

  @Override
  public void didFirstVisuallyNonEmptyPaint() {
    injectIfYouTube(null);
  }
}

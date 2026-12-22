package org.chromium.content_public.browser;

import org.chromium.url.GURL;

public interface WebContents {
  void evaluateJavaScript(String script, JavaScriptCallback callback);

  GURL getVisibleUrl();
}

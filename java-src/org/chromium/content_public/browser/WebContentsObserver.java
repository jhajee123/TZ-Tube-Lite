package org.chromium.content_public.browser;

import org.chromium.url.GURL;

public abstract class WebContentsObserver {
  public WebContentsObserver() {}

  public void observe(WebContents webContents) {}

  public WebContents getWebContents() {
    return null;
  }

  public void primaryMainDocumentElementAvailable() {}

  public void documentLoadedInPrimaryMainFrame(
      Page page, GlobalRenderFrameHostId rfhId, int httpStatusCode) {}

  public void didFinishNavigationInPrimaryMainFrame(NavigationHandle navigation) {}

  public void didFinishLoadInPrimaryMainFrame(
      Page page,
      GlobalRenderFrameHostId rfhId,
      GURL url,
      boolean isKnownValid,
      int rfhLifecycleState) {}

  public void didStopLoading(GURL url, boolean isKnownValid) {}

  public void didFirstVisuallyNonEmptyPaint() {}
}

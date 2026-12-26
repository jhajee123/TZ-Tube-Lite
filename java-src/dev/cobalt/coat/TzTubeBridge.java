package dev.cobalt.coat;

import android.app.Activity;
import android.app.ActivityManager;
import android.app.AlertDialog;
import android.app.Application;
import android.app.Fragment;
import android.app.FragmentManager;
import android.content.ActivityNotFoundException;
import android.content.ContentResolver;
import android.content.ContentValues;
import android.content.Context;
import android.content.DialogInterface;
import android.content.Intent;
import android.graphics.Bitmap;
import android.graphics.Color;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.Environment;
import android.provider.MediaStore;
import android.text.InputType;
import android.util.Log;
import android.util.TypedValue;
import android.view.Gravity;
import android.view.KeyEvent;
import android.view.inputmethod.EditorInfo;
import android.widget.EditText;
import android.widget.ImageView;
import android.widget.LinearLayout;
import android.widget.TextView;
import dev.cobalt.coat.javabridge.CobaltJavaScriptAndroidObject;
import dev.cobalt.coat.javabridge.CobaltJavaScriptInterface;
import java.io.BufferedInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileInputStream;
import java.io.FileOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.io.OutputStream;
import java.lang.ref.WeakReference;
import java.net.HttpURLConnection;
import java.net.Inet4Address;
import java.net.InetAddress;
import java.net.NetworkInterface;
import java.net.ServerSocket;
import java.net.Socket;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.text.SimpleDateFormat;
import java.util.ArrayList;
import java.util.Arrays;
import java.util.Date;
import java.util.Enumeration;
import java.util.List;
import java.util.Locale;
import java.util.TimeZone;
import java.util.concurrent.Callable;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.Future;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicLong;
import org.json.JSONArray;
import org.json.JSONObject;
import org.xmlpull.v1.XmlPullParser;
import org.xmlpull.v1.XmlPullParserFactory;

/**
 * Native JavaBridge (`window.tzBridge`) for TZ-Tube Lite:
 * - Shared curated subscription/group SQLite store & profile-specific watch progress
 * - Bounded concurrent YouTube Atom RSS helper
 * - Secure, ephemeral, token-authenticated local Wi-Fi phone-to-TV transfer server
 * - App-scoped / MediaStore subscription export & import without storage permissions
 * - Cache & device diagnostics
 */
public class TzTubeBridge implements CobaltJavaScriptAndroidObject {
  private static final String TAG = "TZ-TubeLite";
  private static final int DEFAULT_TRANSFER_PORT = 18492;
  private static final int MAX_UPLOAD_BYTES = 16 * 1024 * 1024;
  private static final long DEFAULT_TIMEOUT_MS = 5 * 60 * 1000L;

  private final Context mContext;
  private final TzTubeStore mStore;
  private final SecureRandom mRng = new SecureRandom();

  // Ephemeral Wi-Fi transfer session state
  private ServerSocket mServer;
  private Thread mAcceptThread;
  private Thread mTimeoutThread;
  private volatile boolean mServerRunning = false;
  private volatile String mSessionToken = "";
  private volatile long mExpiresAtMs = 0L;
  private volatile String mLastUploadError = "";
  private volatile TzTubeStore.ParsedImport mPendingImport = null;
  private volatile JSONObject mPendingPreview = null;

  // Bounded RSS job state (max 3 concurrent HTTP connections)
  private final AtomicLong mRssJobSeq = new AtomicLong(0);
  private volatile long mActiveRssJobId = 0L;
  private volatile String mRssResult = "";
  private volatile WeakReference<Activity> mForegroundActivity = new WeakReference<>(null);
  private volatile String mPromptResult = "idle";
  private volatile AlertDialog mPromptDialog = null;
  private volatile AlertDialog mQrDialog = null;
  private volatile String mPickResult = "idle";
  private volatile TzTubeStore.ParsedImport mPickedImport = null;
  private volatile long mLastAppliedAt = 0L;
  private volatile int mLastAppliedCount = 0;
  private volatile String mLastAppliedMode = "";

  public TzTubeBridge(Context context) {
    if (context instanceof Activity) {
      mForegroundActivity = new WeakReference<>((Activity) context);
    }
    mContext = context.getApplicationContext();
    mStore = new TzTubeStore(mContext);
    registerActivityTracker();
  }

  private void registerActivityTracker() {
    if (!(mContext instanceof Application)) return;
    ((Application) mContext).registerActivityLifecycleCallbacks(
        new Application.ActivityLifecycleCallbacks() {
          @Override
          public void onActivityCreated(Activity activity, Bundle savedInstanceState) {
            mForegroundActivity = new WeakReference<>(activity);
          }

          @Override
          public void onActivityStarted(Activity activity) {
            mForegroundActivity = new WeakReference<>(activity);
          }

          @Override
          public void onActivityResumed(Activity activity) {
            mForegroundActivity = new WeakReference<>(activity);
          }

          @Override
          public void onActivityPaused(Activity activity) {}

          @Override
          public void onActivityStopped(Activity activity) {}

          @Override
          public void onActivitySaveInstanceState(Activity activity, Bundle outState) {}

          @Override
          public void onActivityDestroyed(Activity activity) {
            Activity cur = mForegroundActivity.get();
            if (cur == activity) {
              mForegroundActivity = new WeakReference<>(null);
            }
          }
        });
  }

  private Activity getForegroundActivity() {
    Activity act = mForegroundActivity.get();
    if (act == null || act.isFinishing()) return null;
    if (Build.VERSION.SDK_INT >= 17 && act.isDestroyed()) return null;
    return act;
  }

  @Override
  public String getJavaScriptInterfaceName() {
    return "tzBridge";
  }

  // -------------------- Subscription & Group CRUD --------------------

  @CobaltJavaScriptInterface
  public String getStateJson() {
    return mStore.getStateJson();
  }

  @CobaltJavaScriptInterface
  public boolean addChannel(String channelIdOrUrl, String name) {
    return mStore.addChannel(channelIdOrUrl, name);
  }

  @CobaltJavaScriptInterface
  public boolean removeChannel(String channelId) {
    return mStore.removeChannel(channelId);
  }

  @CobaltJavaScriptInterface
  public String createGroup(String name) {
    return mStore.createGroup(name);
  }

  @CobaltJavaScriptInterface
  public boolean renameGroup(String groupId, String newName) {
    return mStore.renameGroup(groupId, newName);
  }

  @CobaltJavaScriptInterface
  public boolean deleteGroup(String groupId) {
    return mStore.deleteGroup(groupId);
  }

  @CobaltJavaScriptInterface
  public void setChannelGroups(String channelId, String groupIdsCsv) {
    List<String> list = new ArrayList<>();
    if (groupIdsCsv != null && !groupIdsCsv.trim().isEmpty()) {
      for (String s : groupIdsCsv.split(",")) {
        String t = s.trim();
        if (!t.isEmpty()) list.add(t);
      }
    }
    mStore.setChannelGroups(channelId, list);
  }

  // -------------------- Profile Watch State & Feed Cache --------------------

  @CobaltJavaScriptInterface
  public String getWatchStatesJson(String profileKey) {
    return mStore.getWatchStatesJson(profileKey);
  }

  @CobaltJavaScriptInterface
  public void setWatchState(
      String profileKey, String videoId, int progressSec, int durationSec, boolean completed) {
    mStore.setWatchState(profileKey, videoId, progressSec, durationSec, completed);
  }

  @CobaltJavaScriptInterface
  public String getCachedFeedJson(String channelIdsCsv) {
    return mStore.getCachedFeedJson(channelIdsCsv);
  }

  @CobaltJavaScriptInterface
  public void putCachedFeed(String channelId, long fetchedAt, String payloadJson) {
    mStore.putCachedFeed(channelId, fetchedAt, payloadJson);
  }

  @CobaltJavaScriptInterface
  public void clearFeedCache() {
    mStore.clearFeedCache();
  }

  // -------------------- Import, Export, Backup & Restore --------------------

  @CobaltJavaScriptInterface
  public String exportNewPipeJson() {
    return mStore.exportNewPipeJson();
  }

  @CobaltJavaScriptInterface
  public String exportBackupJson() {
    return mStore.exportFullBackupJson();
  }

  @CobaltJavaScriptInterface
  public String createManualBackup(String reason) {
    long id = mStore.createBackup(reason);
    return "{\"ok\":" + (id > 0) + ",\"backupId\":" + id + "}";
  }

  @CobaltJavaScriptInterface
  public String listBackupsJson() {
    return mStore.listBackupsJson();
  }

  @CobaltJavaScriptInterface
  public String restoreBackup(long backupId) {
    return mStore.restoreBackup(backupId);
  }

  @CobaltJavaScriptInterface
  public String previewImport(String rawInput) {
    try {
      TzTubeStore.ParsedImport parsed = mStore.parseImportString(rawInput);
      return mStore.buildImportPreview(parsed).toString();
    } catch (Throwable t) {
      return "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(t.getMessage())) + "}";
    }
  }

  @CobaltJavaScriptInterface
  public String applyImport(String mode, String rawInput) {
    try {
      TzTubeStore.ParsedImport parsed = mStore.parseImportString(rawInput);
      return mStore.applyImport(mode, parsed, true);
    } catch (Throwable t) {
      return "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(t.getMessage())) + "}";
    }
  }

  @CobaltJavaScriptInterface
  public String saveExportToDownloads(String fileName, String content) {
    String cleanName =
        (fileName == null || fileName.trim().isEmpty())
            ? "tztube_subscriptions.json"
            : fileName.replaceAll("[^A-Za-z0-9._-]", "_");
    byte[] data = content != null ? content.getBytes(StandardCharsets.UTF_8) : new byte[0];

    // Android 10+ (API 29+) MediaStore.Downloads requires NO storage permissions
    if (Build.VERSION.SDK_INT >= 29) {
      try {
        ContentResolver cr = mContext.getContentResolver();
        ContentValues cv = new ContentValues();
        cv.put(MediaStore.Downloads.DISPLAY_NAME, cleanName);
        cv.put(MediaStore.Downloads.MIME_TYPE, "application/json");
        cv.put(MediaStore.Downloads.RELATIVE_PATH, Environment.DIRECTORY_DOWNLOADS);
        Uri uri = cr.insert(MediaStore.Downloads.EXTERNAL_CONTENT_URI, cv);
        if (uri != null) {
          try (OutputStream os = cr.openOutputStream(uri)) {
            if (os != null) {
              os.write(data);
              os.flush();
              return "OK:Downloads/" + cleanName;
            }
          }
        }
      } catch (Throwable ignored) {}
    }

    // Fallback to app-scoped external files directory (zero permissions required)
    try {
      File dir = mContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS);
      if (dir == null) dir = mContext.getFilesDir();
      if (!dir.exists()) dir.mkdirs();
      File out = new File(dir, cleanName);
      try (FileOutputStream fos = new FileOutputStream(out)) {
        fos.write(data);
      }
      return "OK:" + out.getAbsolutePath();
    } catch (Throwable t) {
      return "ERR:" + t.getMessage();
    }
  }

  @CobaltJavaScriptInterface
  public String readImportFromAppStorage() {
    // 1. Check MediaStore.Downloads on Android 10+ (files written or downloaded to Downloads)
    if (Build.VERSION.SDK_INT >= 29) {
      try {
        ContentResolver cr = mContext.getContentResolver();
        String[] proj = {MediaStore.Downloads._ID, MediaStore.Downloads.DISPLAY_NAME, MediaStore.Downloads.SIZE};
        try (android.database.Cursor c =
            cr.query(
                MediaStore.Downloads.EXTERNAL_CONTENT_URI,
                proj,
                null,
                null,
                MediaStore.Downloads.DATE_MODIFIED + " DESC")) {
          if (c != null) {
            while (c.moveToNext()) {
              String name = c.getString(1);
              long sz = c.getLong(2);
              if (!isCandidateImportFileName(name) || sz <= 0 || sz > MAX_UPLOAD_BYTES) continue;
              Uri uri =
                  android.content.ContentUris.withAppendedId(
                      MediaStore.Downloads.EXTERNAL_CONTENT_URI, c.getLong(0));
              try (InputStream is = cr.openInputStream(uri)) {
                String out = readImportStreamAsString(is, name);
                if (!out.isEmpty()) return out;
              } catch (Throwable ignored) {}
            }
          }
        }
      } catch (Throwable ignored) {}
    }

    // 2. Scan app-scoped folders and public Downloads directory (newest modified matching file first)
    List<File> dirs = new ArrayList<>();
    dirs.add(mContext.getExternalFilesDir(Environment.DIRECTORY_DOWNLOADS));
    dirs.add(mContext.getExternalFilesDir(null));
    dirs.add(mContext.getFilesDir());
    try {
      dirs.add(Environment.getExternalStoragePublicDirectory(Environment.DIRECTORY_DOWNLOADS));
    } catch (Throwable ignored) {}

    List<File> matches = new ArrayList<>();
    for (File d : dirs) {
      if (d == null || !d.isDirectory()) continue;
      File[] files = d.listFiles();
      if (files == null) continue;
      for (File f : files) {
        if (f.isFile() && f.length() > 0 && f.length() <= MAX_UPLOAD_BYTES && isCandidateImportFileName(f.getName())) {
          matches.add(f);
        }
      }
    }
    java.util.Collections.sort(matches, (a, b) -> Long.compare(b.lastModified(), a.lastModified()));
    for (File f : matches) {
      try (FileInputStream fis = new FileInputStream(f)) {
        String out = readImportStreamAsString(fis, f.getName());
        if (!out.isEmpty()) return out;
      } catch (Throwable ignored) {}
    }
    return "";
  }

  private static boolean isCandidateImportFileName(String name) {
    if (name == null) return false;
    String low = name.toLowerCase(Locale.US);
    return (low.endsWith(".json") || low.endsWith(".zip"))
        && (low.contains("newpipe")
            || low.contains("subscription")
            || low.contains("tztube")
            || low.contains("backup"));
  }

  private static String readImportStreamAsString(InputStream is, String fileName) throws IOException {
    if (is == null) return "";
    ByteArrayOutputStream baos = new ByteArrayOutputStream();
    byte[] buf = new byte[8192];
    int total = 0;
    int n;
    while ((n = is.read(buf)) != -1) {
      total += n;
      if (total > MAX_UPLOAD_BYTES) return "";
      baos.write(buf, 0, n);
    }
    byte[] data = baos.toByteArray();
    if (data.length == 0) return "";
    if (fileName != null && fileName.toLowerCase(Locale.US).endsWith(".zip")) {
      return "ZIPB64:" + android.util.Base64.encodeToString(data, android.util.Base64.NO_WRAP);
    }
    return new String(data, StandardCharsets.UTF_8);
  }

  // -------------------- Bounded Concurrent RSS Enrichment --------------------

  private static final class RssItem {
    String id;
    String title;
    String author;
    String cid;
    long ts;
  }

  @CobaltJavaScriptInterface
  public synchronized long startRssFetch(final String channelIdsCsv) {
    final long jobId = mRssJobSeq.incrementAndGet();
    mActiveRssJobId = jobId;
    mRssResult = "";
    Thread t =
        new Thread(
            () -> {
              String json = "{}";
              try {
                json = fetchRssMap(channelIdsCsv, jobId);
              } catch (Throwable ignored) {}
              synchronized (TzTubeBridge.this) {
                if (jobId == mActiveRssJobId) {
                  mRssResult = json;
                }
              }
            },
            "TZ-RssFetch");
    t.setDaemon(true);
    t.start();
    return jobId;
  }

  @CobaltJavaScriptInterface
  public synchronized void cancelRssFetch(long jobId) {
    if (jobId == 0 || jobId == mActiveRssJobId) {
      mActiveRssJobId = mRssJobSeq.incrementAndGet();
      mRssResult = "";
    }
  }

  @CobaltJavaScriptInterface
  public synchronized String pollRssFetch(long jobId) {
    if (jobId != mActiveRssJobId) return "{}";
    if (mRssResult == null || mRssResult.isEmpty()) return "";
    String out = mRssResult;
    mRssResult = "";
    return out;
  }

  private String fetchRssMap(String channelIdsCsv, final long jobId) {
    if (channelIdsCsv == null || channelIdsCsv.trim().isEmpty()) return "{}";
    List<String> ids = new ArrayList<>();
    for (String s : channelIdsCsv.split(",")) {
      String cid = TzTubeStore.extractChannelId(s);
      if (!cid.isEmpty() && !ids.contains(cid)) ids.add(cid);
    }
    if (ids.isEmpty()) return "{}";

    // Bounded concurrency: 3 simultaneous requests max
    ExecutorService pool = Executors.newFixedThreadPool(3);
    JSONObject byChannel = new JSONObject();
    try {
      List<Future<List<RssItem>>> futures = new ArrayList<>(ids.size());
      for (final String cid : ids) {
        futures.add(
            pool.submit(
                new Callable<List<RssItem>>() {
                  @Override
                  public List<RssItem> call() {
                    if (jobId != mActiveRssJobId) return new ArrayList<>();
                    return fetchSingleChannelRssWithRetry(cid);
                  }
                }));
      }
      for (int i = 0; i < ids.size(); i++) {
        if (jobId != mActiveRssJobId) break;
        String cid = ids.get(i);
        try {
          List<RssItem> items = futures.get(i).get(12, TimeUnit.SECONDS);
          if (items != null && !items.isEmpty()) {
            JSONArray arr = new JSONArray();
            for (RssItem it : items) {
              JSONObject o = new JSONObject();
              o.put("id", it.id);
              o.put("t", it.title);
              o.put("a", it.author);
              o.put("ts", it.ts);
              arr.put(o);
            }
            byChannel.put(cid, arr);
          }
        } catch (Throwable ignored) {}
      }
    } finally {
      pool.shutdownNow();
    }
    return byChannel.toString();
  }

  private static List<RssItem> fetchSingleChannelRssWithRetry(String cid) {
    for (int attempt = 0; attempt < 2; attempt++) {
      List<RssItem> items = fetchSingleChannelRss(cid);
      if (!items.isEmpty()) return items;
      if (attempt == 0) {
        try {
          Thread.sleep(350);
        } catch (InterruptedException ignored) {
          break;
        }
      }
    }
    return new ArrayList<>();
  }

  private static List<RssItem> fetchSingleChannelRss(String cid) {
    List<RssItem> list = new ArrayList<>(15);
    HttpURLConnection conn = null;
    try {
      URL url = new URL("https://www.youtube.com/feeds/videos.xml?channel_id=" + cid);
      conn = (HttpURLConnection) url.openConnection();
      conn.setConnectTimeout(6000);
      conn.setReadTimeout(8000);
      conn.setRequestProperty("User-Agent", "Mozilla/5.0 (compatible; TZ-TubeLite/1.0)");
      if (conn.getResponseCode() != 200) return list;

      XmlPullParserFactory factory = XmlPullParserFactory.newInstance();
      factory.setNamespaceAware(true);
      XmlPullParser xpp = factory.newPullParser();
      xpp.setInput(new BufferedInputStream(conn.getInputStream()), "UTF-8");

      String chanTitle = "";
      boolean inEntry = false;
      boolean inAuthor = false;
      RssItem cur = null;
      boolean isShort = false;
      String curTag = "";

      SimpleDateFormat fmt = new SimpleDateFormat("yyyy-MM-dd'T'HH:mm:ss", Locale.US);
      fmt.setTimeZone(TimeZone.getTimeZone("UTC"));

      int ev = xpp.getEventType();
      while (ev != XmlPullParser.END_DOCUMENT) {
        if (ev == XmlPullParser.START_TAG) {
          curTag = xpp.getName();
          if ("entry".equals(curTag)) {
            inEntry = true;
            cur = new RssItem();
            cur.cid = cid;
            isShort = false;
          } else if ("author".equals(curTag)) {
            inAuthor = true;
          } else if (inEntry && "link".equals(curTag)) {
            String href = xpp.getAttributeValue(null, "href");
            if (href != null && href.contains("/shorts/")) isShort = true;
          }
        } else if (ev == XmlPullParser.TEXT) {
          String txt = xpp.getText();
          if (txt != null) {
            txt = txt.trim();
            if (!txt.isEmpty()) {
              if (!inEntry) {
                if ("title".equals(curTag) && chanTitle.isEmpty()) chanTitle = txt;
              } else if (cur != null) {
                if ("videoId".equals(curTag)) cur.id = txt;
                else if ("title".equals(curTag) && cur.title == null) cur.title = txt;
                else if (inAuthor && "name".equals(curTag)) cur.author = txt;
                else if ("published".equals(curTag)) cur.ts = parseIsoSeconds(txt, fmt);
              }
            }
          }
        } else if (ev == XmlPullParser.END_TAG) {
          String endTag = xpp.getName();
          if ("author".equals(endTag)) {
            inAuthor = false;
          } else if ("entry".equals(endTag)) {
            if (cur != null && cur.id != null && !isShort && cur.title != null) {
              if (cur.author == null || cur.author.isEmpty()) cur.author = chanTitle;
              list.add(cur);
            }
            inEntry = false;
            cur = null;
          }
          curTag = "";
        }
        ev = xpp.next();
      }
    } catch (Throwable ignored) {
    } finally {
      if (conn != null) conn.disconnect();
    }
    return list;
  }

  private static long parseIsoSeconds(String iso, SimpleDateFormat fmt) {
    if (iso == null || iso.length() < 19) return 0L;
    try {
      Date d = fmt.parse(iso.substring(0, 19));
      return d != null ? d.getTime() / 1000L : 0L;
    } catch (Throwable ignored) {
      return 0L;
    }
  }

  // -------------------- Secure Ephemeral Local Wi-Fi Transfer Server --------------------

  @CobaltJavaScriptInterface
  public synchronized String startWifiTransfer() {
    stopWifiTransfer();
    byte[] tokBytes = new byte[16];
    mRng.nextBytes(tokBytes);
    StringBuilder hex = new StringBuilder(32);
    for (byte b : tokBytes) hex.append(String.format(Locale.US, "%02x", b));
    mSessionToken = hex.toString();
    mExpiresAtMs = System.currentTimeMillis() + DEFAULT_TIMEOUT_MS;
    mLastUploadError = "";
    mPendingImport = null;
    mPendingPreview = null;

    try {
      try {
        mServer = new ServerSocket(DEFAULT_TRANSFER_PORT);
      } catch (IOException busy) {
        mServer = new ServerSocket(0);
      }
      mServerRunning = true;
      mAcceptThread = new Thread(this::serveLoop, "TZ-WifiTransfer");
      mAcceptThread.setDaemon(true);
      mAcceptThread.start();

      final String activeToken = mSessionToken;
      mTimeoutThread =
          new Thread(
              () -> {
                try {
                  Thread.sleep(DEFAULT_TIMEOUT_MS);
                } catch (InterruptedException ignored) {
                  return;
                }
                synchronized (TzTubeBridge.this) {
                  if (mServerRunning && activeToken.equals(mSessionToken)) {
                    stopWifiTransfer();
                  }
                }
              },
              "TZ-TransferWatchdog");
      mTimeoutThread.setDaemon(true);
      mTimeoutThread.start();
    } catch (IOException e) {
      return "{\"ok\":false,\"error\":" + JSONObject.quote(e.getMessage()) + "}";
    }

    return getWifiTransferStatusJson();
  }

  @CobaltJavaScriptInterface
  public synchronized void stopWifiTransfer() {
    mServerRunning = false;
    mSessionToken = "";
    mExpiresAtMs = 0L;
    if (mTimeoutThread != null) {
      mTimeoutThread.interrupt();
      mTimeoutThread = null;
    }
    if (mServer != null) {
      try {
        mServer.close();
      } catch (IOException ignored) {}
      mServer = null;
    }
    mAcceptThread = null;
  }

  @CobaltJavaScriptInterface
  public synchronized String getWifiTransferStatusJson() {
    JSONObject o = new JSONObject();
    try {
      boolean expired = mServerRunning && System.currentTimeMillis() > mExpiresAtMs;
      if (expired) {
        stopWifiTransfer();
      }
      o.put("running", mServerRunning);
      if (mServerRunning && mServer != null) {
        String ip = getLanIp();
        int port = mServer.getLocalPort();
        o.put("url", "http://" + ip + ":" + port + "/?t=" + mSessionToken);
        o.put("ip", ip);
        o.put("port", port);
        o.put("token", mSessionToken);
        o.put("remainingSec", Math.max(0, (mExpiresAtMs - System.currentTimeMillis()) / 1000L));
      }
      o.put("existingCount", mStore.getChannelCount());
      o.put("lastError", mLastUploadError);
      if (mPendingPreview != null) {
        o.put("pendingPreview", mPendingPreview);
      }
      if (mLastAppliedAt > 0L) {
        o.put("lastAppliedAt", mLastAppliedAt);
        o.put("lastAppliedCount", mLastAppliedCount);
        o.put("lastAppliedMode", mLastAppliedMode);
      }
    } catch (Throwable ignored) {}
    return o.toString();
  }

  @CobaltJavaScriptInterface
  public synchronized String confirmPendingWifiImport(String mode) {
    if (mPendingImport == null) {
      return "{\"ok\":false,\"error\":\"No validated file uploaded yet\"}";
    }
    String res = mStore.applyImport(mode, mPendingImport, true);
    mPendingImport = null;
    mPendingPreview = null;
    stopWifiTransfer();
    return res;
  }

  @CobaltJavaScriptInterface
  public synchronized void discardPendingWifiImport() {
    mPendingImport = null;
    mPendingPreview = null;
    mLastUploadError = "";
  }

  private void serveLoop() {
    ExecutorService clientPool = Executors.newFixedThreadPool(4);
    try {
      while (mServerRunning && mServer != null) {
        try {
          final Socket s = mServer.accept();
          clientPool.submit(
              () -> {
                try (Socket autoClose = s) {
                  autoClose.setSoTimeout(15000);
                  handleTransferClient(autoClose);
                } catch (IOException ignored) {}
              });
        } catch (IOException ignored) {
          if (!mServerRunning) break;
        }
      }
    } finally {
      clientPool.shutdownNow();
    }
  }

  private void handleTransferClient(Socket s) throws IOException {
    if (!mServerRunning || System.currentTimeMillis() > mExpiresAtMs) {
      stopWifiTransfer();
      return;
    }

    InputStream in = new BufferedInputStream(s.getInputStream());
    OutputStream out = s.getOutputStream();
    String reqLine = readLine(in);
    if (reqLine == null || reqLine.isEmpty()) return;
    String[] parts = reqLine.split(" ");
    String method = parts.length > 0 ? parts[0] : "GET";
    String fullPath = parts.length > 1 ? parts[1] : "/";

    int contentLen = 0;
    String contentType = "";
    String hdrToken = "";
    boolean expectContinue = false;
    String line;
    while ((line = readLine(in)) != null && !line.isEmpty()) {
      int colon = line.indexOf(':');
      if (colon <= 0) continue;
      String key = line.substring(0, colon).trim().toLowerCase(Locale.US);
      String val = line.substring(colon + 1).trim();
      if ("content-length".equals(key)) {
        try {
          contentLen = Integer.parseInt(val);
        } catch (NumberFormatException ignored) {}
      } else if ("content-type".equals(key)) {
        contentType = val;
      } else if ("x-tz-token".equals(key)) {
        hdrToken = val;
      } else if ("expect".equals(key) && val.toLowerCase(Locale.US).contains("100-continue")) {
        expectContinue = true;
      }
    }
    if (expectContinue) {
      out.write("HTTP/1.1 100 Continue\r\n\r\n".getBytes(StandardCharsets.UTF_8));
      out.flush();
    }

    String queryToken = extractQueryParam(fullPath, "t");
    String reqToken = !hdrToken.isEmpty() ? hdrToken : queryToken;
    if (mSessionToken.isEmpty() || !mSessionToken.equals(reqToken)) {
      sendHttp(
          out,
          "403 Forbidden",
          "text/plain; charset=utf-8",
          "",
          "Invalid or expired transfer token.".getBytes(StandardCharsets.UTF_8));
      return;
    }

    String pathOnly = fullPath.contains("?") ? fullPath.substring(0, fullPath.indexOf('?')) : fullPath;

    if ("GET".equals(method) && "/export.json".equals(pathOnly)) {
      byte[] body = mStore.exportNewPipeJson().getBytes(StandardCharsets.UTF_8);
      sendHttp(
          out,
          "200 OK",
          "application/json; charset=utf-8",
          "Content-Disposition: attachment; filename=\"newpipe_subscriptions.json\"\r\n",
          body);
      return;
    }

    if ("GET".equals(method) && "/export-backup.json".equals(pathOnly)) {
      byte[] body = mStore.exportFullBackupJson().getBytes(StandardCharsets.UTF_8);
      sendHttp(
          out,
          "200 OK",
          "application/json; charset=utf-8",
          "Content-Disposition: attachment; filename=\"tztube_lite_backup.json\"\r\n",
          body);
      return;
    }

    if ("POST".equals(method) && "/upload".equals(pathOnly)) {
      if (contentLen <= 0 || contentLen > MAX_UPLOAD_BYTES) {
        sendHttp(
            out,
            "400 Bad Request",
            "application/json; charset=utf-8",
            "",
            "{\"ok\":false,\"error\":\"File empty or exceeds 16 MB limit.\"}".getBytes(StandardCharsets.UTF_8));
        return;
      }
      byte[] body = readExact(in, contentLen);
      byte[] payload = unwrapMultipartIfNeeded(contentType, body);
      try {
        TzTubeStore.ParsedImport parsed = mStore.parseImportBytes(payload);
        JSONObject preview = mStore.buildImportPreview(parsed);
        synchronized (this) {
          mPendingImport = parsed;
          mPendingPreview = preview;
          mLastUploadError = "";
        }
        sendHttp(
            out,
            "200 OK",
            "application/json; charset=utf-8",
            "",
            preview.toString().getBytes(StandardCharsets.UTF_8));
      } catch (Throwable t) {
        String err = String.valueOf(t.getMessage());
        synchronized (this) {
          mPendingImport = null;
          mPendingPreview = null;
          mLastUploadError = err;
        }
        String errJson = "{\"ok\":false,\"error\":" + JSONObject.quote(err) + "}";
        sendHttp(
            out,
            "400 Bad Request",
            "application/json; charset=utf-8",
            "",
            errJson.getBytes(StandardCharsets.UTF_8));
      }
      return;
    }

    if ("POST".equals(method) && "/confirm".equals(pathOnly)) {
      String mode = extractQueryParam(fullPath, "mode");
      if (mode == null || mode.isEmpty()) mode = "merge";
      String resJson;
      synchronized (this) {
        if (mPendingImport == null) {
          sendHttp(
              out,
              "400 Bad Request",
              "application/json; charset=utf-8",
              "",
              "{\"ok\":false,\"error\":\"No pending upload to confirm.\"}".getBytes(StandardCharsets.UTF_8));
          return;
        }
        resJson = mStore.applyImport(mode, mPendingImport, true);
        mPendingImport = null;
        mPendingPreview = null;
      }
      try {
        JSONObject jo = new JSONObject(resJson);
        if (jo.optBoolean("ok", false)) {
          mLastAppliedAt = System.currentTimeMillis();
          mLastAppliedCount = jo.optInt("totalCount", 0);
          mLastAppliedMode = jo.optString("mode", mode);
          stopWifiTransfer();
        }
      } catch (Throwable ignored) {}
      sendHttp(out, "200 OK", "application/json; charset=utf-8", "", resJson.getBytes(StandardCharsets.UTF_8));
      return;
    }

    if ("GET".equals(method) && "/".equals(pathOnly)) {
      byte[] html = buildTransferHtml(reqToken).getBytes(StandardCharsets.UTF_8);
      sendHttp(out, "200 OK", "text/html; charset=utf-8", "Cache-Control: no-store\r\n", html);
      return;
    }

    sendHttp(out, "404 Not Found", "text/plain; charset=utf-8", "", "Not found".getBytes(StandardCharsets.UTF_8));
  }

  private static byte[] readExact(InputStream in, int len) throws IOException {
    byte[] buf = new byte[len];
    int off = 0;
    while (off < len) {
      int r = in.read(buf, off, len - off);
      if (r == -1) break;
      off += r;
    }
    return off == len ? buf : Arrays.copyOf(buf, off);
  }

  private static byte[] unwrapMultipartIfNeeded(String contentType, byte[] body) {
    if (contentType == null || !contentType.toLowerCase(Locale.US).contains("multipart/form-data")) {
      return body;
    }
    int bi = contentType.indexOf("boundary=");
    if (bi < 0) return body;
    String boundary = contentType.substring(bi + 9).trim();
    if (boundary.startsWith("\"") && boundary.endsWith("\"") && boundary.length() >= 2) {
      boundary = boundary.substring(1, boundary.length() - 1);
    }
    int semi = boundary.indexOf(';');
    if (semi >= 0) boundary = boundary.substring(0, semi).trim();

    byte[] marker = ("--" + boundary).getBytes(StandardCharsets.ISO_8859_1);
    int first = indexOf(body, marker, 0);
    if (first < 0) return body;
    byte[] hdrEnd = "\r\n\r\n".getBytes(StandardCharsets.ISO_8859_1);
    int dataStart = indexOf(body, hdrEnd, first);
    if (dataStart < 0) return body;
    dataStart += 4;
    int next = indexOf(body, marker, dataStart);
    if (next < 0) return body;
    int dataEnd = next;
    if (dataEnd >= 2 && body[dataEnd - 2] == '\r' && body[dataEnd - 1] == '\n') {
      dataEnd -= 2;
    }
    return Arrays.copyOfRange(body, dataStart, Math.max(dataStart, dataEnd));
  }

  private static int indexOf(byte[] hay, byte[] needle, int from) {
    outer:
    for (int i = from; i <= hay.length - needle.length; i++) {
      for (int j = 0; j < needle.length; j++) {
        if (hay[i + j] != needle[j]) continue outer;
      }
      return i;
    }
    return -1;
  }

  private static String extractQueryParam(String url, String key) {
    int q = url.indexOf('?');
    if (q < 0) return "";
    String qs = url.substring(q + 1);
    for (String pair : qs.split("&")) {
      int eq = pair.indexOf('=');
      if (eq > 0 && key.equals(pair.substring(0, eq))) {
        return pair.substring(eq + 1);
      }
    }
    return "";
  }

  private String buildTransferHtml(String token) {
    int count = mStore.getChannelCount();
    return "<!doctype html><html><head><meta charset='utf-8'>"
        + "<meta name='viewport' content='width=device-width,initial-scale=1'>"
        + "<title>TZ-Tube Lite - Phone Sync</title>"
        + "<style>body{font-family:system-ui,sans-serif;background:#0f0f0f;color:#f1f1f1;max-width:520px;margin:20px auto;padding:16px}"
        + ".card{background:#1c1c1c;border:1px solid #2e2e2e;border-radius:12px;padding:16px;margin:14px 0}"
        + "h2{margin:0 0 8px}h3{margin:0 0 10px;font-size:16px}p{color:#bbb;font-size:14px;line-height:1.45}"
        + "input[type=file]{width:100%;margin:8px 0 12px;color:#ddd}"
        + "button,a.btn{display:inline-block;background:#cc0000;color:#fff;border:none;padding:11px 16px;border-radius:8px;font-size:15px;font-weight:600;text-decoration:none;cursor:pointer;margin-right:8px;margin-top:6px}"
        + "a.sec{background:#2a2a2a}"
        + ".ok{color:#6ee7b7}.err{color:#f87171}"
        + "</style></head><body>"
        + "<h2>TZ-Tube Lite &harr; NewPipe</h2>"
        + "<p>Curated channels on TV: <b>" + count + "</b> &bull; Session expires automatically after 5 minutes.</p>"
        + "<div class='card'><h3>Send Subscriptions to TV</h3>"
        + "<p>Select your NewPipe export (<code>newpipe_subscriptions.json</code>), NewPipe backup (<code>.zip</code> with groups), or TZ-Tube Lite backup JSON.</p>"
        + "<input type='file' id='f'>"
        + "<button id='sendBtn'>Upload &amp; Preview on TV</button>"
        + "<details style='margin-top:12px'><summary style='color:#bbb;cursor:pointer'>Or paste NewPipe JSON text directly</summary>"
        + "<textarea id='txt' rows='5' style='width:100%;margin:8px 0;background:#111;color:#eee;border:1px solid #333;border-radius:6px;padding:8px' placeholder='{\"subscriptions\":[...]}'></textarea>"
        + "<button id='sendTextBtn' class='sec'>Send Pasted JSON to TV</button></details>"
        + "<p id='status'></p>"
        + "<div id='applyBox' style='display:none;margin-top:10px'>"
        + "<button id='btnMerge'>Confirm Merge on TV</button>"
        + "<button id='btnMirror' class='sec'>Confirm Mirror on TV</button>"
        + "</div></div>"
        + "<div class='card'><h3>Export from TV</h3>"
        + "<a class='btn sec' href='/export.json?t=" + token + "'>NewPipe JSON</a>"
        + "<a class='btn sec' href='/export-backup.json?t=" + token + "'>Full Backup (with Groups)</a></div>"
        + "<script>"
        + "const f=document.getElementById('f'),txt=document.getElementById('txt'),s=document.getElementById('status'),b=document.getElementById('sendBtn'),bt=document.getElementById('sendTextBtn'),ab=document.getElementById('applyBox'),bm=document.getElementById('btnMerge'),br=document.getElementById('btnMirror');"
        + "function showPreview(j){s.className='ok';s.textContent='Validated '+j.importedCount+' channels ('+j.newCount+' new, '+j.importedGroupsCount+' groups). Click Merge below or confirm on TV!';bm.textContent='Confirm Merge (+'+j.newCount+' -> '+j.finalMergeCount+')';br.textContent='Confirm Mirror (-> '+j.finalMirrorCount+')';ab.style.display='block';}"
        + "async function doConfirm(m){s.className='';s.textContent='Applying '+m+' on TV...';try{const r=await fetch('/confirm?mode='+m+'&t=" + token + "',{method:'POST'});const j=await r.json();if(!r.ok||!j.ok){s.className='err';s.textContent='Failed: '+(j.error||'Error');return;}ab.style.display='none';s.className='ok';s.textContent='Saved! My Feed now has '+j.totalCount+' channels.';}catch(e){s.className='err';s.textContent='Confirm error: '+e;}}"
        + "bm.onclick=()=>doConfirm('merge');br.onclick=()=>doConfirm('mirror');"
        + "b.onclick=async()=>{"
        + "if(!f.files||!f.files[0]){s.className='err';s.textContent='Please choose a file first.';return;}"
        + "s.className='';s.textContent='Uploading and validating...';"
        + "try{const fd=new FormData();fd.append('file',f.files[0]);"
        + "const r=await fetch('/upload?t=" + token + "',{method:'POST',body:fd});"
        + "const j=await r.json();"
        + "if(!r.ok||!j.ok){s.className='err';s.textContent='Rejected: '+(j.error||'Invalid file');return;}"
        + "showPreview(j);"
        + "}catch(e){s.className='err';s.textContent='Upload error: '+e;}};"
        + "bt.onclick=async()=>{"
        + "const v=(txt.value||'').trim();if(!v){s.className='err';s.textContent='Paste JSON first.';return;}"
        + "s.className='';s.textContent='Sending JSON...';"
        + "try{const r=await fetch('/upload?t=" + token + "',{method:'POST',headers:{'Content-Type':'application/json'},body:v});"
        + "const j=await r.json();"
        + "if(!r.ok||!j.ok){s.className='err';s.textContent='Rejected: '+(j.error||'Invalid JSON');return;}"
        + "showPreview(j);"
        + "}catch(e){s.className='err';s.textContent='Upload error: '+e;}};"
        + "</script></body></html>";
  }

  private static void sendHttp(
      OutputStream out, String status, String ctype, String extraHdr, byte[] body) throws IOException {
    String hdr =
        "HTTP/1.1 "
            + status
            + "\r\nContent-Type: "
            + ctype
            + "\r\nContent-Length: "
            + body.length
            + "\r\nConnection: close\r\n"
            + extraHdr
            + "\r\n";
    out.write(hdr.getBytes(StandardCharsets.UTF_8));
    out.write(body);
    out.flush();
  }

  private static String readLine(InputStream in) throws IOException {
    ByteArrayOutputStream baos = new ByteArrayOutputStream();
    int b;
    while ((b = in.read()) != -1) {
      if (b == '\n') break;
      if (b != '\r') baos.write(b);
    }
    if (b == -1 && baos.size() == 0) return null;
    return baos.toString(StandardCharsets.UTF_8.name());
  }

  private static String getLanIp() {
    String fallback = null;
    try {
      Enumeration<NetworkInterface> ifaces = NetworkInterface.getNetworkInterfaces();
      while (ifaces.hasMoreElements()) {
        NetworkInterface ni = ifaces.nextElement();
        if (!ni.isUp() || ni.isLoopback()) continue;
        String ifName = ni.getName() != null ? ni.getName().toLowerCase(Locale.US) : "";
        if (ifName.startsWith("tun") || ifName.startsWith("ppp") || ifName.startsWith("dummy")) continue;
        Enumeration<InetAddress> addrs = ni.getInetAddresses();
        while (addrs.hasMoreElements()) {
          InetAddress a = addrs.nextElement();
          if (a instanceof Inet4Address && a.isSiteLocalAddress()) {
            String host = a.getHostAddress();
            if (ifName.startsWith("wlan") || ifName.startsWith("eth")) return host;
            if (fallback == null) fallback = host;
          }
        }
      }
    } catch (Throwable ignored) {}
    return fallback != null ? fallback : "127.0.0.1";
  }

  // -------------------- Storage, Cache & Device Diagnostics --------------------

  @CobaltJavaScriptInterface
  public String getDiagnosticsJson() {
    JSONObject o = new JSONObject();
    try {
      ActivityManager am = (ActivityManager) mContext.getSystemService(Context.ACTIVITY_SERVICE);
      ActivityManager.MemoryInfo mi = new ActivityManager.MemoryInfo();
      if (am != null) am.getMemoryInfo(mi);

      long httpCacheBytes = dirSize(mContext.getCacheDir()) + dirSize(mContext.getCodeCacheDir());
      long feedCacheBytes = mStore.getFeedCacheBytes();

      o.put("appVersion", "1.4.7");
      o.put("upstreamCobalt", "TizenTube Cobalt v2.0.3 (Cobalt 27.lts.10 / Chromium 138.0.7204.311)");
      o.put("model", Build.MANUFACTURER + " " + Build.MODEL);
      o.put("androidVersion", Build.VERSION.RELEASE + " (SDK " + Build.VERSION.SDK_INT + ")");
      o.put("abi", Build.SUPPORTED_ABIS.length > 0 ? Build.SUPPORTED_ABIS[0] : "unknown");
      o.put("totalRamMb", Math.round(mi.totalMem / (1024.0 * 1024.0)));
      o.put("availRamMb", Math.round(mi.availMem / (1024.0 * 1024.0)));
      o.put("lowMemory", mi.lowMemory);
      o.put("feedCacheKb", Math.round(feedCacheBytes / 1024.0));
      o.put("appCacheMb", Math.round((httpCacheBytes / (1024.0 * 1024.0)) * 10.0) / 10.0);
      o.put("channelCount", mStore.getChannelCount());
      o.put("groupCount", mStore.getGroupCount());
    } catch (Throwable ignored) {}
    return o.toString();
  }

  /**
   * Clears feed cache and Android HTTP/code cache directories ONLY.
   * Never touches `app_content_shell` (Google login/cookies/localStorage)
   * or `tztube_lite.db` subscriptions/groups/backups/watch states.
   */
  @CobaltJavaScriptInterface
  public String clearAppCache() {
    mStore.clearFeedCache();
    deleteDirContents(mContext.getCacheDir());
    deleteDirContents(mContext.getCodeCacheDir());
    return getDiagnosticsJson();
  }

  private static long dirSize(File f) {
    if (f == null || !f.exists()) return 0L;
    if (f.isFile()) return f.length();
    File[] children = f.listFiles();
    if (children == null) return 0L;
    long sum = 0L;
    for (File c : children) sum += dirSize(c);
    return sum;
  }

  private static void deleteDirContents(File dir) {
    if (dir == null || !dir.isDirectory()) return;
    File[] children = dir.listFiles();
    if (children == null) return;
    for (File c : children) {
      if (c.isDirectory()) deleteDirContents(c);
      //noinspection ResultOfMethodCallIgnored
      c.delete();
    }
  }

  // -------------------- Native Android TV Dialog Helpers --------------------

  private int dpToPx(Activity act, int dp) {
    return Math.round(
        TypedValue.applyDimension(
            TypedValue.COMPLEX_UNIT_DIP, dp, act.getResources().getDisplayMetrics()));
  }

  @CobaltJavaScriptInterface
  public boolean promptText(final String title, final String hint, final String initialValue) {
    return promptTextWithOptions(title, hint, initialValue, false);
  }

  @CobaltJavaScriptInterface
  public boolean promptTextWithOptions(
      final String title, final String hint, final String initialValue, final boolean multiline) {
    final Activity act = getForegroundActivity();
    if (act == null) {
      mPromptResult = "unavailable";
      return false;
    }
    mPromptResult = "pending";
    act.runOnUiThread(
        new Runnable() {
          @Override
          public void run() {
            try {
              if (mPromptDialog != null && mPromptDialog.isShowing()) {
                mPromptDialog.dismiss();
              }
              final EditText input = new EditText(act);
              if (multiline) {
                input.setSingleLine(false);
                input.setMaxLines(6);
                input.setInputType(
                    InputType.TYPE_CLASS_TEXT
                        | InputType.TYPE_TEXT_FLAG_MULTI_LINE
                        | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
              } else {
                input.setSingleLine(true);
                input.setInputType(
                    InputType.TYPE_CLASS_TEXT | InputType.TYPE_TEXT_FLAG_NO_SUGGESTIONS);
                input.setImeOptions(EditorInfo.IME_ACTION_DONE);
              }
              input.setHint(hint != null ? hint : "");
              if (initialValue != null && !initialValue.isEmpty()) {
                input.setText(initialValue);
                input.setSelection(initialValue.length());
              }
              input.setTextColor(Color.WHITE);
              input.setHintTextColor(0xFFAAAAAA);
              input.setTextSize(TypedValue.COMPLEX_UNIT_SP, 18f);

              LinearLayout box = new LinearLayout(act);
              box.setOrientation(LinearLayout.VERTICAL);
              int pad = dpToPx(act, 20);
              box.setPadding(pad, dpToPx(act, 12), pad, dpToPx(act, 4));
              box.addView(input);

              final AlertDialog dialog =
                  new AlertDialog.Builder(act, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                      .setTitle(title != null ? title : "Enter text")
                      .setView(box)
                      .setPositiveButton(
                          "OK",
                          new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                              mPromptResult = "submitted:" + input.getText().toString();
                            }
                          })
                      .setNegativeButton(
                          "Cancel",
                          new DialogInterface.OnClickListener() {
                            @Override
                            public void onClick(DialogInterface d, int w) {
                              mPromptResult = "cancelled";
                            }
                          })
                      .setOnCancelListener(
                          new DialogInterface.OnCancelListener() {
                            @Override
                            public void onCancel(DialogInterface d) {
                              if ("pending".equals(mPromptResult)) {
                                mPromptResult = "cancelled";
                              }
                            }
                          })
                      .create();

              if (!multiline) {
                input.setOnEditorActionListener(
                    new TextView.OnEditorActionListener() {
                      @Override
                      public boolean onEditorAction(TextView v, int actionId, KeyEvent event) {
                        if (actionId == EditorInfo.IME_ACTION_DONE
                            || actionId == EditorInfo.IME_NULL
                            || (event != null
                                && event.getKeyCode() == KeyEvent.KEYCODE_ENTER
                                && event.getAction() == KeyEvent.ACTION_UP)) {
                          mPromptResult = "submitted:" + input.getText().toString();
                          dialog.dismiss();
                          return true;
                        }
                        return false;
                      }
                    });
              }

              mPromptDialog = dialog;
              dialog.show();
              input.requestFocus();
            } catch (Throwable t) {
              Log.w(TAG, "promptText dialog failed", t);
              mPromptResult = "unavailable";
            }
          }
        });
    return true;
  }

  @CobaltJavaScriptInterface
  public String pollPromptResult() {
    String res = mPromptResult;
    if (!"pending".equals(res) && !"idle".equals(res)) {
      mPromptResult = "idle";
    }
    return res;
  }

  @CobaltJavaScriptInterface
  public void dismissPrompt() {
    final Activity act = getForegroundActivity();
    if (act == null) return;
    act.runOnUiThread(
        new Runnable() {
          @Override
          public void run() {
            if (mPromptDialog != null && mPromptDialog.isShowing()) {
              mPromptDialog.dismiss();
            }
            mPromptDialog = null;
          }
        });
  }

  @CobaltJavaScriptInterface
  public boolean showQrDialog(
      final String matrixBits, final int size, final String url, final String title) {
    final Activity act = getForegroundActivity();
    if (act == null || matrixBits == null || size <= 0 || matrixBits.length() < size * size) {
      return false;
    }
    act.runOnUiThread(
        new Runnable() {
          @Override
          public void run() {
            try {
              if (mQrDialog != null && mQrDialog.isShowing()) {
                mQrDialog.dismiss();
              }
              int quiet = 4;
              int fullSize = size + quiet * 2;
              Bitmap raw = Bitmap.createBitmap(fullSize, fullSize, Bitmap.Config.ARGB_8888);
              raw.eraseColor(Color.WHITE);
              for (int r = 0; r < size; r++) {
                int rowOff = r * size;
                for (int c = 0; c < size; c++) {
                  if (matrixBits.charAt(rowOff + c) == '1') {
                    raw.setPixel(c + quiet, r + quiet, Color.BLACK);
                  }
                }
              }
              int displayPx = dpToPx(act, 240);
              Bitmap scaled = Bitmap.createScaledBitmap(raw, displayPx, displayPx, false);
              if (scaled != raw) raw.recycle();

              LinearLayout layout = new LinearLayout(act);
              layout.setOrientation(LinearLayout.VERTICAL);
              layout.setGravity(Gravity.CENTER_HORIZONTAL);
              int pad = dpToPx(act, 20);
              layout.setPadding(pad, dpToPx(act, 14), pad, dpToPx(act, 8));

              ImageView qrView = new ImageView(act);
              qrView.setImageBitmap(scaled);
              LinearLayout.LayoutParams qrLp =
                  new LinearLayout.LayoutParams(displayPx, displayPx);
              qrLp.bottomMargin = dpToPx(act, 14);
              layout.addView(qrView, qrLp);

              TextView urlView = new TextView(act);
              urlView.setText(url != null ? url : "");
              urlView.setTextColor(Color.WHITE);
              urlView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 16f);
              urlView.setGravity(Gravity.CENTER_HORIZONTAL);
              layout.addView(urlView);

              TextView hintView = new TextView(act);
              hintView.setText("Scan with your phone on the same Wi-Fi, upload NewPipe JSON/ZIP.");
              hintView.setTextColor(0xFFCCCCCC);
              hintView.setTextSize(TypedValue.COMPLEX_UNIT_SP, 14f);
              hintView.setGravity(Gravity.CENTER_HORIZONTAL);
              LinearLayout.LayoutParams hintLp =
                  new LinearLayout.LayoutParams(
                      LinearLayout.LayoutParams.MATCH_PARENT,
                      LinearLayout.LayoutParams.WRAP_CONTENT);
              hintLp.topMargin = dpToPx(act, 8);
              layout.addView(hintView, hintLp);

              AlertDialog dialog =
                  new AlertDialog.Builder(act, android.R.style.Theme_DeviceDefault_Dialog_Alert)
                      .setTitle(title != null && !title.isEmpty() ? title : "Scan QR on Phone")
                      .setView(layout)
                      .setPositiveButton("Close", null)
                      .create();
              mQrDialog = dialog;
              dialog.show();
            } catch (Throwable t) {
              Log.w(TAG, "showQrDialog failed", t);
            }
          }
        });
    return true;
  }

  @CobaltJavaScriptInterface
  public void dismissQrDialog() {
    final Activity act = getForegroundActivity();
    if (act == null) return;
    act.runOnUiThread(
        new Runnable() {
          @Override
          public void run() {
            if (mQrDialog != null && mQrDialog.isShowing()) {
              mQrDialog.dismiss();
            }
            mQrDialog = null;
          }
        });
  }

  // -------------------- Storage Access Framework File Picker --------------------

  @SuppressWarnings("deprecation")
  public static final class FilePickerFragment extends Fragment {
    static TzTubeBridge sHostBridge;

    @Override
    public void onActivityResult(int requestCode, int resultCode, Intent data) {
      super.onActivityResult(requestCode, resultCode, data);
      TzTubeBridge host = sHostBridge;
      if (host != null && requestCode == 40921) {
        host.handlePickedUriResult(resultCode == Activity.RESULT_OK && data != null ? data.getData() : null);
      }
      try {
        getFragmentManager().beginTransaction().remove(this).commitAllowingStateLoss();
      } catch (Throwable ignored) {}
    }
  }

  private void handlePickedUriResult(final Uri uri) {
    if (uri == null) {
      mPickResult = "cancelled";
      return;
    }
    Thread t =
        new Thread(
            () -> {
              try (InputStream is = mContext.getContentResolver().openInputStream(uri)) {
                if (is == null) {
                  mPickResult = "error:Cannot read selected file";
                  return;
                }
                ByteArrayOutputStream baos = new ByteArrayOutputStream();
                byte[] buf = new byte[8192];
                int total = 0;
                int n;
                while ((n = is.read(buf)) != -1) {
                  total += n;
                  if (total > MAX_UPLOAD_BYTES) {
                    mPickResult = "error:File exceeds 16 MB limit";
                    return;
                  }
                  baos.write(buf, 0, n);
                }
                TzTubeStore.ParsedImport parsed = mStore.parseImportBytes(baos.toByteArray());
                JSONObject preview = mStore.buildImportPreview(parsed);
                mPickedImport = parsed;
                mPickResult = "preview:" + preview.toString();
              } catch (Throwable err) {
                mPickedImport = null;
                mPickResult = "error:" + String.valueOf(err.getMessage());
              }
            },
            "TZ-SafImport");
    t.setDaemon(true);
    t.start();
  }

  @CobaltJavaScriptInterface
  @SuppressWarnings("deprecation")
  public boolean pickImportFile() {
    final Activity act = getForegroundActivity();
    if (act == null) {
      mPickResult = "no_picker";
      return false;
    }
    mPickResult = "pending";
    mPickedImport = null;
    act.runOnUiThread(
        new Runnable() {
          @Override
          public void run() {
            try {
              FilePickerFragment.sHostBridge = TzTubeBridge.this;
              FragmentManager fm = act.getFragmentManager();
              Fragment existing = fm.findFragmentByTag("tz_saf_picker");
              if (existing != null) {
                fm.beginTransaction().remove(existing).commitAllowingStateLoss();
              }
              FilePickerFragment frag = new FilePickerFragment();
              fm.beginTransaction().add(frag, "tz_saf_picker").commitNow();
              Intent intent = new Intent(Intent.ACTION_OPEN_DOCUMENT);
              intent.addCategory(Intent.CATEGORY_OPENABLE);
              intent.setType("*/*");
              frag.startActivityForResult(intent, 40921);
            } catch (ActivityNotFoundException anf) {
              mPickResult = "no_picker";
            } catch (Throwable t) {
              Log.w(TAG, "pickImportFile failed", t);
              mPickResult = "no_picker";
            }
          }
        });
    return true;
  }

  @CobaltJavaScriptInterface
  public String pollFilePickResult() {
    String res = mPickResult;
    if (!"pending".equals(res) && !"idle".equals(res)) {
      mPickResult = "idle";
    }
    return res;
  }

  @CobaltJavaScriptInterface
  public synchronized String confirmPickedImport(String mode) {
    if (mPickedImport == null) {
      return "{\"ok\":false,\"error\":\"No file selected yet\"}";
    }
    String res = mStore.applyImport(mode, mPickedImport, true);
    mPickedImport = null;
    return res;
  }
}

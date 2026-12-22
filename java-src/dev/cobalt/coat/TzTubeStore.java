package dev.cobalt.coat;

import android.content.ContentValues;
import android.content.Context;
import android.content.SharedPreferences;
import android.database.Cursor;
import android.database.sqlite.SQLiteDatabase;
import android.database.sqlite.SQLiteOpenHelper;
import android.util.Base64;
import java.io.ByteArrayInputStream;
import java.io.ByteArrayOutputStream;
import java.io.File;
import java.io.FileOutputStream;
import java.io.InputStream;
import java.nio.charset.StandardCharsets;
import java.util.ArrayList;
import java.util.Collections;
import java.util.HashMap;
import java.util.HashSet;
import java.util.LinkedHashMap;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Set;
import java.util.regex.Matcher;
import java.util.regex.Pattern;
import java.util.zip.ZipEntry;
import java.util.zip.ZipInputStream;
import org.json.JSONArray;
import org.json.JSONObject;

/**
 * Shared SQLite store for TZ-Tube Lite across all Google profiles:
 * - Curated channels, custom groups, and automatic pre-mirror backups (shared)
 * - Profile-specific watched status & playback progress (`profile_watch_state`)
 * - Bounded feed cache (`feed_cache`) safely clearable without losing data
 * - Transactional NewPipe JSON & backup.zip (channels + feed_group) importer
 */
public class TzTubeStore extends SQLiteOpenHelper {
  private static final String DB_NAME = "tztube_lite.db";
  private static final int DB_VERSION = 1;
  private static final int MAX_CACHE_CHANNELS = 150;
  private static final int MAX_BACKUPS = 8;
  private static final int MAX_ZIP_DB_BYTES = 32 * 1024 * 1024;

  private static final Pattern CHANNEL_ID_PATTERN = Pattern.compile("(UC[A-Za-z0-9_-]{20,26})");

  private final Context mContext;

  public TzTubeStore(Context context) {
    super(context.getApplicationContext(), DB_NAME, null, DB_VERSION);
    mContext = context.getApplicationContext();
  }

  @Override
  public void onCreate(SQLiteDatabase db) {
    db.execSQL(
        "CREATE TABLE IF NOT EXISTS channels ("
            + "channel_id TEXT PRIMARY KEY, "
            + "name TEXT NOT NULL, "
            + "url TEXT NOT NULL, "
            + "added_at INTEGER NOT NULL)");
    db.execSQL(
        "CREATE TABLE IF NOT EXISTS groups ("
            + "group_id TEXT PRIMARY KEY, "
            + "name TEXT NOT NULL, "
            + "sort_order INTEGER NOT NULL DEFAULT 0, "
            + "created_at INTEGER NOT NULL)");
    db.execSQL(
        "CREATE TABLE IF NOT EXISTS channel_groups ("
            + "channel_id TEXT NOT NULL, "
            + "group_id TEXT NOT NULL, "
            + "PRIMARY KEY(channel_id, group_id))");
    db.execSQL(
        "CREATE TABLE IF NOT EXISTS profile_watch_state ("
            + "profile_key TEXT NOT NULL, "
            + "video_id TEXT NOT NULL, "
            + "progress_sec INTEGER NOT NULL DEFAULT 0, "
            + "duration_sec INTEGER NOT NULL DEFAULT 0, "
            + "completed INTEGER NOT NULL DEFAULT 0, "
            + "updated_at INTEGER NOT NULL, "
            + "PRIMARY KEY(profile_key, video_id))");
    db.execSQL(
        "CREATE TABLE IF NOT EXISTS feed_cache ("
            + "channel_id TEXT PRIMARY KEY, "
            + "fetched_at INTEGER NOT NULL, "
            + "payload_json TEXT NOT NULL)");
    db.execSQL(
        "CREATE TABLE IF NOT EXISTS backups ("
            + "backup_id INTEGER PRIMARY KEY AUTOINCREMENT, "
            + "reason TEXT NOT NULL, "
            + "created_at INTEGER NOT NULL, "
            + "payload_json TEXT NOT NULL)");
  }

  @Override
  public void onUpgrade(SQLiteDatabase db, int oldVersion, int newVersion) {}

  public static String extractChannelId(String raw) {
    if (raw == null) return "";
    String trimmed = raw.trim();
    if (trimmed.isEmpty()) return "";
    Matcher m = CHANNEL_ID_PATTERN.matcher(trimmed);
    if (m.find()) {
      return m.group(1);
    }
    return "";
  }

  public static String canonicalChannelUrl(String channelId, String fallbackUrl) {
    if (channelId != null && !channelId.isEmpty()) {
      return "https://www.youtube.com/channel/" + channelId;
    }
    return fallbackUrl != null ? fallbackUrl.trim() : "";
  }

  private void seedDefaultGroupedChannelsIfEmpty() {
    try {
      SharedPreferences prefs = mContext.getSharedPreferences("tztube_prefs", Context.MODE_PRIVATE);
      if (prefs.getBoolean("default_seeded_v1", false)) return;
      SQLiteDatabase db = getReadableDatabase();
      long chCount = 0;
      long grpCount = 0;
      try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM channels", null)) {
        if (c.moveToFirst()) chCount = c.getLong(0);
      }
      try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM groups", null)) {
        if (c.moveToFirst()) grpCount = c.getLong(0);
      }
      if (chCount == 0 && grpCount == 0) {
        try (InputStream is = mContext.getAssets().open("default_backup.json");
            ByteArrayOutputStream baos = new ByteArrayOutputStream()) {
          byte[] buf = new byte[8192];
          int n;
          while ((n = is.read(buf)) != -1) baos.write(buf, 0, n);
          ParsedImport parsed = parseImportBytes(baos.toByteArray());
          applyImport("merge", parsed, false);
        }
      }
      prefs.edit().putBoolean("default_seeded_v1", true).apply();
    } catch (Throwable ignored) {}
  }

  public synchronized String getStateJson() {
    seedDefaultGroupedChannelsIfEmpty();
    SQLiteDatabase db = getReadableDatabase();
    JSONObject root = new JSONObject();
    try {
      JSONArray channelsArr = new JSONArray();
      Map<String, JSONArray> chGroupsMap = new HashMap<>();

      try (Cursor cg = db.rawQuery("SELECT channel_id, group_id FROM channel_groups", null)) {
        while (cg.moveToNext()) {
          String cid = cg.getString(0);
          String gid = cg.getString(1);
          JSONArray arr = chGroupsMap.get(cid);
          if (arr == null) {
            arr = new JSONArray();
            chGroupsMap.put(cid, arr);
          }
          arr.put(gid);
        }
      }

      try (Cursor c =
          db.rawQuery(
              "SELECT channel_id, name, url, added_at FROM channels ORDER BY added_at DESC, name COLLATE NOCASE ASC",
              null)) {
        while (c.moveToNext()) {
          String cid = c.getString(0);
          JSONObject o = new JSONObject();
          o.put("id", cid);
          o.put("name", c.getString(1));
          o.put("url", c.getString(2));
          o.put("addedAt", c.getLong(3));
          o.put("groups", chGroupsMap.containsKey(cid) ? chGroupsMap.get(cid) : new JSONArray());
          channelsArr.put(o);
        }
      }

      JSONArray groupsArr = new JSONArray();
      try (Cursor g =
          db.rawQuery(
              "SELECT group_id, name, sort_order, created_at FROM groups ORDER BY sort_order ASC, name COLLATE NOCASE ASC",
              null)) {
        while (g.moveToNext()) {
          JSONObject o = new JSONObject();
          o.put("id", g.getString(0));
          o.put("name", g.getString(1));
          o.put("sortOrder", g.getInt(2));
          o.put("createdAt", g.getLong(3));
          groupsArr.put(o);
        }
      }

      root.put("channels", channelsArr);
      root.put("groups", groupsArr);
    } catch (Throwable ignored) {}
    return root.toString();
  }

  public synchronized int getChannelCount() {
    SQLiteDatabase db = getReadableDatabase();
    try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM channels", null)) {
      if (c.moveToFirst()) return c.getInt(0);
    } catch (Throwable ignored) {}
    return 0;
  }

  public synchronized int getGroupCount() {
    SQLiteDatabase db = getReadableDatabase();
    try (Cursor c = db.rawQuery("SELECT COUNT(*) FROM groups", null)) {
      if (c.moveToFirst()) return c.getInt(0);
    } catch (Throwable ignored) {}
    return 0;
  }

  public synchronized boolean addChannel(String idOrUrl, String name) {
    String cid = extractChannelId(idOrUrl);
    if (cid.isEmpty()) return false;
    String cleanName = (name == null || name.trim().isEmpty()) ? cid : name.trim();
    String url = canonicalChannelUrl(cid, idOrUrl);
    SQLiteDatabase db = getWritableDatabase();
    ContentValues cv = new ContentValues();
    cv.put("channel_id", cid);
    cv.put("name", cleanName);
    cv.put("url", url);
    cv.put("added_at", System.currentTimeMillis());
    long res = db.insertWithOnConflict("channels", null, cv, SQLiteDatabase.CONFLICT_IGNORE);
    if (res == -1) {
      // Update display name if it previously only held the channel ID
      ContentValues upd = new ContentValues();
      upd.put("name", cleanName);
      db.update("channels", upd, "channel_id=? AND name=?", new String[] {cid, cid});
      return false;
    }
    return true;
  }

  public synchronized boolean removeChannel(String channelId) {
    String cid = extractChannelId(channelId);
    if (cid.isEmpty()) return false;
    SQLiteDatabase db = getWritableDatabase();
    db.beginTransaction();
    try {
      int rows = db.delete("channels", "channel_id=?", new String[] {cid});
      db.delete("channel_groups", "channel_id=?", new String[] {cid});
      db.delete("feed_cache", "channel_id=?", new String[] {cid});
      db.setTransactionSuccessful();
      return rows > 0;
    } finally {
      db.endTransaction();
    }
  }

  public synchronized String createGroup(String name) {
    if (name == null) return "";
    String clean = name.trim();
    if (clean.isEmpty()) return "";
    SQLiteDatabase db = getWritableDatabase();
    try (Cursor c =
        db.rawQuery("SELECT group_id FROM groups WHERE LOWER(name)=LOWER(?)", new String[] {clean})) {
      if (c.moveToFirst()) return c.getString(0);
    }
    String gid = "grp_" + Long.toHexString(System.currentTimeMillis()) + "_" + Integer.toHexString(clean.hashCode());
    int nextOrder = 0;
    try (Cursor c = db.rawQuery("SELECT COALESCE(MAX(sort_order), 0) + 1 FROM groups", null)) {
      if (c.moveToFirst()) nextOrder = c.getInt(0);
    }
    ContentValues cv = new ContentValues();
    cv.put("group_id", gid);
    cv.put("name", clean);
    cv.put("sort_order", nextOrder);
    cv.put("created_at", System.currentTimeMillis());
    db.insert("groups", null, cv);
    return gid;
  }

  public synchronized boolean renameGroup(String groupId, String newName) {
    if (groupId == null || newName == null) return false;
    String clean = newName.trim();
    if (clean.isEmpty()) return false;
    ContentValues cv = new ContentValues();
    cv.put("name", clean);
    return getWritableDatabase().update("groups", cv, "group_id=?", new String[] {groupId}) > 0;
  }

  public synchronized boolean deleteGroup(String groupId) {
    if (groupId == null || groupId.isEmpty()) return false;
    SQLiteDatabase db = getWritableDatabase();
    db.beginTransaction();
    try {
      int rows = db.delete("groups", "group_id=?", new String[] {groupId});
      db.delete("channel_groups", "group_id=?", new String[] {groupId});
      db.setTransactionSuccessful();
      return rows > 0;
    } finally {
      db.endTransaction();
    }
  }

  public synchronized void setChannelGroups(String channelId, List<String> groupIds) {
    String cid = extractChannelId(channelId);
    if (cid.isEmpty()) return;
    SQLiteDatabase db = getWritableDatabase();
    db.beginTransaction();
    try {
      db.delete("channel_groups", "channel_id=?", new String[] {cid});
      if (groupIds != null) {
        for (String gid : groupIds) {
          if (gid == null || gid.trim().isEmpty()) continue;
          ContentValues cv = new ContentValues();
          cv.put("channel_id", cid);
          cv.put("group_id", gid.trim());
          db.insertWithOnConflict("channel_groups", null, cv, SQLiteDatabase.CONFLICT_IGNORE);
        }
      }
      db.setTransactionSuccessful();
    } finally {
      db.endTransaction();
    }
  }

  public synchronized String getWatchStatesJson(String profileKey) {
    String key = (profileKey == null || profileKey.isEmpty()) ? "default" : profileKey;
    JSONObject out = new JSONObject();
    try (Cursor c =
        getReadableDatabase()
            .rawQuery(
                "SELECT video_id, progress_sec, duration_sec, completed, updated_at "
                    + "FROM profile_watch_state WHERE profile_key=? ORDER BY updated_at DESC LIMIT 2000",
                new String[] {key})) {
      while (c.moveToNext()) {
        JSONObject item = new JSONObject();
        item.put("p", c.getInt(1));
        item.put("d", c.getInt(2));
        item.put("c", c.getInt(3) != 0);
        item.put("t", c.getLong(4));
        out.put(c.getString(0), item);
      }
    } catch (Throwable ignored) {}
    return out.toString();
  }

  public synchronized void setWatchState(
      String profileKey, String videoId, int progressSec, int durationSec, boolean completed) {
    if (videoId == null || videoId.isEmpty()) return;
    String key = (profileKey == null || profileKey.isEmpty()) ? "default" : profileKey;
    ContentValues cv = new ContentValues();
    cv.put("profile_key", key);
    cv.put("video_id", videoId);
    cv.put("progress_sec", Math.max(0, progressSec));
    cv.put("duration_sec", Math.max(0, durationSec));
    cv.put("completed", completed ? 1 : 0);
    cv.put("updated_at", System.currentTimeMillis());
    getWritableDatabase()
        .insertWithOnConflict("profile_watch_state", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
  }

  public synchronized String getCachedFeedJson(String channelIdsCsv) {
    JSONObject out = new JSONObject();
    if (channelIdsCsv == null || channelIdsCsv.trim().isEmpty()) return "{}";
    String[] parts = channelIdsCsv.split(",");
    List<String> ids = new ArrayList<>();
    for (String p : parts) {
      String cid = extractChannelId(p);
      if (!cid.isEmpty()) ids.add(cid);
    }
    if (ids.isEmpty()) return "{}";
    SQLiteDatabase db = getReadableDatabase();
    StringBuilder placeholders = new StringBuilder();
    for (int i = 0; i < ids.size(); i++) {
      if (i > 0) placeholders.append(',');
      placeholders.append('?');
    }
    try (Cursor c =
        db.rawQuery(
            "SELECT channel_id, fetched_at, payload_json FROM feed_cache WHERE channel_id IN ("
                + placeholders
                + ")",
            ids.toArray(new String[0]))) {
      while (c.moveToNext()) {
        JSONObject entry = new JSONObject();
        entry.put("fetchedAt", c.getLong(1));
        entry.put("payload", new JSONObject(c.getString(2)));
        out.put(c.getString(0), entry);
      }
    } catch (Throwable ignored) {}
    return out.toString();
  }

  public synchronized void putCachedFeed(String channelId, long fetchedAt, String payloadJson) {
    String cid = extractChannelId(channelId);
    if (cid.isEmpty() || payloadJson == null || payloadJson.isEmpty()) return;
    SQLiteDatabase db = getWritableDatabase();
    db.beginTransaction();
    try {
      ContentValues cv = new ContentValues();
      cv.put("channel_id", cid);
      cv.put("fetched_at", fetchedAt > 0 ? fetchedAt : System.currentTimeMillis());
      cv.put("payload_json", payloadJson);
      db.insertWithOnConflict("feed_cache", null, cv, SQLiteDatabase.CONFLICT_REPLACE);
      db.execSQL(
          "DELETE FROM feed_cache WHERE channel_id NOT IN "
              + "(SELECT channel_id FROM feed_cache ORDER BY fetched_at DESC LIMIT "
              + MAX_CACHE_CHANNELS
              + ")");
      db.setTransactionSuccessful();
    } finally {
      db.endTransaction();
    }
  }

  public synchronized void clearFeedCache() {
    getWritableDatabase().delete("feed_cache", null, null);
  }

  public synchronized long getFeedCacheBytes() {
    try (Cursor c =
        getReadableDatabase()
            .rawQuery("SELECT COALESCE(SUM(LENGTH(payload_json)), 0) FROM feed_cache", null)) {
      if (c.moveToFirst()) return c.getLong(0);
    } catch (Throwable ignored) {}
    return 0L;
  }

  public synchronized String exportNewPipeJson() {
    JSONObject root = new JSONObject();
    try {
      root.put("app_version", "0.29.3");
      root.put("app_version_int", 1017);
      JSONArray subs = new JSONArray();
      try (Cursor c =
          getReadableDatabase()
              .rawQuery("SELECT channel_id, name, url FROM channels ORDER BY name COLLATE NOCASE ASC", null)) {
        while (c.moveToNext()) {
          JSONObject s = new JSONObject();
          s.put("service_id", 0);
          s.put("url", canonicalChannelUrl(c.getString(0), c.getString(2)));
          s.put("name", c.getString(1));
          subs.put(s);
        }
      }
      root.put("subscriptions", subs);
    } catch (Throwable ignored) {}
    return root.toString();
  }

  public synchronized String exportFullBackupJson() {
    JSONObject root = new JSONObject();
    try {
      root.put("format", "tztube-lite-v1");
      root.put("app_version", "1.0.0");
      root.put("exported_at", System.currentTimeMillis());
      JSONObject state = new JSONObject(getStateJson());
      JSONArray channels = state.optJSONArray("channels");
      JSONArray subs = new JSONArray();
      if (channels != null) {
        for (int i = 0; i < channels.length(); i++) {
          JSONObject ch = channels.getJSONObject(i);
          JSONObject s = new JSONObject();
          s.put("service_id", 0);
          s.put("id", ch.getString("id"));
          s.put("url", ch.getString("url"));
          s.put("name", ch.getString("name"));
          s.put("groups", ch.optJSONArray("groups"));
          subs.put(s);
        }
      }
      root.put("subscriptions", subs);
      root.put("groups", state.optJSONArray("groups"));
    } catch (Throwable ignored) {}
    return root.toString();
  }

  public synchronized long createBackup(String reason) {
    String payload = exportFullBackupJson();
    SQLiteDatabase db = getWritableDatabase();
    db.beginTransaction();
    try {
      ContentValues cv = new ContentValues();
      cv.put("reason", reason != null ? reason : "manual");
      cv.put("created_at", System.currentTimeMillis());
      cv.put("payload_json", payload);
      long id = db.insert("backups", null, cv);
      db.execSQL(
          "DELETE FROM backups WHERE backup_id NOT IN "
              + "(SELECT backup_id FROM backups ORDER BY created_at DESC LIMIT "
              + MAX_BACKUPS
              + ")");
      db.setTransactionSuccessful();
      return id;
    } finally {
      db.endTransaction();
    }
  }

  public synchronized String listBackupsJson() {
    JSONArray arr = new JSONArray();
    try (Cursor c =
        getReadableDatabase()
            .rawQuery(
                "SELECT backup_id, reason, created_at, payload_json FROM backups ORDER BY created_at DESC",
                null)) {
      while (c.moveToNext()) {
        JSONObject item = new JSONObject();
        item.put("id", c.getLong(0));
        item.put("reason", c.getString(1));
        item.put("createdAt", c.getLong(2));
        try {
          JSONObject p = new JSONObject(c.getString(3));
          JSONArray subs = p.optJSONArray("subscriptions");
          JSONArray grps = p.optJSONArray("groups");
          item.put("channelCount", subs != null ? subs.length() : 0);
          item.put("groupCount", grps != null ? grps.length() : 0);
        } catch (Throwable ignored) {}
        arr.put(item);
      }
    } catch (Throwable ignored) {}
    return arr.toString();
  }

  public synchronized String restoreBackup(long backupId) {
    String payload = null;
    try (Cursor c =
        getReadableDatabase()
            .rawQuery("SELECT payload_json FROM backups WHERE backup_id=?", new String[] {String.valueOf(backupId)})) {
      if (c.moveToFirst()) payload = c.getString(0);
    } catch (Throwable ignored) {}
    if (payload == null) return "{\"ok\":false,\"error\":\"Backup not found\"}";
    try {
      ParsedImport parsed = parseImportBytes(payload.getBytes(StandardCharsets.UTF_8));
      return applyImport("mirror", parsed, false);
    } catch (Exception e) {
      return "{\"ok\":false,\"error\":" + JSONObject.quote(e.getMessage()) + "}";
    }
  }

  public static final class ImportedChannel {
    public String id;
    public String name;
    public String url;
    public List<String> groupNames = new ArrayList<>();
  }

  public static final class ParsedImport {
    public String sourceType; // "newpipe-json", "tztube-backup", "newpipe-zip"
    public List<ImportedChannel> channels = new ArrayList<>();
    public List<String> groupNames = new ArrayList<>();
  }

  public ParsedImport parseImportString(String raw) throws Exception {
    if (raw == null || raw.trim().isEmpty()) {
      throw new IllegalArgumentException("Empty import payload");
    }
    if (raw.startsWith("ZIPB64:")) {
      byte[] zipBytes = Base64.decode(raw.substring(7).trim(), Base64.DEFAULT);
      return parseImportBytes(zipBytes);
    }
    return parseImportBytes(raw.getBytes(StandardCharsets.UTF_8));
  }

  public ParsedImport parseImportBytes(byte[] rawBytes) throws Exception {
    if (rawBytes == null || rawBytes.length == 0) {
      throw new IllegalArgumentException("Empty file");
    }
    // Check ZIP magic ("PK\x03\x04") -> NewPipe Content/Settings backup (.zip containing newpipe.db)
    if (rawBytes.length >= 4
        && rawBytes[0] == 0x50
        && rawBytes[1] == 0x4b
        && rawBytes[2] == 0x03
        && rawBytes[3] == 0x04) {
      return parseNewPipeBackupZip(rawBytes);
    }

    String text = new String(rawBytes, StandardCharsets.UTF_8).trim();
    if (!text.isEmpty() && text.charAt(0) == '\uFEFF') {
      text = text.substring(1).trim();
    }
    if (!text.startsWith("{")) {
      throw new IllegalArgumentException("Unsupported file format (expected JSON or NewPipe .zip backup)");
    }

    JSONObject obj = new JSONObject(text);
    JSONArray subs = obj.optJSONArray("subscriptions");
    if (subs == null) {
      throw new IllegalArgumentException("Missing 'subscriptions' array in JSON");
    }

    ParsedImport parsed = new ParsedImport();
    boolean isTzBackup = "tztube-lite-v1".equals(obj.optString("format"));
    parsed.sourceType = isTzBackup ? "tztube-backup" : "newpipe-json";

    Map<String, String> groupIdToName = new LinkedHashMap<>();
    JSONArray groupsArr = obj.optJSONArray("groups");
    if (groupsArr != null) {
      for (int i = 0; i < groupsArr.length(); i++) {
        JSONObject g = groupsArr.optJSONObject(i);
        if (g == null) continue;
        String gid = g.optString("id", "").trim();
        String gname = g.optString("name", "").trim();
        if (!gname.isEmpty()) {
          if (!gid.isEmpty()) groupIdToName.put(gid, gname);
          if (!parsed.groupNames.contains(gname)) parsed.groupNames.add(gname);
        }
      }
    }

    Set<String> seenIds = new HashSet<>();
    for (int i = 0; i < subs.length(); i++) {
      JSONObject s = subs.optJSONObject(i);
      if (s == null) continue;
      if (s.has("service_id") && s.optInt("service_id", 0) != 0) {
        continue; // Ignore non-YouTube NewPipe services safely
      }
      String url = s.optString("url", "");
      String id = extractChannelId(s.optString("id", ""));
      if (id.isEmpty()) id = extractChannelId(url);
      if (id.isEmpty() || seenIds.contains(id)) continue;
      seenIds.add(id);

      ImportedChannel ch = new ImportedChannel();
      ch.id = id;
      String name = s.optString("name", "").trim();
      ch.name = name.isEmpty() ? id : name;
      ch.url = canonicalChannelUrl(id, url);

      JSONArray chGrps = s.optJSONArray("groups");
      if (chGrps != null) {
        for (int k = 0; k < chGrps.length(); k++) {
          String ref = chGrps.optString(k, "").trim();
          if (ref.isEmpty()) continue;
          String gname = groupIdToName.containsKey(ref) ? groupIdToName.get(ref) : ref;
          if (!gname.isEmpty() && !ch.groupNames.contains(gname)) {
            ch.groupNames.add(gname);
            if (!parsed.groupNames.contains(gname)) parsed.groupNames.add(gname);
          }
        }
      }
      parsed.channels.add(ch);
    }
    return parsed;
  }

  /**
   * Safely extracts ONLY `newpipe.db` from a NewPipe backup ZIP and reads ONLY
   * `subscriptions`, `feed_group`, and `feed_group_subscription_join` tables.
   * Phone watch history, streams, search history, and preferences are NEVER read.
   */
  private ParsedImport parseNewPipeBackupZip(byte[] zipBytes) throws Exception {
    byte[] dbBytes = null;
    try (ZipInputStream zis = new ZipInputStream(new ByteArrayInputStream(zipBytes))) {
      ZipEntry entry;
      while ((entry = zis.getNextEntry()) != null) {
        String name = entry.getName();
        if (name != null && !name.contains("..") && ("newpipe.db".equals(name) || name.endsWith("/newpipe.db"))) {
          ByteArrayOutputStream baos = new ByteArrayOutputStream();
          byte[] buf = new byte[8192];
          int total = 0;
          int n;
          while ((n = zis.read(buf)) != -1) {
            total += n;
            if (total > MAX_ZIP_DB_BYTES) {
              throw new IllegalArgumentException("NewPipe database exceeds size limit");
            }
            baos.write(buf, 0, n);
          }
          dbBytes = baos.toByteArray();
          break;
        }
      }
    }
    if (dbBytes == null || dbBytes.length < 100) {
      throw new IllegalArgumentException("newpipe.db not found inside NewPipe backup ZIP");
    }

    File tmpDb = File.createTempFile("np_import_", ".db", mContext.getCacheDir());
    SQLiteDatabase npDb = null;
    try {
      try (FileOutputStream fos = new FileOutputStream(tmpDb)) {
        fos.write(dbBytes);
      }
      npDb = SQLiteDatabase.openDatabase(tmpDb.getAbsolutePath(), null, SQLiteDatabase.OPEN_READONLY);

      ParsedImport parsed = new ParsedImport();
      parsed.sourceType = "newpipe-zip";

      Map<Long, String> groupIdToName = new LinkedHashMap<>();
      try (Cursor gc =
          npDb.rawQuery("SELECT uid, name FROM feed_group ORDER BY sort_order ASC, uid ASC", null)) {
        while (gc.moveToNext()) {
          long gid = gc.getLong(0);
          String gname = gc.getString(1);
          if (gname != null && !gname.trim().isEmpty()) {
            String clean = gname.trim();
            groupIdToName.put(gid, clean);
            if (!parsed.groupNames.contains(clean)) parsed.groupNames.add(clean);
          }
        }
      } catch (Throwable ignored) {}

      Map<Long, List<String>> subUidToGroups = new HashMap<>();
      try (Cursor jc =
          npDb.rawQuery("SELECT group_id, subscription_id FROM feed_group_subscription_join", null)) {
        while (jc.moveToNext()) {
          String gname = groupIdToName.get(jc.getLong(0));
          long subUid = jc.getLong(1);
          if (gname != null) {
            List<String> list = subUidToGroups.get(subUid);
            if (list == null) {
              list = new ArrayList<>();
              subUidToGroups.put(subUid, list);
            }
            if (!list.contains(gname)) list.add(gname);
          }
        }
      } catch (Throwable ignored) {}

      Set<String> seenIds = new HashSet<>();
      try (Cursor sc =
          npDb.rawQuery("SELECT uid, service_id, url, name FROM subscriptions WHERE service_id=0", null)) {
        while (sc.moveToNext()) {
          long uid = sc.getLong(0);
          String url = sc.getString(2);
          String name = sc.getString(3);
          String cid = extractChannelId(url);
          if (cid.isEmpty() || seenIds.contains(cid)) continue;
          seenIds.add(cid);

          ImportedChannel ch = new ImportedChannel();
          ch.id = cid;
          ch.name = (name != null && !name.trim().isEmpty()) ? name.trim() : cid;
          ch.url = canonicalChannelUrl(cid, url);
          List<String> grps = subUidToGroups.get(uid);
          if (grps != null) ch.groupNames.addAll(grps);
          parsed.channels.add(ch);
        }
      }
      return parsed;
    } finally {
      if (npDb != null) {
        try { npDb.close(); } catch (Throwable ignored) {}
      }
      // Always remove temporary database immediately
      //noinspection ResultOfMethodCallIgnored
      tmpDb.delete();
    }
  }

  public synchronized JSONObject buildImportPreview(ParsedImport parsed) {
    SQLiteDatabase db = getReadableDatabase();
    Map<String, String> existing = new LinkedHashMap<>();
    try (Cursor c = db.rawQuery("SELECT channel_id, name FROM channels", null)) {
      while (c.moveToNext()) existing.put(c.getString(0), c.getString(1));
    }

    Set<String> importedIds = new LinkedHashSet<>();
    int duplicateCount = 0;
    int newCount = 0;
    List<String> sampleAdded = new ArrayList<>();
    for (ImportedChannel ch : parsed.channels) {
      importedIds.add(ch.id);
      if (existing.containsKey(ch.id)) {
        duplicateCount++;
      } else {
        newCount++;
        if (sampleAdded.size() < 8) sampleAdded.add(ch.name);
      }
    }

    int removedInMirrorCount = 0;
    List<String> sampleRemoved = new ArrayList<>();
    for (Map.Entry<String, String> e : existing.entrySet()) {
      if (!importedIds.contains(e.getKey())) {
        removedInMirrorCount++;
        if (sampleRemoved.size() < 8) sampleRemoved.add(e.getValue());
      }
    }

    JSONObject preview = new JSONObject();
    try {
      preview.put("ok", true);
      preview.put("sourceType", parsed.sourceType);
      preview.put("existingCount", existing.size());
      preview.put("importedCount", parsed.channels.size());
      preview.put("newCount", newCount);
      preview.put("duplicateCount", duplicateCount);
      preview.put("removedInMirrorCount", removedInMirrorCount);
      preview.put("finalMergeCount", existing.size() + newCount);
      preview.put("finalMirrorCount", parsed.channels.size());
      preview.put("importedGroupsCount", parsed.groupNames.size());
      preview.put("groups", new JSONArray(parsed.groupNames));
      preview.put("sampleAdded", new JSONArray(sampleAdded));
      preview.put("sampleRemoved", new JSONArray(sampleRemoved));
    } catch (Throwable ignored) {}
    return preview;
  }

  public synchronized String applyImport(String mode, ParsedImport parsed, boolean autoBackupOnMirror) {
    if (parsed == null) return "{\"ok\":false,\"error\":\"No import data\"}";
    boolean isMirror = "mirror".equalsIgnoreCase(mode);
    long backupId = -1;
    if (isMirror && autoBackupOnMirror) {
      backupId = createBackup("pre-mirror");
    }

    SQLiteDatabase db = getWritableDatabase();
    db.beginTransaction();
    try {
      long now = System.currentTimeMillis();
      Map<String, String> groupNameToId = new HashMap<>();

      if (isMirror) {
        db.delete("channel_groups", null, null);
        db.delete("groups", null, null);
        db.delete("channels", null, null);
      } else {
        try (Cursor g = db.rawQuery("SELECT group_id, name FROM groups", null)) {
          while (g.moveToNext()) {
            groupNameToId.put(g.getString(1).toLowerCase(Locale.US), g.getString(0));
          }
        }
      }

      int sortIdx = 0;
      try (Cursor sc = db.rawQuery("SELECT COALESCE(MAX(sort_order), 0) FROM groups", null)) {
        if (sc.moveToFirst()) sortIdx = sc.getInt(0);
      }

      for (String gname : parsed.groupNames) {
        String key = gname.toLowerCase(Locale.US);
        if (!groupNameToId.containsKey(key)) {
          String gid = "grp_" + Long.toHexString(now) + "_" + Integer.toHexString(key.hashCode());
          ContentValues gv = new ContentValues();
          gv.put("group_id", gid);
          gv.put("name", gname);
          gv.put("sort_order", ++sortIdx);
          gv.put("created_at", now);
          db.insert("groups", null, gv);
          groupNameToId.put(key, gid);
        }
      }

      int added = 0;
      int skipped = 0;
      for (ImportedChannel ch : parsed.channels) {
        ContentValues cv = new ContentValues();
        cv.put("channel_id", ch.id);
        cv.put("name", ch.name);
        cv.put("url", ch.url);
        cv.put("added_at", now);
        long inserted = db.insertWithOnConflict("channels", null, cv, SQLiteDatabase.CONFLICT_IGNORE);
        if (inserted != -1) added++;
        else skipped++;

        for (String gname : ch.groupNames) {
          String gid = groupNameToId.get(gname.toLowerCase(Locale.US));
          if (gid != null) {
            ContentValues jv = new ContentValues();
            jv.put("channel_id", ch.id);
            jv.put("group_id", gid);
            db.insertWithOnConflict("channel_groups", null, jv, SQLiteDatabase.CONFLICT_IGNORE);
          }
        }
      }

      db.setTransactionSuccessful();
      JSONObject res = new JSONObject();
      res.put("ok", true);
      res.put("mode", isMirror ? "mirror" : "merge");
      res.put("added", added);
      res.put("skipped", skipped);
      res.put("backupId", backupId);
      db.endTransaction();
      res.put("totalCount", getChannelCount());
      return res.toString();
    } catch (Throwable t) {
      if (db.inTransaction()) db.endTransaction();
      return "{\"ok\":false,\"error\":" + JSONObject.quote(String.valueOf(t.getMessage())) + "}";
    }
  }
}

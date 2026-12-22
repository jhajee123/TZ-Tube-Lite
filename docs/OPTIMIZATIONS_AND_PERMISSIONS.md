# TZ-Tube Lite — Removed Features, Optimisations & Retained Permissions

## 1. Removed or Disabled Features (Build-Time vs Runtime Filtering)

Because YouTube TV renders its core application bundle remotely from `https://www.youtube.com/tv`, features controlled by native Android/Cobalt code are physically removed or disabled in the APK/DEX/native library, while remote YouTube TV UI surfaces are filtered via bundled `assets/u.js` (`js-src/`).

### Physically Removed / Disabled at Native, DEX, Resource & Manifest Level

| Component | Change Applied | Implementation Location |
|---|---|---|
| **Remote jsDelivr Userscript Fetch & Alert** | Disabled remote CDN fetch (`cdn.jsdelivr.net/npm/@foxreis/tizentube/...`) and reachability alert in `libchrobalt.so`; replaced with offline bundled `assets/u.js` (`128.2 KB`) injected via `TizenTubeLiteObserver`. | `tools/patch-so.js`, `java-src/dev/cobalt/coat/TizenTubeLiteObserver.java` |
| **Auto-Update APK Downloader** | `BaseStarboardBridge.installAppFromURL(String)` patched to return `false`; `REQUEST_INSTALL_PACKAGES` permission removed. | `tools/patch-smali.js`, `tools/patch-manifest.js` |
| **Picture-in-Picture (PiP)** | `CobaltPictureInPictureActivity` removed from `AndroidManifest.xml`; `supportsPictureInPicture` set to `false`. | `tools/patch-manifest.js` |
| **Non-English UI String Resources** | Filtered APK resources via `aapt2 optimize -c en --target-densities xhdpi --enable-compact-entries --shorten-resource-paths` (90+ non-English UI locales removed; multilingual titles, search, and subtitles remain unaffected). | `tools/build-apks.ps1` |
| **GMS Advertising ID (`AD_ID`) & Executor** | `AdvertisingId` constructor no longer spawns a background `SingleThreadExecutor` or queries Play Services AdId; `refresh()` and `shutdown()` no-oped; `com.google.android.gms.permission.AD_ID` removed. | `tools/patch-smali.js`, `tools/patch-manifest.js` |
| **Crashpad Handler** | Removed `libchrome_crashpad_handler.so`. | `tools/ApkRepack.java` |
| **Test Services & Perfetto Tracing** | Dropped Chromium test child services, `cobalt.ENABLE_FEATURES`, and `org.chromium.content.browser.NUM_TEST_SERVICES`. | `tools/patch-manifest.js` |
| **Debuggable & Profileable Flags** | `android:debuggable` forced to `false` and `<profileable>` dropped; `d8 --release` used for DEX compilation; `MediaCodecCapabilitiesLogger.dumpAllDecoders()` removed. | `tools/patch-manifest.js`, `tools/patch-smali.js`, `tools/build-apks.ps1` |
| **360° Spherical Video Overhead** | `ResourceOverlay.getSupportsSphericalVideos()` returns `false`. | `tools/patch-smali.js` |
| **DeArrow & Dependencies** | Excluded completely from `js-src/`. | `js-src/entry.js`, `tests/run-tests.mjs` |
| **Multi-ABI Fat APK Bloat** | Shipped separate single-ABI builds (`armeabi-v7a` vs `arm64-v8a`). | `tools/build-apks.ps1` |

### Filtered / Disabled at YouTube TV Runtime Layer (`assets/u.js`)

| Feature | How Handled | Implementation Location |
|---|---|---|
| **YouTube Shorts (All Surfaces)** | Filtered using metadata (`LOCKUP_CONTENT_TYPE_SHORT`, `TVHTML5_TILE_RENDERER_TYPE_SHORTS`, `shortsLockupViewModel`, `reelItemRenderer`, `reelWatchEndpoint`, `/shorts/`, `SHORTS` badge) — never solely by duration. | `js-src/adblock.js`, `js-src/feedExtractor.js` |
| **1440p / 4K / 8K Video Streams** | Stripped from parsed `streamingData` (>1080p height or >1920px width dropped whenever `<=1080p` streams exist) and capped inside `qualityEnforcer.js`. | `js-src/adblock.js`, `js-src/qualityEnforcer.js` |
| **Animated Thumbnail Previews** | Strips `onFocusCommand` previews, `movingThumbnailDetails`, `richThumbnail`, and `inlinePlaybackEndpoint`. | `js-src/adblock.js` |
| **Playback Speeds & Clutter** | Speeds limited to `[0.75, 1, 1.25, 1.5, 2]` paired next to `CC`; Super Thanks / Shopping / YouChat removed; `+ My Feed` added. | `js-src/config.js`, `js-src/ytUI.js`, `js-src/customUI.js`, `js-src/adblock.js` |
| **Low-RAM UI Animations & Logging** | Sets `tectonicConfig.featureSwitches` (`isLimitedMemory = true`) when `lowRamUi` is enabled; removes `LogJsConsoleMessages`. | `js-src/ui.js`, `tools/patch-smali.js` |

---

## 2. RAM, Buffer & Decoder Optimisations

1. **Cobalt & V8 1 GB Tuning**: `ResourceOverlay.getMaxVideoBufferBudget()` set to `24` MB (`0x18`); `CommandLineOverrideHelper.smali` sets `--num-raster-threads=1`, `--enable-low-end-device-mode`, `--disable-notifications`, `LimitImageDecodeCacheSize:mb/12`, and `--optimize-for-size --max-old-space-size=160`.
2. **Hardware-First MediaCodecPolicy**: Sorts hardware video decoders ahead of software decoders while preserving software fallback when no hardware decoder exists for a codec MIME.
3. **Zero Persistent Background Services**: My Feed uses 15-minute entry TTL, bounded HTTP concurrency, request cancellation on exit, and auto-terminating 5-minute Wi-Fi QR upload server.

---

## 3. Android Permissions Comparison (18 Baseline Entries -> 5 Retained)

| Permission | Baseline (`v2.0.3`) | TZ-Tube Lite (`v1.4.6`) | Rationale |
|---|---|---|---|
| `android.permission.INTERNET` | Present | **Retained** | Playback, SponsorBlock, InnerTube/RSS feeds, LAN QR sync. |
| `android.permission.ACCESS_NETWORK_STATE` | Declared twice | **Retained (deduped)** | Connectivity monitoring. |
| `android.permission.MODIFY_AUDIO_SETTINGS` | Present | **Retained** | TV audio routing & volume control. |
| `android.permission.WAKE_LOCK` | Present | **Retained** | Keeps screen awake during playback. |
| `android.permission.RECORD_AUDIO` | Present | **Retained** | YouTube TV Voice Search. |
| `ACCESS_COARSE_LOCATION`, `CAMERA`, `VIBRATE`, `WRITE_EXTERNAL_STORAGE`, `READ_EXTERNAL_STORAGE`, `GET_ACCOUNTS`, `REQUEST_INSTALL_PACKAGES`, `FOREGROUND_SERVICE`, `FOREGROUND_SERVICE_MEDIA_PLAYBACK`, `QUERY_ALL_PACKAGES`, `GET_TASKS`, `AD_ID` | Present | **Removed** | Unused on TV, superseded by Chromium OAuth / MediaStore / manual updates / disabled AdId. |

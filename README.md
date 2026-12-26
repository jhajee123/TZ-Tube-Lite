# TZ-Tube Lite (`v1.4.7`)

A lightweight modification of [TizenTube Cobalt](https://github.com/reisxd/TizenTubeCobalt) (`v2.0.3` / Cobalt `27.lts.10` / Chromium `138.0.7204.311`) tuned for **1080p Full HD, 1 GB RAM Android TVs / Google TVs**, adding a private NewPipe-compatible curated feed (**My Feed**) without modifying your Google YouTube subscriptions.

---

## Key Changes vs. Upstream TizenTube Cobalt (`v2.0.3`)

- **Side-by-side identity (`com.tztube.lite`):** Installs alongside stock TizenTube without overwriting it, with a YouTube-red TV icon/banner and release signing (`debuggable=false`).
- **Low-RAM & Playback Optimization:**
  - Caps video streams and quality selection at `1080p` (`1440p/4K/8K` stripped; automatic fallback to `720p/480p/360p`).
  - Hardware-first `MediaCodecPolicy` prioritizes hardware decoders while keeping software fallback if no HW decoder exists for a MIME type.
  - Cobalt/V8 1 GB RAM flags: `--enable-low-end-device-mode`, `--num-raster-threads=1`, `LimitImageDecodeCacheSize:mb/12`, `--optimize-for-size --max-old-space-size=160`, and `24 MB` video buffer cap.
  - Restricts selectable playback speeds to `0.75x`, `1x`, `1.25x`, `1.5x`, `2x`, rendered as a live tonal capsule pill (`1x` / `1.5x`) beside `CC` in player controls (`Super Thanks` removed).
- **Removed Bloat & Reduced Permissions (`18 -> 5`):**
  - Bundles `assets/u.js` offline inside the APK (`libchrobalt.so` CDN fetch & jsDelivr alert disabled via `tools/patch-so.js`).
  - Excludes `DeArrow`, in-app auto-updater (`installAppFromURL` returns `false`), Picture-in-Picture, `libchrome_crashpad_handler.so`, `AdvertisingId` background polling, XR/Play Services metadata, test services, and non-English Android UI locales (`aapt2 optimize -c en`).
  - Retains only 5 permissions: `INTERNET`, `ACCESS_NETWORK_STATE`, `MODIFY_AUDIO_SETTINGS`, `RECORD_AUDIO` (voice search), and `WAKE_LOCK`.
- **Clean YouTube TV Navigation:**
  - Filters YouTube Shorts across Home, Search, Subscriptions, channels, and autoplay using metadata (not duration alone), and disables animated hover thumbnail previews.
  - Sidebar ordered `Search → Home → My Feed → History → Subscriptions → Library → Settings` (removes Shorts, Gaming, Movies & TV, News, Podcasts, and Premium upsells).
- **My Feed & NewPipe Sync:**
  - Local SQLite database (`channels`, `groups`, `channel_groups`, `profile_watch_state`, `feed_cache`) shared across TV profiles with per-profile watch state and supervised/restricted account protection.
  - Native YouTube TV layout: `All → Groups → Refresh → A-Z → Channels (A–Z) → Manage & Sync`, with 7-day initial view, 15-minute cache TTL, and endless `A–Z` channel pagination.
  - Strict My Feed Autoplay keeps Next / autoplay inside the active My Feed tab/group/channel queue.
  - Supports NewPipe `.json` / `.zip` (with groups) import & export via local file or tokenized 5-minute LAN Wi-Fi QR upload server (`Merge` and transactional `Mirror` with auto-backup).

---

## Reproducible Build Instructions (Using Your Own Signing Key)

### Prerequisites
- **Windows (PowerShell 5.1+)**
- **JDK 17+** (`JAVA_HOME` set or `javac` / `java` / `keytool` on `PATH`)
- **Node.js 18+ & npm** (`js-src/package.json` uses `esbuild@^0.25.0`, integrity-locked by `js-src/package-lock.json`)
- **Android SDK** (`ANDROID_HOME` or `%LOCALAPPDATA%\Android\Sdk`) containing:
  - `build-tools` (`aapt2`, `d8`, `zipalign`, `apksigner`)
  - `platforms/android-*/android.jar` (built against API 36+)
  - `cmdline-tools` (`smali-baksmali`, `smali-dexlib2`, `smali-util`, `guava`, `jcommander` — if absent, `build-apks.ps1` downloads SHA-256-verified copies into `tools/.sdk-cache/`)
- `curl.exe` (downloads SHA-256-verified `smali-3.0.3.jar` and `antlr-runtime-3.5.3.jar` on first run)

### Step 1 — Run Source Tests (Optional, Fresh Clone)

```powershell
# JS unit & UI contract tests (runs cleanly without baseline APKs or dist/)
node tests\run-tests.mjs

# Java unit tests (MediaCodecPolicy & canonical channel ID extraction)
powershell -NoProfile -ExecutionPolicy Bypass -File tests\run-java-tests.ps1
```

### Step 2 — Add Upstream Baseline APKs
Download the unmodified **TizenTube Cobalt v2.0.3** release APKs (`commit 295b61e59a11716d0e2050a018b0ae7ac2b90c90`) from [reisxd/TizenTubeCobalt Releases](https://github.com/reisxd/TizenTubeCobalt/releases) and place them in `baseline/` (checked by SHA-256 during build):
- `baseline/cobalt-arm.apk` (`armeabi-v7a`)
- `baseline/cobalt-arm64.apk` (`arm64-v8a`)

See [baseline/README.md](baseline/README.md) and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for SHA-256 checksums, upstream `libchrobalt.so` C++/GN source commits, and GPL-3.0 Section 6 corresponding-source obligations.

### Step 3 — Configure Your Own Signing Key
Create `keystore/` (gitignored) with your own release keystore before building so future updates preserve app data:

```powershell
New-Item -ItemType Directory -Force keystore | Out-Null
keytool -genkeypair -v -keystore keystore/tztube-lite-release.jks -alias mykey -keyalg RSA -keysize 2048 -validity 10000
```

Create `keystore/keystore.properties`:

```ini
storePassword=YOUR_STORE_PASSWORD
keyPassword=YOUR_KEY_PASSWORD
keyAlias=mykey
```

*(If `keystore/` is omitted, `tools/build-apks.ps1` generates a local random developer keystore under `keystore/` on first run. Back it up privately if you plan to ship future updates.)*

### Step 4 — Build & Verify Built APKs

```powershell
# Build clean TV APKs (armeabi-v7a and arm64-v8a) into dist/
powershell -NoProfile -ExecutionPolicy Bypass -File tools\build-apks.ps1 -Arch all

# Optional: build Tablet Touch variant (arm64-v8a)
powershell -NoProfile -ExecutionPolicy Bypass -File tools\build-apks.ps1 -Arch arm64 -Tablet

# Verify bundled u.js + built APK invariants (permissions, ABIs, bundled licence notices)
node tests\verify-apk.mjs
```

Outputs are written to `dist/`:
- `TZ-Tube-Lite-v1.4.7-arm.apk` (`armeabi-v7a` — recommended for most 1 GB RAM Android TVs)
- `TZ-Tube-Lite-v1.4.7-arm64.apk` (`arm64-v8a`)
- `TZ-Tube-Lite-v1.4.7-tablet-arm64.apk` (when `-Tablet` is passed)

Every built APK bundles `assets/LICENSE`, `assets/APACHE-2.0.txt`, and `assets/THIRD_PARTY_LICENSES.md` so copyright and licence notices always travel with the binary.

---

## Side-by-Side Installation & Updates

```powershell
# Check TV CPU ABI first (if output starts with armeabi-v7a, use -arm.apk)
adb shell getprop ro.product.cpu.abilist

# Install alongside original TizenTube Cobalt
adb install dist\TZ-Tube-Lite-v1.4.7-arm.apk

# Update later without losing subscriptions or login
adb install -r dist\TZ-Tube-Lite-v1.4.7-arm.apk
```

---

## Security & Privacy Notes

- **Temporary LAN Wi-Fi HTTP Transfer (`TzTubeBridge.java`):**
  - The phone-to-TV subscription import server binds **cleartext HTTP** (`http://<lan-ip>:<port>/?t=<token>`, port `18492` with ephemeral fallback) rather than HTTPS, because self-signed LAN certificates cannot be seamlessly verified across mobile browsers on an offline/local TV.
  - **Implemented safeguards:** disabled by default; starts only on explicit user action; protected by a per-session 128-bit `SecureRandom` hex token (`x-tz-token` header or `?t=` query); expires automatically after 5 minutes and shuts down on completion or cancellation; enforces strict size caps (`1 MB` JSON, `4 MB` `.zip`) and structural NewPipe validation; exposes no Google cookies/credentials or arbitrary filesystem paths.
  - **Security limitation:** Because transport is unencrypted HTTP, passive listeners on the same Wi-Fi network could observe the session token, uploaded subscription channel list, or exported backup while the 5-minute window is open. **Use LAN transfer only on a trusted private home network**, never on public or shared untrusted Wi-Fi; alternatively use local `.json` / `.zip` file import.
- **WebView JS Bridge Scope:** `TizenTubeLiteObserver.java` attaches `window.tzBridge` only on verified `*.youtube.com` / `youtube.com` / `*.youtube-nocookie.com` hosts (`isYoutubeHost`).
- **Build Dependency Verification:** `tools/build-apks.ps1` verifies SHA-256 digests on downloaded Maven build JARs and upstream baseline APKs, and runs `npm ci` against locked `sha512` hashes in `js-src/package-lock.json`.

---

## Known Limitations

- **Minimum Android version:** Android 7.0 (`minSdkVersion = 24`); ARMv7 and ARM64 only (no x86/x86_64 builds).
- **YouTube TV web bundle dependency:** Runtime filters (`adblock.js`, `customUI.js`, `feedExtractor.js`) rely on YouTube TV's remotely served `youtube.com/tv` scripts/JSON schemas, which can change upstream.
- **Local watched state:** Watched indicators in My Feed track local playback per profile rather than querying full Google Watch History across channels.
- **Physical TV verification:** `v1.4.7` passed local automated checks and live Chrome `youtube.com/tv` DOM/D-pad checks (`CC` + `1.5x` pill); hardware `1080p60` decoding, real 1 GB TV memory usage, voice search, DIAL casting, and physical phone-to-TV LAN sync should be verified on target hardware.

---

## Credits & Licences

- **[TizenTube](https://github.com/reisxd/TizenTube)** (`@foxreis/tizentube@1.15.2`) — GNU **GPL-3.0-only**.
- **[TizenTube Cobalt](https://github.com/reisxd/TizenTubeCobalt)** (`v2.0.3`, Cobalt `27.lts.10`, Chromium `138.0.7204.311`) — **Apache-2.0** (TizenTubeCobalt extensions & Cobalt) and **BSD-3-Clause** (Chromium / ChromiumOS).
- **[NewPipe](https://github.com/TeamNewPipe/NewPipe)** (`v0.29.3`) — GNU **GPL-3.0-or-later** (subscription JSON / backup `.zip` database compatibility).
- **[SponsorBlock](https://sponsor.ajay.app/)** — **LGPL-3.0** API client protocol.

See [LICENSE](LICENSE), [APACHE-2.0.txt](APACHE-2.0.txt), and [THIRD_PARTY_LICENSES.md](THIRD_PARTY_LICENSES.md) for full licence texts and copyright notices. Because TZ-Tube Lite combines `GPL-3.0-only` code (`@foxreis/tizentube`) with `GPL-3.0-or-later` design/compatibility code (`NewPipe`), **the complete TZ-Tube Lite project and distributed APKs are licensed under GNU `GPL-3.0-only`**.

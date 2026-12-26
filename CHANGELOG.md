# TZ-Tube Lite Changelog

All builds are derived from **TizenTube Cobalt v2.0.3** (`Cobalt 27.lts.10 / Chromium 138.0.7204.311`).

## v1.4.7
- Fixed visible playback speed pill beside `CC` in live YouTube TV (`YtlrPlayerActionsContainer` `_.kU`): patched `prototype.template`, `fa`/`Da` lifecycle hooks, and `_.F.mappings` so lexical `_.L(_.kU, ...)` callers and late-loaded watch chunks (`MutationObserver` + `playing`/`canplay`/`hashchange`) are intercepted reliably beyond startup.
- Switched the injected `TZ_SPEED_SETTINGS_SHOW` button VNode to `shape: 1`, `hb: 'tonal'` (`YtButton` capsule) displaying concise `${s}x` (e.g. `1.5x`) right beside `CC` (or directly before `Settings` on videos without captions), preserving native D-pad navigation without duplicate buttons.
- Triggered immediate active container re-renders (`refreshPlayerActionsUI()`) on `videoSpeed` changes, `SET_PLAYER_SPEED`, `TOGGLE_CURRENT_CHANNEL_MYFEED`, and `/next` payloads.
- Replaced single-element playback-rate listener in `speedControl.js` with capture-phase `document` video listeners (`loadedmetadata`, `canplay`, `playing`, `play`, `ratechange`) so speed persists across replaced `<video>` elements and autoplay transitions.

## v1.4.6
- Hardened `customUI.js` and `ytUI.js` to match all player-action constructors, late-loaded chunks, `.call(this)` / subclass calls, `toggleButtonRenderer` CC icons, and `engBtn`/`settingsBtn` call-order races.
- Added fallback injection in `adblock.js` for WatchNext `transportControlsRenderer` so `+ My Feed` and `Speed` beside `CC` appear reliably even when client component wrappers are bypassed.

## v1.4.5
- Fixed mutual recursion (`JSON.parse` -> `stripShortsFromAutoplay` -> `getWatchStates` -> `JSON.parse`) when My Feed is open, dropping idle `JavaBridge` CPU back to `0%`.
- Added in-memory caching for `hasChannel` and `getWatchStates` in `feedStore.js` plus 15-minute background refresh defer/cooldown in `feedExtractor.js`.
- Placed `Refresh` tab directly below custom groups and above `A-Z` in My Feed.
- Fixed endless `A-Z` channel scrolling past 12 items (raised `continuationCursors` cap from 48 to 600, preserved continuation tokens on duplicate pages, handled `onResponseReceivedActions`, `richGridRenderer`, and `VIDEOS_TAB_PARAMS` seeding).
- Added strict My Feed Autoplay overriding WatchNext `autoplay.sets` and `PLAYER_PLAY_NEXT`.

## v1.4.4
- Updated `astScan.js` for arrow-function IIFEs in `YtlrPlayerActionsContainer`.
- Replaced Super Thanks / Shopping / YouChat transport buttons with `Speed` (`0.75x–2x`) paired adjacent to `CC`.

## v1.4.3
- Added native `A-Z` sorted channel tabs below custom groups inside My Feed with pre-indexed watch state lookups and single `getWatchStates()` reads.

## v1.4.2
- Reorganized My Feed around YouTube TV's native `tvSecondaryNavRenderer` layout (`All`, custom groups, `Manage & Sync`) and added old-build archiving in `build-apks.ps1`.

## v1.0.0 – v1.4.1
- Established standalone identity `com.tztube.lite` with YouTube-red launcher icon/banner, release signing, and manifest permission trimming (`18 -> 5` permissions).
- Disabled remote jsDelivr userscript fetching (replaced with bundled `assets/u.js`), auto-updater, DeArrow, Picture-in-Picture, crashpad, `AdvertisingId` executor, test services, and non-English Android UI locales (`aapt2 optimize -c en`).
- Enforced `1080p` max playback (`adblock.js` + `qualityEnforcer.js`), hardware-first `MediaCodecPolicy`, Cobalt 1 GB RAM tuning (`24 MB` buffer cap, 1 raster thread, `--enable-low-end-device-mode`, `12 MB` image decode cache, `160 MB` V8 cap), and `0.75x–2x` speed limits.
- Stripped YouTube Shorts (metadata-only), animated previews, and sidebar/settings clutter; added `My Feed` SQLite store, profile isolation/restriction guard, NewPipe `.json`/`.zip` import/export, temporary Wi-Fi QR upload server, paginated modals, and optional `-Tablet` touch overlay.

# TZ-Tube Lite — Upstream Update & Maintenance Guide

## Modular Architecture

- `baseline/` — Place unmodified upstream `TizenTubeCobalt v2.0.3` release APKs here (`cobalt-arm.apk`, `cobalt-arm64.apk`, SHA-256 verified, gitignored).
- `java-src/` — Native Android additions (`TzTubeBridge.java`, `TzTubeStore.java`, `TizenTubeLiteObserver.java`, `MediaCodecPolicy.java`).
- `tablet-java-src/` & `tablet-java-src-stub/` — Optional touch overlay for `-Tablet` builds.
- `js-src/` — Modular userscript source bundled into `assets/u.js` by `esbuild` (`GPL-3.0-only`).
- `res-src/` — Launcher icons & Android TV banners (regenerable via `node tools/generate-icons.mjs`).
- `tools/` — Reproducible build scripts (`build-apks.ps1`, `patch-manifest.js`, `patch-smali.js`, `patch-so.js`, `ApkRepack.java`, `generate-icons.mjs`).
- `tests/` — Source tests (`run-tests.mjs`, `run-java-tests.ps1`) and built-APK checks (`verify-apk.mjs`).

## Updating to a Newer Upstream TizenTube Cobalt Release

1. Preserve your `keystore/tztube-lite-release.jks` and `keystore/keystore.properties` in a secure offline backup so manual `-r` updates retain user data.
2. Replace `baseline/cobalt-arm.apk` and `baseline/cobalt-arm64.apk` with the new upstream `reisxd/TizenTubeCobalt` APKs and update the expected SHA-256 constants in `tools/build-apks.ps1` and `THIRD_PARTY_LICENSES.md` / `baseline/README.md`.
3. Update the upstream commit reference in `THIRD_PARTY_LICENSES.md` so Corresponding Source tracking for `libchrobalt.so` stays accurate.
4. Verify `tools/patch-smali.js`, `tools/patch-so.js`, and `tools/patch-manifest.js` match the new upstream DEX/native strings and manifest entries.
5. Rebuild and test:
   ```powershell
   node tests\run-tests.mjs
   powershell -NoProfile -ExecutionPolicy Bypass -File tests\run-java-tests.ps1
   powershell -NoProfile -ExecutionPolicy Bypass -File tools\build-apks.ps1 -Arch all
   node tests\verify-apk.mjs
   ```

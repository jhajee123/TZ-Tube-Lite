# Upstream Baseline APKs (Required Locally for Build, Not Committed)

Place the unmodified upstream **TizenTube Cobalt v2.0.3** (`io.gh.reisxd.tizentube.cobalt`, `versionCode=203`, commit `295b61e59a11716d0e2050a018b0ae7ac2b90c90`, Cobalt `27.lts.10`, Chromium `138.0.7204.311` / `LASTCHANGE f14590bbe48717072eb271d6c5ff6b7e88135a1d`) release APKs in this directory before running `tools\build-apks.ps1`:

- `baseline/cobalt-arm.apk` (`armeabi-v7a`, `80,570,825` bytes)
  - SHA-256: `72A3527F520DB3A1B414916AD96481244E451C41E272AE33344AE5E79ABB37DD`
- `baseline/cobalt-arm64.apk` (`arm64-v8a`, `153,048,724` bytes)
  - SHA-256: `4E3DF211ABB243CB06B06BA3676FE62C3D5B59BAA47C1A0050CB180B3493E539`

Download from: https://github.com/reisxd/TizenTubeCobalt/releases

`tools/build-apks.ps1` verifies both SHA-256 digests before extracting and patching `libchrobalt.so` and `classes*.dex`. Corresponding C++/GN source for `libchrobalt.so` is maintained upstream at `https://github.com/reisxd/TizenTubeCobalt` (commit `295b61e59a11716d0e2050a018b0ae7ac2b90c90`); see `THIRD_PARTY_LICENSES.md` for GPL-3.0 Section 6 obligations when distributing compiled APKs.

`baseline/*.apk` is gitignored so upstream compiled binaries are not checked into this source repository.

# Third-Party Licences, Upstream Versions & Attribution

TZ-Tube Lite (`v1.4.7`) builds upon and adapts the open-source projects listed below. All required copyright notices and full licence texts accompany both this source repository ([LICENSE](LICENSE), [APACHE-2.0.txt](APACHE-2.0.txt), `THIRD_PARTY_LICENSES.md`) and every built APK under `assets/` (`assets/LICENSE`, `assets/APACHE-2.0.txt`, `assets/THIRD_PARTY_LICENSES.md`).

> **Combined Work Licence (`GPL-3.0-only`):** Because TZ-Tube Lite incorporates `GPL-3.0-only` code/adaptations from `@foxreis/tizentube@1.15.2` together with `GPL-3.0-or-later` compatible NewPipe schema code and permissive Apache-2.0 / BSD-3-Clause components into a single application, TZ-Tube Lite as a whole is licensed under **GNU General Public License v3.0 only (`GPL-3.0-only`)**.

---

## 1. Upstream Components & Exact Source References

### A. TizenTube Userscript Concepts (`@foxreis/tizentube@1.15.2`)
- **Repository:** https://github.com/reisxd/TizenTube.git
- **Version:** `1.15.2`
- **Commit:** `f99945a84ff767bf14ad8c1146e8e3fd49a3d628`
- **Copyright:** Copyright (c) Reis Can (`reisxd`)
- **Licence:** GNU General Public License v3.0 (`GPL-3.0-only`) — full text in [LICENSE](LICENSE).
- **Used/Modified In:** `js-src/adblock.js`, `js-src/sponsorblock.js`, `js-src/config.js`, `js-src/resolveCommand.js`, `js-src/customUI.js`, `js-src/ytUI.js`, `js-src/ui.js`, `js-src/settings.js`.

### B. NewPipe (`v0.29.3`)
- **Repository:** https://github.com/TeamNewPipe/NewPipe.git
- **Version:** `v0.29.3` (`versionCode = 1017`)
- **Commit:** `22992590548ae25cb23bfd0bbc2579f418a00aca`
- **Copyright:** Copyright (c) TeamNewPipe Contributors
- **Licence:** GNU General Public License v3.0 or later (`GPL-3.0-or-later`) — full text in [LICENSE](LICENSE).
- **Used/Compatible Components:** Curated feed behaviour and subscription import/export schema compatibility (`newpipe_subscriptions.json` and `newpipe.db` SQLite tables `subscriptions`, `feed_group`, `feed_group_subscription_join` inside backup `.zip` archives) implemented in `java-src/dev/cobalt/coat/TzTubeStore.java`, `js-src/feedExtractor.js`, and `js-src/myFeedModal.js`.

### C. TizenTube Cobalt (`v2.0.3`), Cobalt (`27.lts.10`), Chromium (`138.0.7204.311`) & `libchrobalt.so`
- **Repository:** https://github.com/reisxd/TizenTubeCobalt.git
- **Release Tag / APK Version:** `v2.0.3` (`io.gh.reisxd.tizentube.cobalt`, `versionCode = 203`, git tag `9809b5aae6d820c852bc6cf7095304fb1c92f31a`)
- **Version Bump Commit:** `295b61e59a11716d0e2050a018b0ae7ac2b90c90` (`cobalt/android/BUILD.gn` `version_name = "2.0.3"`)
- **Cobalt Engine (`cobalt/version.h`):** `COBALT_VERSION "27.lts.10"` (`Apache-2.0`, Copyright 2015–2026 The Cobalt Authors; full text in [APACHE-2.0.txt](APACHE-2.0.txt))
- **Chromium Base (`chrome/VERSION` & `cobalt/LASTCHANGE.chromium`):** `138.0.7204.311` (`LASTCHANGE = f14590bbe48717072eb271d6c5ff6b7e88135a1d`, 2026; `BSD-3-Clause`, Copyright 2015 The Chromium Authors & 2006–2009 The ChromiumOS Authors)
- **TizenTube Cobalt Additions (`h5vcc_tizentube`, `DIALServer`, `DiscoveryServer`, `BaseStarboardBridge` hooks):** Copyright (c) 2026 Reis Can (`reisxd`) — **Apache License 2.0** (full text in [APACHE-2.0.txt](APACHE-2.0.txt))
- **Upstream Build Targets / Configs (`TizenTubeCobalt`):** `.github/workflows/android_27.lts.yaml`, `.github/config/android-arm.json`, `.github/config/android-arm64.json` (`//cobalt/android:cobalt_apk`, `cobalt:gn_all`).
- **Verified Baseline APKs (`libchrobalt.so` & base `classes*.dex` origin):**
  - `cobalt-arm.apk` (`armeabi-v7a`, `80,570,825` bytes): SHA-256 `72A3527F520DB3A1B414916AD96481244E451C41E272AE33344AE5E79ABB37DD`
  - `cobalt-arm64.apk` (`arm64-v8a`, `153,048,724` bytes): SHA-256 `4E3DF211ABB243CB06B06BA3676FE62C3D5B59BAA47C1A0050CB180B3493E539`
- **Binary Modification (`tools/patch-so.js`):** Replaces the embedded jsDelivr userscript URL (`https://cdn.jsdelivr.net/npm/@foxreis/tizentube/dist/userScript.js?v=` → `about:blank#`) and nulls the `"JSDelivr is not reachable"` string in `libchrobalt.so`; all compiled native code remains upstream `TizenTubeCobalt v2.0.3` (`295b61e59a11716d0e2050a018b0ae7ac2b90c90`).
- **Corresponding Source Obligation (GPL-3.0 Section 6):** Any distributor of compiled TZ-Tube Lite `.apk` binaries conveys `assets/u.js` (`GPL-3.0-only`) bundled in the same package alongside `libchrobalt.so` and `classes*.dex`, and must accompany or provide a valid offer for the **complete Corresponding Source**: both this repository (`GITHUB_PUBLIC`) and the exact upstream `reisxd/TizenTubeCobalt` C++/GN source tree at commit `295b61e59a11716d0e2050a018b0ae7ac2b90c90` (`Cobalt 27.lts.10` / `Chromium 138.0.7204.311`).

#### Verbatim Chromium & ChromiumOS Notices (`BSD-3-Clause`)

```text
// Copyright 2015 The Chromium Authors
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
//    * Redistributions of source code must retain the above copyright
// notice, this list of conditions and the following disclaimer.
//    * Redistributions in binary form must reproduce the above
// copyright notice, this list of conditions and the following disclaimer
// in the documentation and/or other materials provided with the
// distribution.
//    * Neither the name of Google LLC nor the names of its
// contributors may be used to endorse or promote products derived from
// this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

```text
// Copyright 2006-2009 The ChromiumOS Authors
//
// Redistribution and use in source and binary forms, with or without
// modification, are permitted provided that the following conditions are
// met:
//
//    * Redistributions of source code must retain the above copyright
// notice, this list of conditions and the following disclaimer.
//    * Redistributions in binary form must reproduce the above
// copyright notice, this list of conditions and the following disclaimer
// in the documentation and/or other materials provided with the
// distribution.
//    * Neither the name of Google LLC nor the names of its
// contributors may be used to endorse or promote products derived from
// this software without specific prior written permission.
//
// THIS SOFTWARE IS PROVIDED BY THE COPYRIGHT HOLDERS AND CONTRIBUTORS
// "AS IS" AND ANY EXPRESS OR IMPLIED WARRANTIES, INCLUDING, BUT NOT
// LIMITED TO, THE IMPLIED WARRANTIES OF MERCHANTABILITY AND FITNESS FOR
// A PARTICULAR PURPOSE ARE DISCLAIMED. IN NO EVENT SHALL THE COPYRIGHT
// OWNER OR CONTRIBUTORS BE LIABLE FOR ANY DIRECT, INDIRECT, INCIDENTAL,
// SPECIAL, EXEMPLARY, OR CONSEQUENTIAL DAMAGES (INCLUDING, BUT NOT
// LIMITED TO, PROCUREMENT OF SUBSTITUTE GOODS OR SERVICES; LOSS OF USE,
// DATA, OR PROFITS; OR BUSINESS INTERRUPTION) HOWEVER CAUSED AND ON ANY
// THEORY OF LIABILITY, WHETHER IN CONTRACT, STRICT LIABILITY, OR TORT
// (INCLUDING NEGLIGENCE OR OTHERWISE) ARISING IN ANY WAY OUT OF THE USE
// OF THIS SOFTWARE, EVEN IF ADVISED OF THE POSSIBILITY OF SUCH DAMAGE.
```

---

## 2. APIs & Verified Build-Time Tooling Dependencies

- **SponsorBlock API (`https://sponsor.ajay.app/`):** LGPL-3.0 client protocol (SHA-256 video ID prefix lookup).
- **esbuild (`0.25.12` via `^0.25.0`, MIT License):** Bundler only (locked with `sha512` integrity hashes in `js-src/package-lock.json`).
- **Google Android SDK (`build-tools`, `platforms/android-36+`, `cmdline-tools`):** Apache-2.0 / Android SDK License (local build environment).
- **Downloaded / Cached Build JARs (verified by SHA-256 in `tools/build-apks.ps1`):**
  - `smali-3.0.3.jar` (`BSD-3-Clause`): `CF2F6F609FB9C03AC74DB88625EDC646A4A5339197286507D112A54A3A60954A`
  - `antlr-runtime-3.5.3.jar` (`BSD-3-Clause`): `68BF9F5A33DFCB34033495C587E6236BEF4E37AA6612919F5B1E843B90669FB9`
  - `smali-baksmali-3.0.3.jar` (`BSD-3-Clause`): `FFD6F3FBBA2453440E4C04ADD42B9F903D84151B5B71F7E6BBB181D8096397A4`
  - `smali-dexlib2-3.0.3.jar` (`BSD-3-Clause`): `11CC5E7B75B23FEB65E41E28E5C225B4A77DBF7210D6CEDD4BDB3F04C1F6EA24`
  - `smali-util-3.0.3.jar` (`BSD-3-Clause`): `8078A04709F42072A240A6FE7666B71755324745C505B39F86EDEDFD9C2B90C4`
  - `guava-31.1-jre.jar` (`Apache-2.0`): `A42EDC9CAB792E39FE39BB94F3FCA655ED157FF87A8AF78E1D6BA5B07C4A00AB`
  - `jcommander-1.78.jar` (`Apache-2.0`): `7891DEBB84B5F83E9BD57593EBECE3399ABBE0FD938CF306B3534C57913B9615`

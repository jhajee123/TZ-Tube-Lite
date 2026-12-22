param(
    [ValidateSet("arm", "arm64", "all")]
    [string]$Arch = "all",
    [switch]$Tablet = $false
)

$ErrorActionPreference = "Stop"
Add-Type -AssemblyName System.IO.Compression
Add-Type -AssemblyName System.IO.Compression.FileSystem

$ToolsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $ToolsDir
$BaselineDir = Join-Path $Root "baseline"
$JavaSrc = Join-Path $Root "java-src"
$TabletJavaSrc = Join-Path $Root "tablet-java-src"
$TabletJavaStub = Join-Path $Root "tablet-java-src-stub"
$JsSrc = Join-Path $Root "js-src"
$ResSrc = Join-Path $Root "res-src"
$Work = Join-Path $Root "work"
$Tmp = Join-Path $Work "build-tmp"
$DistDir = Join-Path $Root "dist"
$OldVersionsDir = Join-Path $Root "old_versions"
$KeyDir = Join-Path $Root "keystore"
$Keystore = Join-Path $KeyDir "tztube-lite-release.jks"
$KeyProps = Join-Path $KeyDir "keystore.properties"
$SdkCacheDir = Join-Path $ToolsDir ".sdk-cache"

function Resolve-JdkTool([string]$ToolName) {
    $cmd = Get-Command $ToolName -ErrorAction SilentlyContinue
    if ($cmd) { return $cmd.Source }
    if ($env:JAVA_HOME) {
        $cand = Join-Path (Join-Path $env:JAVA_HOME "bin") $ToolName
        if (Test-Path $cand) { return $cand }
    }
    foreach ($base in @("C:\Program Files\Microsoft", "C:\Program Files\Eclipse Adoptium", "C:\Program Files\Java", "C:\Program Files")) {
        if (Test-Path $base) {
            $found = Get-ChildItem $base -Recurse -Filter $ToolName -ErrorAction SilentlyContinue | Select-Object -First 1 -ExpandProperty FullName
            if ($found) { return $found }
        }
    }
    throw "JDK tool '$ToolName' not found. Set JAVA_HOME to JDK 17+ or add it to PATH."
}

function Assert-Sha256([string]$Path, [string]$ExpectedSha256, [string]$Label) {
    if (-not (Test-Path $Path)) { throw "Missing file for SHA-256 verification ($Label): $Path" }
    $actual = (Get-FileHash -Path $Path -Algorithm SHA256).Hash.ToUpperInvariant()
    $expected = $ExpectedSha256.ToUpperInvariant()
    if ($actual -ne $expected) {
        throw "SHA-256 verification failed for $Label ($Path)`n  Expected: $expected`n  Actual:   $actual"
    }
}

function Ensure-VerifiedDownload([string]$Url, [string]$DestPath, [string]$ExpectedSha256, [string]$Label) {
    if (Test-Path $DestPath) {
        $actual = (Get-FileHash -Path $DestPath -Algorithm SHA256).Hash.ToUpperInvariant()
        if ($actual -eq $ExpectedSha256.ToUpperInvariant()) {
            return $DestPath
        }
        Write-Warning "Cached $Label failed SHA-256 check; removing and re-downloading..."
        Remove-Item -Path $DestPath -Force
    }
    New-Item -ItemType Directory -Force -Path (Split-Path -Parent $DestPath) | Out-Null
    Write-Host "Downloading $Label..."
    curl.exe --tlsv1.2 -fSL $Url -o $DestPath
    if ($LASTEXITCODE -ne 0) { throw "Failed to download $Label from $Url" }
    Assert-Sha256 -Path $DestPath -ExpectedSha256 $ExpectedSha256 -Label $Label
    Write-Host "  Verified SHA-256 for $Label"
    return $DestPath
}

$JavacExe = Resolve-JdkTool "javac.exe"
$JavaExe = Resolve-JdkTool "java.exe"
$KeytoolExe = Resolve-JdkTool "keytool.exe"

New-Item -ItemType Directory -Force -Path $Work, $DistDir, $OldVersionsDir, $KeyDir | Out-Null

# Archive older-version APKs from dist/ instead of deleting them
$BuildVersionTag = "v1.4.6"
Get-ChildItem -Path $DistDir -Filter "*.apk" -File -ErrorAction SilentlyContinue | Where-Object {
    $_.Name -notlike "*-$BuildVersionTag-*"
} | ForEach-Object {
    Move-Item -Path $_.FullName -Destination (Join-Path $OldVersionsDir $_.Name) -Force
}

$TargetArchs = if ($Arch -eq "all") { @("arm", "arm64") } else { @($Arch) }

# Locate Android SDK tools
$SdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$BuildToolsDir = (Get-ChildItem (Join-Path $SdkRoot "build-tools") -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | Select-Object -First 1).FullName
if (-not $BuildToolsDir) { throw "Android SDK build-tools not found under $SdkRoot" }
$PlatformJar = (Get-ChildItem (Join-Path $SdkRoot "platforms") -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "android.jar" } | Where-Object { Test-Path $_ } | Select-Object -First 1)
if (-not $PlatformJar) { throw "android.jar not found under $SdkRoot\platforms" }

$Aapt2 = Join-Path $BuildToolsDir "aapt2.exe"
$Zipalign = Join-Path $BuildToolsDir "zipalign.exe"
$Apksigner = Join-Path $BuildToolsDir "apksigner.bat"
$D8 = Join-Path $BuildToolsDir "d8.bat"

function Resolve-SdkOrDownloadJar([string]$SdkPattern, [string]$Url, [string]$DestName, [string]$ExpectedSha256) {
    $cmdLineDir = Join-Path $SdkRoot "cmdline-tools"
    if (Test-Path $cmdLineDir) {
        $sdkMatch = (Get-ChildItem $cmdLineDir -Recurse -Filter $SdkPattern -ErrorAction SilentlyContinue | Select-Object -First 1).FullName
        if ($sdkMatch) {
            Assert-Sha256 -Path $sdkMatch -ExpectedSha256 $ExpectedSha256 -Label $DestName
            return $sdkMatch
        }
    }
    return (Ensure-VerifiedDownload -Url $Url -DestPath (Join-Path $SdkCacheDir $DestName) -ExpectedSha256 $ExpectedSha256 -Label $DestName)
}

$SmaliJar = Ensure-VerifiedDownload `
    -Url "https://dl.google.com/android/maven2/com/android/tools/smali/smali/3.0.3/smali-3.0.3.jar" `
    -DestPath (Join-Path $ToolsDir "smali-3.0.3.jar") `
    -ExpectedSha256 "CF2F6F609FB9C03AC74DB88625EDC646A4A5339197286507D112A54A3A60954A" `
    -Label "smali-3.0.3.jar"

$AntlrJar = Ensure-VerifiedDownload `
    -Url "https://repo1.maven.org/maven2/org/antlr/antlr-runtime/3.5.3/antlr-runtime-3.5.3.jar" `
    -DestPath (Join-Path $ToolsDir "antlr-runtime-3.5.3.jar") `
    -ExpectedSha256 "68BF9F5A33DFCB34033495C587E6236BEF4E37AA6612919F5B1E843B90669FB9" `
    -Label "antlr-runtime-3.5.3.jar"

$BaksmaliJar = Resolve-SdkOrDownloadJar `
    -SdkPattern "smali-baksmali-*.jar" `
    -Url "https://dl.google.com/android/maven2/com/android/tools/smali/smali-baksmali/3.0.3/smali-baksmali-3.0.3.jar" `
    -DestName "smali-baksmali-3.0.3.jar" `
    -ExpectedSha256 "FFD6F3FBBA2453440E4C04ADD42B9F903D84151B5B71F7E6BBB181D8096397A4"

$DexlibJar = Resolve-SdkOrDownloadJar `
    -SdkPattern "smali-dexlib2-*.jar" `
    -Url "https://dl.google.com/android/maven2/com/android/tools/smali/smali-dexlib2/3.0.3/smali-dexlib2-3.0.3.jar" `
    -DestName "smali-dexlib2-3.0.3.jar" `
    -ExpectedSha256 "11CC5E7B75B23FEB65E41E28E5C225B4A77DBF7210D6CEDD4BDB3F04C1F6EA24"

$SmaliUtilJar = Resolve-SdkOrDownloadJar `
    -SdkPattern "smali-util-*.jar" `
    -Url "https://dl.google.com/android/maven2/com/android/tools/smali/smali-util/3.0.3/smali-util-3.0.3.jar" `
    -DestName "smali-util-3.0.3.jar" `
    -ExpectedSha256 "8078A04709F42072A240A6FE7666B71755324745C505B39F86EDEDFD9C2B90C4"

$GuavaJar = Resolve-SdkOrDownloadJar `
    -SdkPattern "guava-*.jar" `
    -Url "https://repo1.maven.org/maven2/com/google/guava/guava/31.1-jre/guava-31.1-jre.jar" `
    -DestName "guava-31.1-jre.jar" `
    -ExpectedSha256 "A42EDC9CAB792E39FE39BB94F3FCA655ED157FF87A8AF78E1D6BA5B07C4A00AB"

$JCommanderJar = Resolve-SdkOrDownloadJar `
    -SdkPattern "jcommander-*.jar" `
    -Url "https://repo1.maven.org/maven2/com/beust/jcommander/1.78/jcommander-1.78.jar" `
    -DestName "jcommander-1.78.jar" `
    -ExpectedSha256 "7891DEBB84B5F83E9BD57593EBECE3399ABBE0FD938CF306B3534C57913B9615"

$SmaliCp = "$SmaliJar;$BaksmaliJar;$DexlibJar;$SmaliUtilJar;$GuavaJar;$JCommanderJar;$AntlrJar"

$BaselineHashes = @{
    "arm"   = "72A3527F520DB3A1B414916AD96481244E451C41E272AE33344AE5E79ABB37DD"
    "arm64" = "4E3DF211ABB243CB06B06BA3676FE62C3D5B59BAA47C1A0050CB180B3493E539"
}

# Persistent release keystore: provide your own keystore/tztube-lite-release.jks + keystore.properties,
# or let the script generate a local developer release keystore on first run (never committed).
if (-not (Test-Path $Keystore) -or -not (Test-Path $KeyProps)) {
    $bytes = New-Object byte[] 18
    [System.Security.Cryptography.RandomNumberGenerator]::Create().GetBytes($bytes)
    $pass = [Convert]::ToBase64String($bytes).Replace('+', 'A').Replace('/', 'B').Replace('=', '')
    $alias = "tztubelite"
    Write-Host "Generating local developer release keystore at $Keystore..."
    if (Test-Path $Keystore) { Remove-Item $Keystore -Force }
    & $KeytoolExe -genkeypair -v -keystore $Keystore -storepass $pass -alias $alias -keypass $pass -keyalg RSA -keysize 2048 -validity 10000 -dname "CN=TZ-Tube Lite Developer, O=OpenSource, C=US" | Out-Null
    if ($LASTEXITCODE -ne 0) { throw "keytool failed" }
    @"
storePassword=$pass
keyPassword=$pass
keyAlias=$alias
"@ | Set-Content -Path $KeyProps -Encoding ASCII
}

$kp = @{}
Get-Content $KeyProps | ForEach-Object {
    if ($_ -match '^([^=]+)=(.+)$') { $kp[$matches[1].Trim()] = $matches[2].Trim() }
}
$StorePass = $kp["storePassword"]
$KeyPass = $kp["keyPassword"]
$KeyAlias = $kp["keyAlias"]

# 1. Bundle userscript u.js
Write-Host "[1/6] Bundling TZ-Tube Lite userscript (u.js)..."
Push-Location $JsSrc
try {
    if (-not (Test-Path "node_modules\esbuild")) {
        npm.cmd ci --no-audit --no-fund | Out-Null
        if ($LASTEXITCODE -ne 0) { throw "npm ci failed against js-src/package-lock.json" }
    }
    & ".\node_modules\.bin\esbuild.cmd" entry.js --bundle --minify --target=chrome120 --outfile="$Work\u.js"
    if ($LASTEXITCODE -ne 0) { throw "esbuild failed" }
} finally {
    Pop-Location
}
Write-Host ("  u.js size: {0} KB" -f [math]::Round((Get-Item (Join-Path $Work "u.js")).Length / 1KB, 1))

if (Test-Path $Tmp) { Remove-Item -Recurse -Force $Tmp }
New-Item -ItemType Directory -Force -Path $Tmp | Out-Null

try {
    # 2. Compile Java sources + ApkRepack
    Write-Host "[2/6] Compiling Java layer (TzTubeBridge, TzTubeStore, MediaCodecPolicy, Observer)..."
    $JavacOut = Join-Path $Tmp "javac-out"
    $StubOut = Join-Path $Tmp "stub-out"
    $D8ObsOut = Join-Path $Tmp "d8-obs"
    $SmaliObs = Join-Path $Tmp "smali-obs"
    New-Item -ItemType Directory -Force -Path $JavacOut, $StubOut, $D8ObsOut, $SmaliObs | Out-Null

    $javaFiles = (Get-ChildItem $JavaSrc -Recurse -Filter "*.java").FullName
    if ($Tablet) {
        $stubFiles = (Get-ChildItem $TabletJavaStub -Recurse -Filter "*.java").FullName
        & $JavacExe --release 17 -cp $PlatformJar -d $StubOut $stubFiles
        if ($LASTEXITCODE -ne 0) { throw "javac tablet stub failed" }
        $tabletFiles = (Get-ChildItem $TabletJavaSrc -Recurse -Filter "*.java").FullName
        & $JavacExe --release 17 -cp "$PlatformJar;$StubOut" -d $JavacOut ($javaFiles + $tabletFiles)
        if ($LASTEXITCODE -ne 0) { throw "javac tablet failed" }
    } else {
        & $JavacExe --release 17 -cp $PlatformJar -d $JavacOut $javaFiles
        if ($LASTEXITCODE -ne 0) { throw "javac failed" }
    }

    $coatClasses = (Get-ChildItem (Join-Path $JavacOut "dev\cobalt\coat") -Filter "*.class").FullName
    $mediaClasses = (Get-ChildItem (Join-Path $JavacOut "dev\cobalt\media") -Filter "MediaCodecPolicy*.class").FullName
    & $D8 --min-api 24 --output $D8ObsOut $coatClasses $mediaClasses
    if ($LASTEXITCODE -ne 0) { throw "d8 java-src failed" }
    & $JavaExe -cp $SmaliCp com.android.tools.smali.baksmali.Main d (Join-Path $D8ObsOut "classes.dex") -o $SmaliObs
    if ($LASTEXITCODE -ne 0) { throw "baksmali java-src failed" }

    & $JavacExe -d $JavacOut (Join-Path $ToolsDir "ApkRepack.java")
    if ($LASTEXITCODE -ne 0) { throw "javac ApkRepack failed" }

    $BuiltOutputs = @()
    foreach ($curArch in $TargetArchs) {
        $abiDir = if ($curArch -eq "arm64") { "arm64-v8a" } else { "armeabi-v7a" }
        $baseApk = Join-Path $BaselineDir "cobalt-$curArch.apk"
        if (-not (Test-Path $baseApk)) {
            throw "Baseline APK missing: $baseApk. Download upstream TizenTubeCobalt v2.0.3 APK into baseline/ first (see baseline/README.md)."
        }
        Assert-Sha256 -Path $baseApk -ExpectedSha256 $BaselineHashes[$curArch] -Label "baseline/cobalt-$curArch.apk"

        $ArchTmp = Join-Path $Tmp $curArch
        New-Item -ItemType Directory -Force -Path $ArchTmp | Out-Null
        Write-Host ""
        Write-Host "=== Building TZ-Tube Lite ($curArch / $abiDir) ==="

        # Step B: Apply YouTube Red icon/banner overrides then optimize resources (English-only, xhdpi)
        Write-Host "[3/6] Applying icon/banner & optimizing resources (English-only, xhdpi)..."
        $PreoptApk = Join-Path $ArchTmp "preopt.apk"
        & $JavaExe -Xmx1g -cp $JavacOut ApkRepack preopt $baseApk $PreoptApk $ResSrc
        if ($LASTEXITCODE -ne 0) { throw "ApkRepack preopt failed" }
        $OptResApk = Join-Path $ArchTmp "opt-res.apk"
        & $Aapt2 optimize -c en --target-densities xhdpi --enable-compact-entries --shorten-resource-paths -o $OptResApk $PreoptApk
        if ($LASTEXITCODE -ne 0) { throw "aapt2 optimize failed" }

        # Step C: Extract and patch AndroidManifest.xml, libchrobalt.so, and DEX
        Write-Host "[4/6] Patching manifest, native userscript hook, and DEX..."
        $ManifestBin = Join-Path $ArchTmp "AndroidManifest.bin"
        $ManifestPatched = Join-Path $ArchTmp "AndroidManifest-patched.bin"
        $SoIn = Join-Path $ArchTmp "libchrobalt.so"
        $SoOut = Join-Path $ArchTmp "libchrobalt-patched.so"
        $Dex1 = Join-Path $ArchTmp "classes.dex"
        $Dex2 = Join-Path $ArchTmp "classes2.dex"
        $Dex3 = Join-Path $ArchTmp "classes3.dex"

        $z = [System.IO.Compression.ZipFile]::OpenRead($OptResApk)
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($z.GetEntry("AndroidManifest.xml"), $ManifestBin, $true)
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($z.GetEntry("lib/$abiDir/libchrobalt.so"), $SoIn, $true)
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($z.GetEntry("classes.dex"), $Dex1, $true)
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($z.GetEntry("classes2.dex"), $Dex2, $true)
        [System.IO.Compression.ZipFileExtensions]::ExtractToFile($z.GetEntry("classes3.dex"), $Dex3, $true)
        $z.Dispose()

        node (Join-Path $ToolsDir "patch-manifest.js") $ManifestBin $ManifestPatched
        if ($LASTEXITCODE -ne 0) { throw "patch-manifest.js failed" }

        node (Join-Path $ToolsDir "patch-so.js") $SoIn $SoOut
        if ($LASTEXITCODE -ne 0) { throw "patch-so.js failed" }

        $Smali2 = Join-Path $ArchTmp "smali2"
        $Dex2Patched = Join-Path $ArchTmp "classes2-patched.dex"
        $D8Rel = Join-Path $ArchTmp "d8-rel"
        New-Item -ItemType Directory -Force -Path $D8Rel | Out-Null

        & $JavaExe -cp $SmaliCp com.android.tools.smali.baksmali.Main d $Dex2 -o $Smali2
        if ($LASTEXITCODE -ne 0) { throw "baksmali classes2 failed" }
        Copy-Item (Join-Path $SmaliObs "dev\cobalt\coat\*.smali") (Join-Path $Smali2 "dev\cobalt\coat\") -Force
        Copy-Item (Join-Path $SmaliObs "dev\cobalt\media\*.smali") (Join-Path $Smali2 "dev\cobalt\media\") -Force
        if ($Tablet) {
            node (Join-Path $ToolsDir "patch-smali.js") $Smali2 --tablet
        } else {
            node (Join-Path $ToolsDir "patch-smali.js") $Smali2
        }
        if ($LASTEXITCODE -ne 0) { throw "patch-smali.js failed" }
        & $JavaExe -cp $SmaliCp com.android.tools.smali.smali.Main a $Smali2 -o $Dex2Patched
        if ($LASTEXITCODE -ne 0) { throw "smali classes2 failed" }

        & $D8 --release --min-api 24 --output $D8Rel $Dex1 $Dex2Patched $Dex3
        if ($LASTEXITCODE -ne 0) { throw "d8 release failed" }

        # Step D: Repackage (including licence/copyright notices in assets/), zipalign, and sign clean zero-channel APK per ABI
        Write-Host "[5/6] Repackaging, zipaligning, and signing $curArch APK..."
        $OutApk = if ($Tablet) { Join-Path $DistDir "TZ-Tube-Lite-$BuildVersionTag-tablet-$curArch.apk" } else { Join-Path $DistDir "TZ-Tube-Lite-$BuildVersionTag-$curArch.apk" }
        $UnalignedApk = Join-Path $ArchTmp "unaligned.apk"
        $AlignedApk = Join-Path $ArchTmp "aligned.apk"

        & $JavaExe -Xmx2g -cp $JavacOut ApkRepack final $OptResApk $UnalignedApk false $ManifestPatched (Join-Path $D8Rel "classes.dex") (Join-Path $D8Rel "classes2.dex") (Join-Path $D8Rel "classes3.dex") $SoOut (Join-Path $Work "u.js") $abiDir "-" $Root
        if ($LASTEXITCODE -ne 0) { throw "ApkRepack final failed" }
        & $Zipalign -p -f 4 $UnalignedApk $AlignedApk
        & $Apksigner sign --v1-signing-enabled true --v2-signing-enabled true --v3-signing-enabled true --v4-signing-enabled false --ks $Keystore --ks-pass "pass:$StorePass" --ks-key-alias $KeyAlias --key-pass "pass:$KeyPass" --out $OutApk $AlignedApk
        if ($LASTEXITCODE -ne 0) { throw "apksigner failed" }

        # Step E: Verify
        Write-Host "[6/6] Verifying alignment & signature..."
        & $Zipalign -c -p 4 $OutApk
        if ($LASTEXITCODE -ne 0) { throw "zipalign check failed for $OutApk" }
        & $Apksigner verify $OutApk
        if ($LASTEXITCODE -ne 0) { throw "apksigner verify failed for $OutApk" }
        $BuiltOutputs += $OutApk
    }

    Write-Host ""
    Write-Host "BUILD SUCCEEDED!"
    foreach ($apk in $BuiltOutputs) {
        $name = Split-Path $apk -Leaf
        $bytes = (Get-Item $apk).Length
        Write-Host ("  {0,-38} {1} MB ({2} bytes)" -f ($name + ":"), ([math]::Round($bytes / 1MB, 2)), $bytes)
    }
} finally {
    if (Test-Path $Tmp) { Remove-Item -Recurse -Force $Tmp }
}

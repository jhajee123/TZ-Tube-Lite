$ErrorActionPreference = "Stop"

$TestsDir = Split-Path -Parent $MyInvocation.MyCommand.Path
$Root = Split-Path -Parent $TestsDir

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

$JavacExe = Resolve-JdkTool "javac.exe"
$JavaExe = Resolve-JdkTool "java.exe"

$SdkRoot = if ($env:ANDROID_HOME) { $env:ANDROID_HOME } elseif ($env:ANDROID_SDK_ROOT) { $env:ANDROID_SDK_ROOT } else { Join-Path $env:LOCALAPPDATA "Android\Sdk" }
$PlatformJar = (Get-ChildItem (Join-Path $SdkRoot "platforms") -Directory -ErrorAction SilentlyContinue | Sort-Object Name -Descending | ForEach-Object { Join-Path $_.FullName "android.jar" } | Where-Object { Test-Path $_ } | Select-Object -First 1)
if (-not $PlatformJar) { throw "android.jar not found under $SdkRoot\platforms" }

$TmpOut = Join-Path $env:TEMP ("tztube-lite-javatests-" + [guid]::NewGuid().ToString("N"))
New-Item -ItemType Directory -Force -Path $TmpOut | Out-Null
try {
    $javaFiles = @(Get-ChildItem (Join-Path $Root "java-src") -Recurse -Filter "*.java" | Select-Object -ExpandProperty FullName) + @((Join-Path $TestsDir "JavaTests.java"))
    & $JavacExe --release 17 -cp $PlatformJar -d $TmpOut $javaFiles
    if ($LASTEXITCODE -ne 0) { throw "javac failed for JavaTests" }
    & $JavaExe -cp "$TmpOut;$PlatformJar" JavaTests
    if ($LASTEXITCODE -ne 0) { throw "JavaTests failed" }
} finally {
    if (Test-Path $TmpOut) { Remove-Item -Recurse -Force $TmpOut }
}

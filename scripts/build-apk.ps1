param(
  [string]$ApiBaseUrl = "",
  [ValidateSet("debug", "release")]
  [string]$BuildType = "debug",
  [ValidateSet("direct", "play")]
  [string]$Flavor = "direct",
  [ValidateSet("apk", "aab")]
  [string]$Format = "apk",
  [string]$KeystoreEnvFile = ""
)

$ErrorActionPreference = "Stop"

$projectRoot = Split-Path -Parent $PSScriptRoot
Set-Location $projectRoot

function Resolve-Jdk21 {
  if ($env:JAVA_HOME -and (Test-Path (Join-Path $env:JAVA_HOME "bin\java.exe"))) {
    return $env:JAVA_HOME
  }
  $candidates = @(
    (Join-Path $env:USERPROFILE "Tools\REA\tools\jdk-21.0.12.1+1"),
    "C:\Program Files\Eclipse Adoptium\jdk-21*",
    "C:\Program Files\Java\jdk-21*"
  )
  foreach ($cand in $candidates) {
    $resolved = Get-Item $cand -ErrorAction SilentlyContinue | Select-Object -First 1
    if ($resolved -and (Test-Path (Join-Path $resolved.FullName "bin\java.exe"))) {
      return $resolved.FullName
    }
  }
  throw "JDK 21 not found. Set JAVA_HOME to your JDK 21 installation."
}

function Resolve-AndroidSdk {
  if ($env:ANDROID_HOME -and (Test-Path $env:ANDROID_HOME)) {
    return $env:ANDROID_HOME
  }
  if ($env:ANDROID_SDK_ROOT -and (Test-Path $env:ANDROID_SDK_ROOT)) {
    return $env:ANDROID_SDK_ROOT
  }
  $defaultSdk = Join-Path $env:LOCALAPPDATA "Android\Sdk"
  if (Test-Path $defaultSdk) {
    return $defaultSdk
  }
  throw "Android SDK not found. Set ANDROID_HOME."
}

$jdk21 = Resolve-Jdk21
$androidSdk = Resolve-AndroidSdk

$env:JAVA_HOME = $jdk21
$env:ANDROID_HOME = $androidSdk
$env:ANDROID_SDK_ROOT = $androidSdk
$env:PATH = "$jdk21\bin;$androidSdk\platform-tools;$env:PATH"

if (-not $KeystoreEnvFile) {
  if ($env:INCOMECHECK_KEYSTORE_ENV_FILE) {
    $KeystoreEnvFile = $env:INCOMECHECK_KEYSTORE_ENV_FILE
  } else {
    $KeystoreEnvFile = Join-Path $env:USERPROFILE ".codex\secrets\incomecheck-keystore.env"
  }
}

if ($ApiBaseUrl) {
  $env:VITE_API_BASE_URL = $ApiBaseUrl
}
$env:VITE_BUILD_FLAVOR = $Flavor

if ($BuildType -eq "release") {
  if (-not $env:VITE_API_BASE_URL -or -not ($env:VITE_API_BASE_URL -match '^https://')) {
    throw "Release build requires an https:// ApiBaseUrl (pass -ApiBaseUrl 'https://...')"
  }
}

Write-Host "[IncomeCheck Android] Flavor = $Flavor, BuildType = $BuildType, Format = $Format"
Write-Host "[IncomeCheck Android] JAVA_HOME = $env:JAVA_HOME"
Write-Host "[IncomeCheck Android] ANDROID_HOME = $env:ANDROID_HOME"

$loadedKeystoreEnv = $false
try {
  if ($BuildType -eq "release") {
    if (-not $env:INCOMECHECK_KEYSTORE_PATH -and (Test-Path $KeystoreEnvFile)) {
      Get-Content $KeystoreEnvFile | ForEach-Object {
        $line = $_.Trim()
        if ($line -and -not $line.StartsWith('#') -and $line.Contains('=')) {
          $idx = $line.IndexOf('=')
          $k = $line.Substring(0, $idx).Trim()
          $v = $line.Substring($idx + 1).Trim()
          if ($k -match '^INCOMECHECK_KEY') {
            [System.Environment]::SetEnvironmentVariable($k, $v, 'Process')
          }
        }
      }
      $loadedKeystoreEnv = $true
      Write-Host "[IncomeCheck Android] Loaded signing config (secrets hidden)"
    }
    if (-not $env:INCOMECHECK_KEYSTORE_PATH -or -not (Test-Path $env:INCOMECHECK_KEYSTORE_PATH)) {
      throw "Release signing keystore not found. Set INCOMECHECK_KEYSTORE_* or pass -KeystoreEnvFile"
    }
  }

  Write-Host "[IncomeCheck Android] Building web bundle (VITE_BUILD_FLAVOR=$Flavor)..."
  & npm.cmd run build
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  Write-Host "[IncomeCheck Android] Syncing Capacitor Android project..."
  & npx.cmd cap sync android
  if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }

  $flavorCap = $Flavor.Substring(0, 1).ToUpper() + $Flavor.Substring(1)
  $typeCap = $BuildType.Substring(0, 1).ToUpper() + $BuildType.Substring(1)
  $gradleVerb = if ($Format -eq "aab") { "bundle" } else { "assemble" }
  $gradleTask = "$gradleVerb$flavorCap$typeCap"

  Write-Host "[IncomeCheck Android] Running Gradle $gradleTask..."
  Push-Location (Join-Path $projectRoot "android")
  try {
    & .\gradlew.bat $gradleTask --no-daemon
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
  } finally {
    Pop-Location
  }

  $outputDir = Join-Path $projectRoot "output"
  New-Item -ItemType Directory -Force -Path $outputDir | Out-Null

  if ($Format -eq "aab") {
    $artifactSrc = Join-Path $projectRoot "android\app\build\outputs\bundle\${Flavor}${typeCap}\app-${Flavor}-${BuildType}.aab"
    $artifactDst = Join-Path $outputDir "IncomeCheck-${Flavor}.aab"
  } elseif ($BuildType -eq "debug") {
    $artifactSrc = Join-Path $projectRoot "android\app\build\outputs\apk\$Flavor\debug\app-${Flavor}-debug.apk"
    $artifactDst = Join-Path $outputDir "IncomeCheck-${Flavor}-debug.apk"
  } else {
    $artifactSrc = Join-Path $projectRoot "android\app\build\outputs\apk\$Flavor\release\app-${Flavor}-release.apk"
    $artifactDst = if ($Flavor -eq "direct") {
      Join-Path $outputDir "IncomeCheck.apk"
    } else {
      Join-Path $outputDir "IncomeCheck-${Flavor}.apk"
    }
  }

  if (-not (Test-Path $artifactSrc)) {
    throw "Expected Android artifact not found at $artifactSrc"
  }

  Copy-Item -Force $artifactSrc $artifactDst

  # Verify merged manifest contains ZERO forbidden broad permissions
  $mergedManifest = Join-Path $projectRoot "android\app\build\intermediates\merged_manifests\${Flavor}${typeCap}\process${flavorCap}${typeCap}Manifest\AndroidManifest.xml"
  if (Test-Path $mergedManifest) {
    $manifestText = Get-Content $mergedManifest -Raw
    if ($manifestText -match 'REQUEST_INSTALL_PACKAGES') {
      throw "Security check failed: merged manifest contains REQUEST_INSTALL_PACKAGES!"
    }
    if ($manifestText -match 'READ_CONTACTS') {
      throw "Privacy check failed: merged manifest contains READ_CONTACTS!"
    }
    Write-Host "[IncomeCheck Android] Manifest check OK: zero REQUEST_INSTALL_PACKAGES, zero READ_CONTACTS"
  }

  if ($BuildType -eq "release" -and $Format -eq "apk") {
    $apksigner = Get-ChildItem (Join-Path $androidSdk "build-tools") -Directory |
      Sort-Object Name -Descending |
      ForEach-Object { Join-Path $_.FullName "apksigner.bat" } |
      Where-Object { Test-Path $_ } |
      Select-Object -First 1
    if (-not $apksigner) {
      throw "apksigner.bat not found in Android SDK build-tools"
    }
    Write-Host "[IncomeCheck Android] Verifying APK signature via $apksigner..."
    & $apksigner verify --print-certs $artifactDst
    if ($LASTEXITCODE -ne 0) {
      throw "apksigner verification failed!"
    }
  }

  $info = Get-Item $artifactDst
  $sizeMb = [Math]::Round($info.Length / 1MB, 2)
  $sha256 = (Get-FileHash -Algorithm SHA256 $artifactDst).Hash
  Write-Host "[IncomeCheck Android] Ready: $artifactDst ($sizeMb MB, $($info.Length) bytes)"
  Write-Host "[IncomeCheck Android] SHA256: $sha256"
} finally {
  Remove-Item Env:VITE_BUILD_FLAVOR -ErrorAction SilentlyContinue
  if ($loadedKeystoreEnv) {
    Remove-Item Env:INCOMECHECK_KEYSTORE_PATH -ErrorAction SilentlyContinue
    Remove-Item Env:INCOMECHECK_KEYSTORE_PASSWORD -ErrorAction SilentlyContinue
    Remove-Item Env:INCOMECHECK_KEY_ALIAS -ErrorAction SilentlyContinue
    Remove-Item Env:INCOMECHECK_KEY_PASSWORD -ErrorAction SilentlyContinue
  }
}

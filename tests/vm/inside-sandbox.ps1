<#
  Runs inside Windows Sandbox (or a disposable CI runner): bootstraps WinGet if needed, pre-installs Notepad++ at the
  approved version so the engine must report it "current", then runs the engine and a retry.
#>
param([string]$Root = "C:\ddh", [string]$Api = "auto", [switch]$RemovePreinstalled)
$ErrorActionPreference = "Stop"
Start-Transcript -Path (Join-Path $Root "inside.log") -Force | Out-Null
try {
  if ($Api -eq "auto") { $Api = "http://$((Get-NetRoute -DestinationPrefix 0.0.0.0/0 | Sort-Object RouteMetric | Select-Object -First 1).NextHop):3411" }
  if (-not (Get-Command winget -ErrorAction SilentlyContinue)) {
    Install-PackageProvider -Name NuGet -Force -Scope AllUsers | Out-Null
    Install-Module Microsoft.WinGet.Client -Force -Repository PSGallery -Scope AllUsers
    Repair-WinGetPackageManager -AllUsers -Latest
  }
  winget --version
  if ($RemovePreinstalled) {
    # Disposable CI runners ship 7-Zip preinstalled; remove it so the proof exercises a real install.
    winget uninstall --id 7zip.7zip --exact --source winget --silent --accept-source-agreements --disable-interactivity
  }
  $npp = Get-Content (Join-Path $Root "npp-version.txt") -Raw
  # Pre-install the approved Notepad++ version (exact id + version; never --force).
  winget install --id Notepad++.Notepad++ --exact --version $npp --source winget --scope machine --silent --accept-source-agreements --accept-package-agreements --disable-interactivity
  $engine = Join-Path $Root "engine\ddotshub-engine.exe"
  $env:DDH_HOME = Join-Path $Root "state"
  & $engine run --plan (Join-Path $Root "proof.ddplan") --api $Api --yes --report (Join-Path $Root "report.json")
  $runId = (Get-Content (Join-Path $Root "report.json") -Raw | ConvertFrom-Json).runId
  & $engine retry --run $runId --api $Api --report (Join-Path $Root "retry.json")
} finally { Stop-Transcript | Out-Null }

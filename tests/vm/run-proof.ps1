<#
.SYNOPSIS
  DH-04 three-app proof: 7-Zip -> installed, Notepad++ -> current (pre-installed), Ddotshub.Unavailable.Simulated -> blocked;
  then retry leaves all three unchanged. Uses Windows Sandbox when present; otherwise (or with -Mode ci) runs on this
  disposable machine and labels evidence "live-ci". Never enables Windows features.
.PARAMETER DatabaseUrl  Postgres for the local API (dev DB; the dev seed is applied).
#>
param(
  [ValidateSet("auto", "sandbox", "ci")] [string]$Mode = "auto",
  [string]$DatabaseUrl = $(if ($env:DATABASE_URL) { $env:DATABASE_URL } else { "postgres://ddotshub:ddotshub@127.0.0.1:5432/ddotshub" }),
  [int]$TimeoutMinutes = 20
)
$ErrorActionPreference = "Stop"
$repo = (Resolve-Path "$PSScriptRoot/../..").Path
$out = Join-Path $PSScriptRoot "out"
New-Item -ItemType Directory -Force -Path $out | Out-Null
Get-ChildItem $out -Include report.json, retry.json, proof.ddplan, proof-summary.json -Recurse -ErrorAction SilentlyContinue | Remove-Item -Force
$sandboxExe = "$env:SystemRoot\System32\WindowsSandbox.exe"
if ($Mode -eq "auto") { $Mode = if (Test-Path $sandboxExe) { "sandbox" } else { "ci" } }
if ($Mode -eq "sandbox" -and -not (Test-Path $sandboxExe)) { throw "WindowsSandbox.exe missing; enabling it is a hard stop. Use -Mode ci on a disposable runner." }

Push-Location $repo
try {
  $env:DATABASE_URL = $DatabaseUrl
  $keyId = "ddh-proof-$(Get-Date -Format yyyyMMddHHmm)"
  # 1. Build API, generate a one-off signing key (public half gets embedded in the engine), migrate + seed.
  pnpm install --frozen-lockfile | Select-Object -Last 2
  pnpm --filter @ddotshub/contracts build | Out-Null
  pnpm --filter @ddotshub/api build | Out-Null
  Remove-Item "$repo/.env.local" -ErrorAction SilentlyContinue
  Get-ChildItem "$repo/windows/engine/Crypto/keys" -Filter "ddh-proof-*.pem" -ErrorAction SilentlyContinue | Remove-Item -Force
  Push-Location apps/api
  node dist/scripts/gen-keys.js $keyId
  node --env-file=../../.env.local dist/scripts/migrate.js
  node --env-file=../../.env.local dist/scripts/import-candidates.js
  node --env-file=../../.env.local dist/scripts/seed.js
  $env:WORKER_ENABLED = "false"; $env:API_HOST = "0.0.0.0"; $env:LOG_FILE = Join-Path $out "api.log"
  $api = Start-Process node -ArgumentList "--env-file=../../.env.local", "dist/src/main.js" -PassThru -WindowStyle Hidden
  Pop-Location
  for ($i = 0; $i -lt 60; $i++) { try { Invoke-RestMethod http://127.0.0.1:3411/readyz | Out-Null; break } catch { Start-Sleep 1 } }

  # 2. Publish the engine with the proof key embedded.
  dotnet publish windows/engine -c Release -r win-x64 --self-contained -o (Join-Path $out "engine") -v q -nologo | Out-Null

  # 3. Create the plan through the public API, exactly like the website does.
  $ids = @("7zip.7zip", "Notepad++.Notepad++", "Ddotshub.Unavailable.Simulated")
  $apps = foreach ($slug in @("7-zip", "notepad-plus-plus", "unavailable-simulated")) { Invoke-RestMethod "http://127.0.0.1:3411/v1/apps/$slug" }
  $body = @{ clientRequestId = [guid]::NewGuid().ToString(); packageIds = @($apps.packageId) } | ConvertTo-Json
  $plan = Invoke-RestMethod -Method Post -Uri http://127.0.0.1:3411/v1/plans -ContentType "application/json" -Body $body
  $signed = Invoke-WebRequest -UseBasicParsing -Uri "http://127.0.0.1:3411/v1/plans/$($plan.planId)/signed" -Headers @{ Authorization = "Bearer $($plan.accessToken)" }
  Set-Content -Path (Join-Path $out "proof.ddplan") -Value $signed.Content -NoNewline -Encoding utf8NoBOM
  ($apps | Where-Object sourceId -eq "Notepad++.Notepad++").current.version | Set-Content (Join-Path $out "npp-version.txt") -NoNewline
  Copy-Item (Join-Path $PSScriptRoot "inside-sandbox.ps1") $out -Force

  # 4. Run the proof.
  if ($Mode -eq "sandbox") {
    $hostIp = (Get-NetIPAddress -AddressFamily IPv4 -InterfaceAlias "vEthernet (Default Switch)" -ErrorAction SilentlyContinue | Select-Object -First 1).IPAddress
    $apiUrl = if ($hostIp) { "http://${hostIp}:3411" } else { "auto" }
    (Get-Content (Join-Path $PSScriptRoot "proof.wsb.tmpl") -Raw).Replace("{{OUT_DIR}}", $out).Replace("{{API_URL}}", $apiUrl) | Set-Content (Join-Path $out "proof.wsb")
    Start-Process (Join-Path $out "proof.wsb")
    $deadline = (Get-Date).AddMinutes($TimeoutMinutes)
    while (-not (Test-Path (Join-Path $out "retry.json")) -and (Get-Date) -lt $deadline) { Start-Sleep 10 }
    Get-Process WindowsSandbox*, WindowsSandboxClient* -ErrorAction SilentlyContinue | Stop-Process -Force
    $evidence = "live"
  } else {
    $env:DDH_EVIDENCE = "live-ci"
    & (Join-Path $out "inside-sandbox.ps1") -Root $out -Api "http://127.0.0.1:3411" -RemovePreinstalled
    $evidence = "live-ci"
  }
  Stop-Process -Id $api.Id -ErrorAction SilentlyContinue

  # 5. Check the result against DH-04 expectations.
  $report = Get-Content (Join-Path $out "report.json") -Raw | ConvertFrom-Json
  $retry = Get-Content (Join-Path $out "retry.json") -Raw | ConvertFrom-Json
  $expect = @{ "7zip.7zip" = "installed"; "Notepad++.Notepad++" = "current"; "Ddotshub.Unavailable.Simulated" = "blocked" }
  $rows = foreach ($r in $report.items) {
    $after = ($retry.items | Where-Object sourceId -eq $r.sourceId).state
    [pscustomobject]@{ sourceId = $r.sourceId; state = $r.state; afterRetry = $after; expected = $expect[$r.sourceId]; evidence = $r.evidence; reason = $r.reason
      ok = ($r.state -eq $expect[$r.sourceId] -and $after -eq $r.state -and $r.evidence -eq $evidence) }
  }
  $rows | Format-Table sourceId, state, afterRetry, expected, evidence, ok -AutoSize | Out-String | Write-Host
  $summary = @{ mode = $Mode; evidence = $evidence; passed = -not ($rows | Where-Object { -not $_.ok }); rows = $rows }
  $summary | ConvertTo-Json -Depth 5 | Set-Content (Join-Path $out "proof-summary.json")
  node apps/api/dist/scripts/logscan.js (Join-Path $out "api.log")
  if (-not $summary.passed) { throw "proof did not match expectations" }
} finally {
  Pop-Location
  Remove-Item "$repo/.env.local" -ErrorAction SilentlyContinue
}

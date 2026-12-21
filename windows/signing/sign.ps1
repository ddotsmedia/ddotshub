<#
.SYNOPSIS
  Pluggable Authenticode signing for ddotshub binaries. Release signing only; never called by regular CI except with -Provider selfsigned.
.DESCRIPTION
  Providers:
    none        No signing. Allowed only for the beta channel; the build is labelled unsigned.
    selfsigned  Throwaway certificate created on the runner. Proves the pipeline; never trusted on users' PCs. Beta only.
    pfx         Certificate + key from SIGNING_PFX_BASE64 / SIGNING_PFX_PASSWORD (legacy or test certificates).
    ksp         Cloud HSM through the vendor's KSP/CSP (DigiCert KeyLocker, SSL.com eSigner, GlobalSign, Certum, ...).
                The vendor setup step (SIGNING_SETUP_SCRIPT, run first) installs the KSP and imports the public cert;
                signtool then signs by SIGNING_CERT_SHA1 without the private key ever leaving the HSM.
  Signs every ddotshub*.exe / ddotshub*.dll under -Path with SHA-256 and an RFC 3161 timestamp, then verifies each file.
#>
param(
  [Parameter(Mandatory)][string]$Path,
  [ValidateSet("none", "selfsigned", "pfx", "ksp")][string]$Provider = $(if ($env:SIGNING_PROVIDER) { $env:SIGNING_PROVIDER } else { "none" }),
  [ValidateSet("beta", "stable")][string]$Channel = "beta",
  [string]$TimestampUrl = $(if ($env:SIGNING_TIMESTAMP_URL) { $env:SIGNING_TIMESTAMP_URL } else { "http://timestamp.digicert.com" })
)
$ErrorActionPreference = "Stop"
Set-StrictMode -Version Latest

if ($Channel -eq "stable" -and $Provider -in @("none", "selfsigned")) { throw "stable releases need a real certificate (pfx or ksp); got '$Provider'" }

$files = Get-ChildItem -Path $Path -Recurse -File | Where-Object { $_.Name -match '^ddotshub.*\.(exe|dll)$' }
if (-not $files) { throw "nothing to sign under $Path" }
if ($Provider -eq "none") { Write-Warning "UNSIGNED beta build: $($files.Count) file(s) left unsigned"; "unsigned" | Set-Content (Join-Path $Path "SIGNING.txt"); exit 0 }

function Find-SignTool {
  $kits = Join-Path ${env:ProgramFiles(x86)} "Windows Kits\10\bin"
  $st = Get-ChildItem $kits -Recurse -Filter signtool.exe -ErrorAction SilentlyContinue | Where-Object { $_.FullName -match '\\x64\\' } | Sort-Object FullName -Descending | Select-Object -First 1
  if (-not $st) { throw "signtool.exe not found (install the Windows SDK)" }
  $st.FullName
}

$cleanup = @()
try {
  switch ($Provider) {
    "selfsigned" {
      $cert = New-SelfSignedCertificate -Type CodeSigningCert -Subject "CN=ddotshub CI test signing (untrusted)" -CertStoreLocation Cert:\CurrentUser\My -NotAfter (Get-Date).AddDays(1) -KeyAlgorithm RSA -KeyLength 3072 -HashAlgorithm SHA256
      $cleanup += "Cert:\CurrentUser\My\$($cert.Thumbprint)"
      foreach ($f in $files) {
        $r = Set-AuthenticodeSignature -FilePath $f.FullName -Certificate $cert -HashAlgorithm SHA256
        if (-not $r.SignerCertificate) { throw "signing failed for $($f.Name): $($r.StatusMessage)" }
      }
      foreach ($f in $files) {
        $s = Get-AuthenticodeSignature $f.FullName
        if ($s.SignerCertificate.Thumbprint -ne $cert.Thumbprint) { throw "$($f.Name) is not signed by the CI test certificate" }
      }
      "selfsigned (untrusted CI test certificate)" | Set-Content (Join-Path $Path "SIGNING.txt")
    }
    "pfx" {
      if (-not $env:SIGNING_PFX_BASE64 -or -not $env:SIGNING_PFX_PASSWORD) { throw "SIGNING_PFX_BASE64 and SIGNING_PFX_PASSWORD are required" }
      $pfx = Join-Path $env:RUNNER_TEMP "ddh-sign.pfx"; $cleanup += $pfx
      [IO.File]::WriteAllBytes($pfx, [Convert]::FromBase64String($env:SIGNING_PFX_BASE64))
      $st = Find-SignTool
      & $st sign /fd SHA256 /f $pfx /p $env:SIGNING_PFX_PASSWORD /tr $TimestampUrl /td SHA256 /d "ddotshub" $files.FullName
      if ($LASTEXITCODE -ne 0) { throw "signtool sign failed ($LASTEXITCODE)" }
      & $st verify /pa /all $files.FullName; if ($LASTEXITCODE -ne 0) { throw "signtool verify failed ($LASTEXITCODE)" }
      "pfx" | Set-Content (Join-Path $Path "SIGNING.txt")
    }
    "ksp" {
      if (-not $env:SIGNING_CERT_SHA1) { throw "SIGNING_CERT_SHA1 is required (thumbprint of the HSM-backed certificate)" }
      if ($env:SIGNING_SETUP_SCRIPT) { & ([ScriptBlock]::Create($env:SIGNING_SETUP_SCRIPT)) } # vendor KSP install + auth, from a secret
      $st = Find-SignTool
      & $st sign /fd SHA256 /sha1 $env:SIGNING_CERT_SHA1 /tr $TimestampUrl /td SHA256 /d "ddotshub" $files.FullName
      if ($LASTEXITCODE -ne 0) { throw "signtool sign failed ($LASTEXITCODE)" }
      & $st verify /pa /all $files.FullName; if ($LASTEXITCODE -ne 0) { throw "signtool verify failed ($LASTEXITCODE)" }
      "ksp" | Set-Content (Join-Path $Path "SIGNING.txt")
    }
  }
  Write-Host "signed $($files.Count) file(s) with provider '$Provider'"
}
finally {
  foreach ($c in $cleanup) { Remove-Item $c -Force -ErrorAction SilentlyContinue }
}

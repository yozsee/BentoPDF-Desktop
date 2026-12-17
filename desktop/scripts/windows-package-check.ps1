param(
  [Parameter(Mandatory=$true)][ValidateSet('Inspect','Install','Uninstall')][string]$Action,
  [Parameter(Mandatory=$true)][string]$File,
  [string]$Destination
)
$ErrorActionPreference = 'Stop'
if ($Action -eq 'Inspect') {
  $signature = Get-AuthenticodeSignature -LiteralPath $File
  $version = (Get-Item -LiteralPath $File).VersionInfo
  [ordered]@{
    signatureStatus = [string]$signature.Status
    signer = if ($signature.SignerCertificate) { $signature.SignerCertificate.Subject } else { $null }
    productVersion = $version.ProductVersion
    fileVersion = $version.FileVersion
  } | ConvertTo-Json -Compress
  exit 0
}
if ($Action -eq 'Install') {
  if (-not $Destination) { throw 'A temporary destination is required' }
  # NSIS /D must be the final argument and consumes the remaining unquoted path.
  $process = Start-Process -FilePath $File -ArgumentList @('/S', '/currentuser', "/D=$Destination") -Wait -PassThru
} else {
  $process = Start-Process -FilePath $File -ArgumentList '/S' -Wait -PassThru
}
if ($process.ExitCode -ne 0) { throw "NSIS $Action failed with exit code $($process.ExitCode)" }
[ordered]@{ action = $Action; exitCode = $process.ExitCode } | ConvertTo-Json -Compress

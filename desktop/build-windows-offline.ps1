$ErrorActionPreference = 'Stop'

npm run prepare:offline
if ($LASTEXITCODE -ne 0) { throw 'Offline asset preparation failed.' }

npm test
if ($LASTEXITCODE -ne 0) { throw 'Desktop protocol tests failed.' }

npm run test:desktop
if ($LASTEXITCODE -ne 0) { throw 'Desktop PDF workflow tests failed.' }

npm run dist:win
if ($LASTEXITCODE -ne 0) { throw 'Windows installer build failed.' }

npm run manifest
if ($LASTEXITCODE -ne 0) { throw 'Package manifest generation failed.' }

Get-ChildItem release -Filter '*.exe' | Get-FileHash -Algorithm SHA256 | ForEach-Object {
    '{0}  {1}' -f $_.Hash.ToLowerInvariant(), $_.Path
}

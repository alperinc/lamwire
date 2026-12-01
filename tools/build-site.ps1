# Builds dist/ : the static app plus the IIS sync server, ready to upload to the site root.
# Usage:  powershell -ExecutionPolicy Bypass -File tools\build-site.ps1
# Secrets (connectionStrings.config, secrets.config) are never copied: they stay on the server.
$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$dist = Join-Path $root 'dist'

# Keep config files that only exist in dist (local test secrets, App_Data), replace everything else
if (Test-Path $dist) {
    Get-ChildItem $dist -Force | Where-Object { $_.Name -notin @('connectionStrings.config', 'secrets.config', 'App_Data') } |
        Remove-Item -Recurse -Force
} else {
    New-Item -ItemType Directory $dist | Out-Null
}

$static = @('index.html', 'obs.css', 'obs.js', 'graph.js', 'graph3d.js', 'i18n.js', 'sync.js',
            'database.json', 'database.tr.json', 'tag.json', 'tag.tr.json', 'LICENSE')
foreach ($f in $static) { Copy-Item (Join-Path $root $f) $dist }
Copy-Item (Join-Path $root 'asset') (Join-Path $dist 'asset') -Recurse

$server = Join-Path $root 'server'
Copy-Item (Join-Path $server 'web.config') $dist
Copy-Item (Join-Path $server 'App_Code') (Join-Path $dist 'App_Code') -Recurse
Copy-Item (Join-Path $server '*.example.config') $dist

Write-Host "Built $dist"
Get-ChildItem $dist -Recurse -File | Measure-Object -Property Length -Sum |
    ForEach-Object { Write-Host ("{0} files, {1:N0} KB" -f $_.Count, ($_.Sum / 1KB)) }

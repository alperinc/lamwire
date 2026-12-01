# Builds the Lamwire desktop installer.
# Usage (from the desktop folder):  powershell -ExecutionPolicy Bypass -File build.ps1
# Needs (only on the machine that builds): Node.js, Rust (rustup, MSVC toolchain),
# Visual Studio C++ tools and the Windows 10/11 SDK.
# Output: src-tauri\target\release\bundle\nsis\Lamwire_<version>_x64-setup.exe
$ErrorActionPreference = 'Stop'
Set-Location $PSScriptRoot

# MSVC tools: newest VC\Tools\MSVC\<ver> that has link.exe (does not rely on vswhere)
$msvc = Get-ChildItem 'C:\Program Files\Microsoft Visual Studio', 'C:\Program Files (x86)\Microsoft Visual Studio' -Recurse -Filter link.exe -ErrorAction SilentlyContinue |
    Where-Object { $_.FullName -match '\\VC\\Tools\\MSVC\\[^\\]+\\bin\\Hostx64\\x64\\link\.exe$' } |
    Sort-Object FullName -Descending | Select-Object -First 1
if (-not $msvc) { throw 'Visual Studio C++ tools (link.exe) not found.' }
$msvcRoot = $msvc.Directory.Parent.Parent.Parent.FullName

# Windows SDK: newest version that has kernel32.lib
$kit = 'C:\Program Files (x86)\Windows Kits\10'
$sdkVer = Get-ChildItem "$kit\Lib" -Directory -ErrorAction SilentlyContinue |
    Where-Object { Test-Path "$($_.FullName)\um\x64\kernel32.lib" } | Sort-Object Name -Descending | Select-Object -First 1 -ExpandProperty Name
if (-not $sdkVer) { throw 'Windows SDK not found (winget install Microsoft.WindowsSDK.10.0.26100).' }

$env:Path = "$env:USERPROFILE\.cargo\bin;$msvcRoot\bin\Hostx64\x64;$kit\bin\$sdkVer\x64;$env:Path"
$env:LIB = "$msvcRoot\lib\x64;$kit\Lib\$sdkVer\um\x64;$kit\Lib\$sdkVer\ucrt\x64"
$env:INCLUDE = "$msvcRoot\include;$kit\Include\$sdkVer\ucrt;$kit\Include\$sdkVer\um;$kit\Include\$sdkVer\shared;$kit\Include\$sdkVer\winrt"
Write-Host "MSVC: $msvcRoot"
Write-Host "SDK:  $sdkVer"

if (-not (Test-Path node_modules)) { npm install --no-fund --no-audit }
node ..\tools\build-desktop.mjs
npx tauri build --bundles nsis
if ($LASTEXITCODE -ne 0) { throw "tauri build failed ($LASTEXITCODE)" }
Get-ChildItem src-tauri\target\release\bundle\nsis\*.exe | Select-Object Name, @{n = 'MB'; e = { [math]::Round($_.Length / 1MB, 1) } }

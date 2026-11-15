param([switch]$Rebuild)
$ErrorActionPreference = 'Stop'
Set-Location -LiteralPath $PSScriptRoot
if ($Rebuild -or !(Test-Path 'web/dist/index.html')) {
    if (!(Get-Command node -ErrorAction SilentlyContinue)) {
        $localNode = Get-ChildItem -LiteralPath (Join-Path $PSScriptRoot '.tools') -Directory -Filter 'node-*-win-x64' -ErrorAction SilentlyContinue | Select-Object -First 1
        if (!$localNode) { throw 'Install Node.js 22.12+ before building the frontend.' }
        $env:Path = $localNode.FullName + ';' + $env:Path
    }
    Push-Location web
    try {
        if (!(Test-Path node_modules)) { & npm.cmd ci; if ($LASTEXITCODE -ne 0) { throw 'npm install failed' } }
        & npm.cmd run build
        if ($LASTEXITCODE -ne 0) { throw 'Frontend build failed' }
    } finally { Pop-Location }
}
Write-Host 'Lumen will be available at http://127.0.0.1:8000. Keep this terminal open; Ctrl+C stops it.'
if (Test-Path '.venv/Scripts/python.exe') { & '.venv/Scripts/python.exe' run_web.py } else { & python run_web.py }

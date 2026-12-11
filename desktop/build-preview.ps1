param(
    [Parameter(Mandatory)]
    [string] $Python
)

$ErrorActionPreference = 'Stop'
$pythonPath = (Resolve-Path -LiteralPath $Python).Path
$repo = (Resolve-Path -LiteralPath (Join-Path $PSScriptRoot '..')).Path
$cli = Get-Command cargo -ErrorAction SilentlyContinue
if (-not $cli) {
    throw 'The Windows preview requires Rust with the x86_64-pc-windows-msvc toolchain and Microsoft C++ Build Tools with a Windows SDK.'
}

Push-Location $repo
try {
    # Keep the Python runtime on disk so launching the sidecar does not unpack it again.
    & $pythonPath -m PyInstaller --noconfirm --onedir --console --paths src `
        --name workbench-runtime --distpath desktop/src-tauri/binaries `
        --workpath build/workbench/core --specpath build/workbench `
        --collect-all curl_cffi --collect-all cloudscraper --collect-all yt_dlp `
        --collect-all imageio_ffmpeg --collect-all ctranslate2 --collect-all sentencepiece --collect-all opencc `
        --hidden-import numpy._core._exceptions `
        src/uav_downloader/entrypoints/workbench.py
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    Copy-Item -LiteralPath 'desktop/src-tauri/binaries/workbench-runtime/workbench-runtime.exe' `
        -Destination 'desktop/src-tauri/binaries/uav-workbench-core-x86_64-pc-windows-msvc.exe' -Force
    Set-Location $PSScriptRoot
    npm.cmd ci --no-audit --no-fund
    if ($LASTEXITCODE -ne 0) { exit $LASTEXITCODE }
    npm.cmd run tauri -- build --target x86_64-pc-windows-msvc
    exit $LASTEXITCODE
} finally {
    Pop-Location
}

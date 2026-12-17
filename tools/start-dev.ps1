param([switch]$NoSandbox, [switch]$Wait)
# Dev launcher for Lucy Desktop Pet.
# Clears ELECTRON_RUN_AS_NODE so Electron starts as a GUI app when launched
# from embedded terminals (DSH/VS Code) that set it to 1 for Node tooling.
$ErrorActionPreference = "Stop"
$root = Split-Path -Parent $PSScriptRoot
Set-Location -LiteralPath $root
Remove-Item Env:ELECTRON_RUN_AS_NODE -ErrorAction SilentlyContinue
if (-not (Test-Path -LiteralPath (Join-Path $root 'node_modules\electron\dist\electron.exe'))) {
    throw '依赖未安装：先在项目目录运行 pnpm install，再运行本脚本。'
}
if (-not (Test-Path -LiteralPath (Join-Path $root 'dist\renderer\index.html'))) {
    pnpm build
}
$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
$args = @($root)
if ($NoSandbox) { $args += '--no-sandbox' }
if ($Wait) {
    & $exe @args
} else {
    Start-Process -FilePath $exe -ArgumentList $args -WorkingDirectory $root | Out-Null
    'Lucy Desktop Pet started (dev). Tray icon → 退出 Lucy 可关闭。'
}

[CmdletBinding()]
param(
    [string]$ShortcutDirectory = [Environment]::GetFolderPath('Desktop'),
    [switch]$ShortcutOnly
)

$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$app = Join-Path $root 'apps\desktop'
$exe = Join-Path $root 'node_modules\electron\dist\electron.exe'
$icon = Join-Path $app 'build\icon.ico'

function Invoke-GravityPnpm {
    & pnpm.cmd @args
    if ($LASTEXITCODE -ne 0) { throw "pnpm $args 执行失败，请查看上方错误。" }
}

function Test-GravitySQLite {
    $previous = $env:ELECTRON_RUN_AS_NODE
    try {
        $env:ELECTRON_RUN_AS_NODE = '1'
        & $exe -e "const db = require('better-sqlite3')(':memory:'); db.close()" | Out-Host
        return ($LASTEXITCODE -eq 0)
    } finally {
        $env:ELECTRON_RUN_AS_NODE = $previous
    }
}

Push-Location -LiteralPath $root
try {
    if (-not $ShortcutOnly) {
        if (-not (Get-Command node.exe -ErrorAction SilentlyContinue) -or
            -not (Get-Command pnpm.cmd -ErrorAction SilentlyContinue)) {
            throw '请先安装 Node.js 22 和 pnpm 10.23.0，详见 LOCAL_SETUP.md。'
        }
        Write-Host '1/3 安装项目依赖'
        Invoke-GravityPnpm install --frozen-lockfile
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) {
            Invoke-GravityPnpm exec node -e "require('electron')"
        }
        if (-not (Test-Path -LiteralPath $exe -PathType Leaf)) { throw 'Electron 运行文件下载失败。' }
        Write-Host '2/3 检查 SQLite，必要时重新编译'
        if (-not (Test-GravitySQLite)) {
            Invoke-GravityPnpm --filter @gravity/desktop rebuild:native
        }
        Write-Host '3/3 构建本地客户端'
        Invoke-GravityPnpm build
    }

    foreach ($file in @($exe, $icon, "$app\out\main\index.js", "$app\out\preload\index.js",
        "$app\out\renderer\index.html")) {
        if (-not (Test-Path -LiteralPath $file -PathType Leaf)) {
            throw "缺少 $file，请检查安装日志并重新运行 Setup-Gravity.cmd。"
        }
    }
    if (-not (Test-GravitySQLite)) { throw 'SQLite 加载失败，请检查原生依赖。' }
    $directory = (Resolve-Path -LiteralPath $ShortcutDirectory).Path
    $shell = New-Object -ComObject WScript.Shell
    $name = '引力场 Gravity'
    for ($i = 1; ; $i++) {
        $suffix = if ($i -eq 1) { '' } else { " ($i)" }
        $path = Join-Path $directory "$name$suffix.lnk"
        $link = $shell.CreateShortcut($path)
        if (-not (Test-Path -LiteralPath $path)) { break }
        if ($link.TargetPath -eq $exe -and $link.WorkingDirectory -eq $app -and $link.Arguments -eq '.') {
            Write-Host "快捷方式已就绪：$path"
            return
        }
    }
    $link.TargetPath = $exe
    $link.WorkingDirectory = $app
    $link.Arguments = '.'
    $link.IconLocation = "$icon,0"
    $link.Description = '引力场 Gravity 本地客户端'
    $link.Save()
    Write-Host "已创建快捷方式：$path"
} finally {
    Pop-Location
}

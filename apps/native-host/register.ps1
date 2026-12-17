param([string]$ChromeExtensionId, [string]$EdgeExtensionId)
$ErrorActionPreference = 'Stop'
$ids = @($ChromeExtensionId, $EdgeExtensionId) | Where-Object { $_ }
if (!$ids -or @($ids | Where-Object { $_ -notmatch '^[a-p]{32}$' }).Count) { throw '请提供 ChromeExtensionId 或 EdgeExtensionId（32 位 a-p 字母）。' }
& (Join-Path $PSScriptRoot 'build.ps1')
$manifestPath = Join-Path $PSScriptRoot 'dist\com.gravity.collector.json'
$registrations = @()
if ($ChromeExtensionId) { $registrations += 'HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.gravity.collector' }
if ($EdgeExtensionId) { $registrations += 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.gravity.collector' }
foreach ($key in $registrations) {
    if (Test-Path -LiteralPath $key) {
        $previous = (Get-Item -LiteralPath $key).GetValue('')
        if ($previous -and $previous -ne $manifestPath) { throw "已存在其他位置的宿主注册，请先核对：$key" }
    }
}
$manifest = @{ name='com.gravity.collector'; description='Gravity 数据采集通信宿主'; path=(Join-Path $PSScriptRoot 'dist\gravity-collector.exe'); type='stdio'; allowed_origins=@($ids | Select-Object -Unique | ForEach-Object { "chrome-extension://$_/" }) }
[IO.File]::WriteAllText($manifestPath, ($manifest | ConvertTo-Json -Depth 4), (New-Object Text.UTF8Encoding $false))
foreach ($key in $registrations) {
    New-Item -Path $key -Force | Out-Null
    Set-Item -LiteralPath $key -Value $manifestPath
}
Write-Output '当前用户的宿主注册已完成。启动 Gravity，在数据中心复制配对码并填入插件。'

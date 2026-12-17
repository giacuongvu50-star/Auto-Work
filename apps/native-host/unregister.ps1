$ErrorActionPreference = 'Stop'
$expected = Join-Path $PSScriptRoot 'dist\com.gravity.collector.json'
foreach ($key in @('HKCU:\Software\Google\Chrome\NativeMessagingHosts\com.gravity.collector', 'HKCU:\Software\Microsoft\Edge\NativeMessagingHosts\com.gravity.collector')) {
    if ((Test-Path -LiteralPath $key) -and (Get-Item -LiteralPath $key).GetValue('') -eq $expected) {
        Remove-Item -LiteralPath $key
    }
}
Write-Output '已移除指向本目录的宿主注册，未删除业务数据。'

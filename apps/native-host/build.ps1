$ErrorActionPreference = 'Stop'
$hostOutput = Join-Path $PSScriptRoot 'dist'
New-Item -ItemType Directory -Path $hostOutput -Force | Out-Null
$compiler = Join-Path $env:WINDIR 'Microsoft.NET\Framework64\v4.0.30319\csc.exe'
if (!(Test-Path -LiteralPath $compiler)) { throw '需要 Windows .NET Framework 4.x 编译器。' }
& $compiler /nologo /target:exe /optimize+ /r:System.Web.Extensions.dll "/out:$hostOutput\gravity-collector.exe" (Join-Path $PSScriptRoot 'src\Program.cs')
if ($LASTEXITCODE -ne 0) { throw '通信宿主编译失败。' }
Write-Output "通信宿主已生成：$hostOutput\gravity-collector.exe"

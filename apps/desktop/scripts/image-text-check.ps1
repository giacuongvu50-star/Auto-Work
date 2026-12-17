# Windows PowerShell 5.1 / Windows 10+ native OCR. Image stays on this machine.
$ErrorActionPreference = 'Stop'
[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding $false
Add-Type -AssemblyName System.Runtime.WindowsRuntime
$null = [Windows.Storage.StorageFile, Windows.Storage, ContentType=WindowsRuntime]
$null = [Windows.Storage.Streams.IRandomAccessStream, Windows.Storage.Streams, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.BitmapDecoder, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Graphics.Imaging.SoftwareBitmap, Windows.Graphics.Imaging, ContentType=WindowsRuntime]
$null = [Windows.Media.Ocr.OcrEngine, Windows.Foundation, ContentType=WindowsRuntime]
$null = [Windows.Globalization.Language, Windows.Globalization, ContentType=WindowsRuntime]
$asTask = [System.WindowsRuntimeSystemExtensions].GetMethods() | Where-Object {
  $_.Name -eq 'AsTask' -and $_.IsGenericMethod -and $_.GetGenericArguments().Count -eq 1 -and
  $_.GetParameters().Count -eq 1 -and $_.GetParameters()[0].ParameterType.Name -eq 'IAsyncOperation`1'
} | Select-Object -First 1
function Await-Result($operation, [Type]$resultType) {
  $task = $asTask.MakeGenericMethod($resultType).Invoke($null, @($operation))
  $task.GetAwaiter().GetResult()
}
$tempPath = [System.IO.Path]::GetTempFileName()
$stream = $null
$bitmap = $null
$converted = $null
try {
  [System.IO.File]::WriteAllBytes($tempPath, [Convert]::FromBase64String([Console]::In.ReadToEnd()))
  $file = Await-Result ([Windows.Storage.StorageFile]::GetFileFromPathAsync($tempPath)) ([Windows.Storage.StorageFile])
  $stream = Await-Result ($file.OpenAsync([Windows.Storage.FileAccessMode]::Read)) ([Windows.Storage.Streams.IRandomAccessStream])
  $decoder = Await-Result ([Windows.Graphics.Imaging.BitmapDecoder]::CreateAsync($stream)) ([Windows.Graphics.Imaging.BitmapDecoder])
  $bitmap = Await-Result ($decoder.GetSoftwareBitmapAsync()) ([Windows.Graphics.Imaging.SoftwareBitmap])
  $converted = [Windows.Graphics.Imaging.SoftwareBitmap]::Convert($bitmap, [Windows.Graphics.Imaging.BitmapPixelFormat]::Bgra8, [Windows.Graphics.Imaging.BitmapAlphaMode]::Premultiplied)
  $engines = @(@('zh-Hans', 'en-US') | ForEach-Object {
    $language = New-Object Windows.Globalization.Language $_
    if ([Windows.Media.Ocr.OcrEngine]::IsLanguageSupported($language)) {
      [Windows.Media.Ocr.OcrEngine]::TryCreateFromLanguage($language)
    }
  })
  if (@($engines).Count -eq 0) { throw 'Windows OCR requires an installed Chinese or English OCR language pack' }
  $lines = @()
  foreach ($engine in $engines) {
    $result = Await-Result ($engine.RecognizeAsync($converted)) ([Windows.Media.Ocr.OcrResult])
    foreach ($line in $result.Lines) {
      # Windows OCR does not expose per-line confidence; recognized text is checked directly.
      $lines += @{ text = $line.Text; confidence = 1.0 }
    }
  }
  [Console]::Out.Write((ConvertTo-Json -InputObject @($lines) -Compress -Depth 3))
} finally {
  if ($converted) { $converted.Dispose() }
  if ($bitmap) { $bitmap.Dispose() }
  if ($stream) { $stream.Dispose() }
  [System.IO.File]::Delete($tempPath)
}

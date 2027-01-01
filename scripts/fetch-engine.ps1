<#
.SYNOPSIS
  下载 audio.cpp 运行时与 CosyVoice3 Q8 模型到插件目录，供内置的 CosyVoice3 启动预设使用。

.DESCRIPTION
  只依赖 Windows 自带的 curl.exe / tar.exe / PowerShell：
    * curl 负责下载（断点续传、失败重试、卡死检测）；
    * GitHub 走系统代理（可用 DSH_LOCAL_VOICE_PROXY / HTTPS_PROXY 覆盖），模型走国内镜像；
    * 进度写入 -Status 指定的 JSON 文件，设置面板据此显示进度，热重载也不会丢。

.EXAMPLE
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\fetch-engine.ps1
  powershell -NoProfile -ExecutionPolicy Bypass -File scripts\fetch-engine.ps1 -Status C:\Users\me\.dsh\profiles\desktop\local-voice-engine.json
#>
[CmdletBinding()]
param(
  [string]$Status = '',
  [string]$Root = '',
  [ValidateSet('runtime', 'model')][string]$Only = '',
  [switch]$Force,
  [switch]$Check
)

$ErrorActionPreference = 'Stop'
if (-not $Root) { $Root = Split-Path -Parent $PSScriptRoot }
$RuntimeDir = Join-Path $Root 'tools\audio-cpp'
$ModelDir = Join-Path $Root 'models\audio-cpp\CosyVoice3-GGUF'

$Files = @(
  [pscustomobject]@{
    Id       = 'runtime'
    Label    = 'audio.cpp v0.9.9 运行时（Vulkan + CPU）'
    Target   = Join-Path $RuntimeDir 'audiocpp_server.exe'
    Download = Join-Path $Root 'tools\audio-cpp.zip'
    Size     = 59411087
    Archive  = $true
    Urls     = @('https://github.com/0xShug0/audio.cpp/releases/download/v0.9.9/audio-v0.9.9-bin-windows-x64-vulkan-portable.zip')
  },
  [pscustomobject]@{
    Id       = 'model'
    Label    = 'CosyVoice3 Q8 模型（约 2.3 GB）'
    Target   = Join-Path $ModelDir 'cosyvoice3-q8_0.gguf'
    Download = Join-Path $ModelDir 'cosyvoice3-q8_0.gguf'
    Size     = 2257658336
    Archive  = $false
    Urls     = @(
      'https://hf-mirror.com/audio-cpp/audio.cpp-gguf/resolve/main/CosyVoice3-GGUF/cosyvoice3-q8_0.gguf',
      'https://modelscope.cn/models/HereIsMark/audio.cpp-gguf/resolve/master/CosyVoice3-GGUF/cosyvoice3-q8_0.gguf',
      'https://huggingface.co/audio-cpp/audio.cpp-gguf/resolve/main/CosyVoice3-GGUF/cosyvoice3-q8_0.gguf'
    )
  }
)
if ($Only) { $Files = @($Files | Where-Object { $_.Id -eq $Only }) }

$State = [ordered]@{
  status    = 'running'
  file      = ''
  label     = ''
  received  = 0
  total     = 0
  message   = ''
  pid       = $PID
  updatedAt = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
}
$script:LastWrite = 0

function Write-Status {
  param([switch]$Now)
  if (-not $Status) { return }
  $ms = [DateTimeOffset]::UtcNow.ToUnixTimeMilliseconds()
  if (-not $Now -and ($ms - $script:LastWrite) -lt 400) { return }
  $script:LastWrite = $ms
  $State.updatedAt = $ms
  try {
    $dir = Split-Path -Parent $Status
    if ($dir -and -not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
    $tmp = "$Status.tmp"
    $json = $State | ConvertTo-Json -Compress
    [System.IO.File]::WriteAllText($tmp, $json, (New-Object System.Text.UTF8Encoding($false)))
    Move-Item -LiteralPath $tmp -Destination $Status -Force
  } catch {
    # 进度文件只是给界面看的，写不进去不影响下载。
  }
}

function Get-Size {
  param([string]$Path)
  if (Test-Path -LiteralPath $Path) { return (Get-Item -LiteralPath $Path).Length }
  return -1
}

function Test-Installed {
  param($File)
  $size = Get-Size $File.Target
  if ($size -lt 0) { return $false }
  if ($File.Archive) { return $size -gt 0 }
  return $size -eq $File.Size
}

function Get-Proxy {
  foreach ($name in @('DSH_LOCAL_VOICE_PROXY', 'HTTPS_PROXY', 'https_proxy')) {
    $value = [Environment]::GetEnvironmentVariable($name)
    if ($value) { return $value }
  }
  try {
    $settings = Get-ItemProperty 'HKCU:\Software\Microsoft\Windows\CurrentVersion\Internet Settings'
    if ($settings.ProxyEnable -ne 1) { return '' }
    $server = [string]$settings.ProxyServer
    if (-not $server) { return '' }
    if ($server -match 'https=([^;]+)') { $proxyHost = $Matches[1] } else { $proxyHost = ($server -split ';')[0] }
    if ($proxyHost -notmatch '^https?://') { $proxyHost = "http://$proxyHost" }
    return $proxyHost
  } catch {
    return ''
  }
}

function Expand-Zip {
  param([string]$Archive, [string]$Destination)
  if (Test-Path -LiteralPath $Destination) { Remove-Item -LiteralPath $Destination -Recurse -Force }
  New-Item -ItemType Directory -Force -Path $Destination | Out-Null
  & tar.exe -xf $Archive -C $Destination
  if ($LASTEXITCODE -ne 0) {
    Expand-Archive -LiteralPath $Archive -DestinationPath $Destination -Force
  }
}

function Invoke-Download {
  param($File, [string]$Proxy)
  if (Test-Installed $File) { return }
  $dir = Split-Path -Parent $File.Download
  if (-not (Test-Path -LiteralPath $dir)) { New-Item -ItemType Directory -Force -Path $dir | Out-Null }
  $lastError = 'unknown'
  $errorFile = Join-Path $env:TEMP 'dsh-local-voice-curl.err'
  foreach ($url in $File.Urls) {
    $needsProxy = ([Uri]$url).Host -match '(^|\.)github\.com$'
    # 已有半个文件时 curl 会续传；服务器不支持断点续传就删掉重来一次。
    for ($attempt = 0; $attempt -lt 2; $attempt++) {
      if ($attempt -eq 1 -and (Get-Size $File.Download) -le 0) { break }
      $arguments = @(
        '-L', '-f', '-s', '-S', '-C', '-',
        '--retry', '6', '--retry-delay', '3',
        '--connect-timeout', '20',
        '--speed-limit', '20000', '--speed-time', '60',
        '-o', "`"$($File.Download)`""
      )
      if ($needsProxy -and $Proxy) { $arguments += @('-x', "`"$Proxy`"") } else { $arguments += '--noproxy', '*' }
      $arguments += $url
      $process = Start-Process -FilePath 'curl.exe' -ArgumentList ($arguments -join ' ') -NoNewWindow -PassThru -RedirectStandardError $errorFile
      # 持有句柄，进程退出后才能读到 ExitCode。
      $null = $process.Handle
      while (-not $process.HasExited) {
        Start-Sleep -Milliseconds 500
        $State.file = $File.Id
        $State.label = $File.Label
        $State.total = $File.Size
        $State.received = [Math]::Max(0, (Get-Size $File.Download))
        Write-Status
      }
      $process.WaitForExit()
      $received = Get-Size $File.Download
      $State.received = [Math]::Max(0, $received)
      Write-Status -Now
      if ($process.ExitCode -eq 0 -and $received -eq $File.Size) {
        if ($File.Archive) {
          Expand-Zip -Archive $File.Download -Destination (Split-Path -Parent $File.Target)
          Remove-Item -LiteralPath $File.Download -Force -ErrorAction SilentlyContinue
          if ((Get-Size $File.Target) -lt 0) { throw '压缩包已下载，但其中没有 audiocpp_server.exe' }
        }
        return
      }
      $detail = ''
      if (Test-Path -LiteralPath $errorFile) { $detail = (Get-Content -LiteralPath $errorFile -Raw -ErrorAction SilentlyContinue) }
      if ($process.ExitCode -eq 0) { $lastError = "文件大小不符（$received ≠ $($File.Size)）" } else { $lastError = "curl 退出码 $($process.ExitCode)：$($detail.Trim())" }
      if ($received -gt 0) { Remove-Item -LiteralPath $File.Download -Force -ErrorAction SilentlyContinue }
    }
  }
  throw "$($File.Label) 下载失败：$lastError"
}

if ($Check) {
  $result = [ordered]@{}
  foreach ($file in $Files) { $result[$file.Id] = (Test-Installed $file) }
  $result | ConvertTo-Json -Compress | Write-Output
  exit 0
}

try {
  $proxy = Get-Proxy
  $State.message = '准备下载…'
  Write-Status -Now
  foreach ($file in $Files) {
    if ($Force) { Remove-Item -LiteralPath $file.Target -Force -ErrorAction SilentlyContinue }
    if (Test-Installed $file) { continue }
    $State.message = "正在下载 $($file.Label)"
    Write-Status -Now
    Invoke-Download -File $file -Proxy $proxy
  }
  $State.status = 'done'
  $State.file = ''
  $State.label = ''
  $State.received = 0
  $State.total = 0
  $State.message = '引擎与模型已就绪'
  Write-Status -Now
  Write-Output 'engine ready'
} catch {
  $State.status = 'error'
  $State.message = $_.Exception.Message
  Write-Status -Now
  Write-Error $State.message
  exit 1
}

$ErrorActionPreference = 'SilentlyContinue'
$Host.UI.RawUI.WindowTitle = '网易云一起听 - Web 点歌台'
Set-Location $PSScriptRoot

function Test-PortInUse([int]$port) {
  $listener = [System.Net.Sockets.TcpListener]::new([System.Net.IPAddress]::Loopback, $port)
  try {
    $listener.Start()
    $listener.Stop()
    return $false
  } catch {
    return $true
  }
}

$runningPort = $null
$runningPid = $null
$freePort = $null

for ($p = 3456; $p -le 3465; $p++) {
  if (Test-PortInUse $p) {
    try {
      $h = Invoke-RestMethod -Uri "http://127.0.0.1:$p/api/health" -TimeoutSec 2
      if ($h.app -eq 'netease-listen-together') {
        $runningPort = $p
        $runningPid = $h.pid
        break
      }
    } catch {}
  } elseif (-not $freePort) {
    $freePort = $p
  }
}

if ($runningPort) {
  $url = "http://127.0.0.1:$runningPort"
  Write-Host "==================================================" -ForegroundColor Cyan
  Write-Host "  检测到网易云一起听服务已在运行 (端口: $runningPort, PID: $runningPid)" -ForegroundColor Green
  Write-Host "  正在打开浏览器: $url" -ForegroundColor Cyan
  Write-Host "==================================================" -ForegroundColor Cyan
  Start-Process $url
  Write-Host ""
  $act = Read-Host "输入 K 并回车可停止服务，直接回车关闭本窗口"
  if ($act -match '^[kK]$' -and $runningPid) {
    Stop-Process -Id $runningPid -Force
    Write-Host "服务已停止。" -ForegroundColor Yellow
    Start-Sleep -Seconds 1
  }
  exit 0
}

if (-not $freePort) {
  Write-Host "错误: 端口 3456~3465 全部被占用，请释放一个端口后重试。" -ForegroundColor Red
  Read-Host "按回车退出"
  exit 1
}

$url = "http://127.0.0.1:$freePort"
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host "  网易云一起听 · Web 点歌台 正在启动..." -ForegroundColor Green
if ($freePort -ne 3456) {
  Write-Host "  提示: 3456 端口被其他程序占用，已自动顺延至 $freePort" -ForegroundColor Yellow
}
Write-Host "  访问地址: $url" -ForegroundColor Cyan
Write-Host "  关闭提示: 直接关闭此窗口即可停止服务" -ForegroundColor Gray
Write-Host "==================================================" -ForegroundColor Cyan
Write-Host ""

Start-Process powershell -WindowStyle Hidden -ArgumentList "-NoProfile -Command `"for (`$i=0; `$i -lt 50; `$i++) { Start-Sleep -Milliseconds 300; try { `$r = Invoke-RestMethod -Uri '$url/api/health' -TimeoutSec 1; if (`$r.ok) { Start-Process '$url'; break } } catch {} }`""

$env:PORT = "$freePort"
$nodeCmd = Get-Command node -ErrorAction SilentlyContinue
if (-not $nodeCmd) {
  Write-Host "错误: 未检测到 Node.js，请先安装 Node.js 18+ (https://nodejs.org/) 并确保已加入 PATH。" -ForegroundColor Red
  Read-Host "按回车退出"
  exit 1
}
if (-not (Test-Path "$PSScriptRoot\node_modules")) {
  Write-Host "首次运行，正在自动安装依赖 (npm install)..." -ForegroundColor Yellow
  npm install
}
& $nodeCmd.Source "server.js"

Write-Host ""
Write-Host "服务已停止。" -ForegroundColor Yellow
Read-Host "按回车关闭窗口"
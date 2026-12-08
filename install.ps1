# --- ani-ex One-Line Windows Installer ---------------------------
# Usage: irm https://raw.githubusercontent.com/KiyoKun01/ani-ex/main/install.ps1 | iex

$ErrorActionPreference = 'Stop'

Write-Host ""
Write-Host "  ani-ex v2.0.0 - Windows Installer" -ForegroundColor Cyan
Write-Host "  ---------------------------------" -ForegroundColor DarkGray

if ($PWD.Path -match '\\Windows\\System32') {
  throw "Please run this installer from a normal user directory (e.g. $HOME), not System32."
}

function Refresh-SessionPath {
  $machine = [Environment]::GetEnvironmentVariable('Path', 'Machine')
  $user = [Environment]::GetEnvironmentVariable('Path', 'User')
  $env:Path = "$machine;$user"
}

function Has-Cmd($name) {
  return $null -ne (Get-Command $name -ErrorAction SilentlyContinue)
}

$hasScoop = Has-Cmd 'scoop'
$hasWinget = Has-Cmd 'winget'

if ($hasScoop) {
  $scoopPkgs = @()
  if (-not (Has-Cmd 'node'))   { $scoopPkgs += 'nodejs' }
  if (-not (Has-Cmd 'git'))    { $scoopPkgs += 'git' }
  if (-not (Has-Cmd 'mpv'))    { $scoopPkgs += 'mpv' }
  if (-not (Has-Cmd 'chafa'))  { $scoopPkgs += 'chafa' }
  if (-not (Has-Cmd 'ffmpeg')) { $scoopPkgs += 'ffmpeg' }
  if ($scoopPkgs.Count -gt 0) {
    Write-Host "Installing dependencies via scoop: $($scoopPkgs -join ', ')..." -ForegroundColor Yellow
    scoop install @scoopPkgs
    Refresh-SessionPath
  }
} else {
  if (-not (Has-Cmd 'node') -and $hasWinget) {
    Write-Host "Installing Node.js LTS via winget..." -ForegroundColor Yellow
    winget install --id OpenJS.NodeJS.LTS -e --accept-source-agreements --accept-package-agreements
    Refresh-SessionPath
  }
  if (-not (Has-Cmd 'git') -and $hasWinget) {
    Write-Host "Installing Git via winget..." -ForegroundColor Yellow
    winget install --id Git.Git -e --accept-source-agreements --accept-package-agreements
    Refresh-SessionPath
  }
  if (-not (Has-Cmd 'ffmpeg') -and $hasWinget) {
    Write-Host "Installing ffmpeg via winget..." -ForegroundColor Yellow
    winget install --id Gyan.FFmpeg -e --accept-source-agreements --accept-package-agreements
    Refresh-SessionPath
  }
}

if (-not (Has-Cmd 'node') -or -not (Has-Cmd 'npm')) {
  throw "Node.js (v18+) and npm are required. Install Node.js from https://nodejs.org or 'scoop install nodejs' and re-run."
}
if (-not (Has-Cmd 'git')) {
  throw "Git is required to install from GitHub. Install Git from https://git-scm.com or 'scoop install git' and re-run."
}

$nodeMajor = [int]((node -v).TrimStart('v').Split('.')[0])
if ($nodeMajor -lt 18) {
  throw "Node.js v18+ is required (found $(node -v)). Please upgrade Node.js first."
}

Write-Host "Installing ani-ex globally via npm..." -ForegroundColor Cyan
npm install -g git+https://github.com/KiyoKun01/ani-ex.git
if ($LASTEXITCODE -ne 0) {
  throw "npm install failed with exit code $LASTEXITCODE."
}

Refresh-SessionPath

$missingOptional = @()
if (-not (Has-Cmd 'mpv') -and -not (Has-Cmd 'vlc')) { $missingOptional += 'mpv (video player)' }
if (-not (Has-Cmd 'chafa')) { $missingOptional += 'chafa (Sixel HD posters)' }

Write-Host ""
Write-Host "Installed: $(ani-ex --version)" -ForegroundColor Green
if ($missingOptional.Count -gt 0) {
  Write-Host "Optional recommended tools missing: $($missingOptional -join ', ')" -ForegroundColor Yellow
  Write-Host "Install easily with scoop: scoop install mpv chafa ffmpeg" -ForegroundColor DarkGray
}
Write-Host "Launch anytime by running: ani-ex" -ForegroundColor Cyan
Write-Host ""

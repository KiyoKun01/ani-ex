#!/usr/bin/env bash
# --- ani-ex One-Line Installer (Linux / macOS / Termux) ----------
# Usage: curl -fsSL https://raw.githubusercontent.com/KiyoKun01/ani-ex/main/install.sh | bash

set -euo pipefail

printf "\n  ani-ex v2.0.0 - Installer\n  -------------------------\n"

has_cmd() {
  command -v "$1" >/dev/null 2>&1
}

install_deps() {
  local need=()
  has_cmd node || need+=("node")
  has_cmd git || need+=("git")
  has_cmd mpv || need+=("mpv")
  has_cmd ffmpeg || need+=("ffmpeg")
  has_cmd chafa || need+=("chafa")

  if [ "${#need[@]}" -eq 0 ]; then
    return 0
  fi

  if [ -n "${TERMUX_VERSION:-}" ] || [ -d "/data/data/com.termux" ]; then
    echo "Detected Android Termux - installing packages via pkg..."
    pkg update -y
    pkg install -y nodejs-lts git mpv ffmpeg chafa
  elif [ "$(uname -s)" = "Darwin" ]; then
    if has_cmd brew; then
      echo "Detected macOS — installing packages via Homebrew..."
      brew install node git mpv ffmpeg chafa
    else
      echo "Homebrew not found. Please install Node.js 18+, git, mpv, ffmpeg, and chafa manually." >&2
    fi
  elif has_cmd apt-get; then
    echo "Detected Debian/Ubuntu — installing packages via apt..."
    sudo apt-get update -y
    sudo apt-get install -y nodejs npm git mpv ffmpeg chafa
  elif has_cmd pacman; then
    echo "Detected Arch Linux — installing packages via pacman..."
    sudo pacman -S --needed --noconfirm nodejs npm git mpv ffmpeg chafa
  elif has_cmd dnf; then
    echo "Detected Fedora — installing packages via dnf..."
    sudo dnf install -y nodejs npm git mpv ffmpeg chafa
  fi
}

install_deps

if ! has_cmd node || ! has_cmd npm; then
  echo "Error: Node.js (v18+) and npm are required. Install them and re-run." >&2
  exit 1
fi
if ! has_cmd git; then
  echo "Error: git is required to install ani-ex from GitHub." >&2
  exit 1
fi

NODE_MAJOR=$(node -v | sed -E 's/^v([0-9]+).*/\1/')
if [ "$NODE_MAJOR" -lt 18 ]; then
  echo "Error: Node.js v18+ is required (found $(node -v))." >&2
  exit 1
fi

echo "Installing ani-ex globally via npm..."
NPM_PREFIX=$(npm prefix -g 2>/dev/null || echo "")
if [ -n "${TERMUX_VERSION:-}" ] || [ -w "${NPM_PREFIX:-/usr/local}" ]; then
  npm install -g git+https://github.com/KiyoKun01/ani-ex.git
else
  if has_cmd sudo; then
    sudo npm install -g git+https://github.com/KiyoKun01/ani-ex.git
  else
    npm install -g git+https://github.com/KiyoKun01/ani-ex.git
  fi
fi

printf "\nInstalled: %s\n" "$(ani-ex --version)"
echo "Launch anytime by running: ani-ex"
echo ""

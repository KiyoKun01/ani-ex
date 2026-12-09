<p align="center">
  <img src="assets/ani-ex-wordmark.svg" alt="ani-ex - Terminal Anime Streaming TUI and Headless CLI" width="320">
</p>

<p align="center">
  <strong>Website-style Anime Streaming TUI &amp; Headless CLI - right inside your terminal.</strong>
</p>

<p align="center">
  <a href="#quick-install">Quick Install</a> &middot;
  <a href="#screenshots">Screenshots</a> &middot;
  <a href="#features">Features</a> &middot;
  <a href="#usage">Usage</a> &middot;
  <a href="#keybindings-tui">Keybindings</a> &middot;
  <a href="#architecture">Architecture</a>
</p>

<p align="center">
  <a href="https://github.com/KiyoKun01/ani-ex/releases/tag/v2.0.0"><img src="https://img.shields.io/badge/version-v2.0.0-4682B4.svg" alt="Release v2.0.0"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-318fb5.svg" alt="MIT License"></a>
  <a href="https://github.com/KiyoKun01/ani-ex/pulls"><img src="https://img.shields.io/badge/PRs-welcome-318fb5.svg" alt="PRs Welcome"></a>
  <img src="https://img.shields.io/badge/runtime-node.js_18+-323A52.svg" alt="Node.js 18+">
  <img src="https://img.shields.io/badge/platforms-Windows%20%7C%20Linux%20%7C%20macOS%20%7C%20Termux-4682B4.svg" alt="Cross-Platform">
</p>

<p align="center">
  Instant HTTP HLS &amp; MP4 streaming across Windows, Linux, macOS, and Android Termux.
</p>

<p align="center">
  <img src="assets/ani-ex-banner.png" alt="ani-ex Home screen featuring Sixel HD anime poster grid" width="840">
</p>

---

## Screenshots

<p align="center">
  <img src="assets/ani-ex-search.png" alt="ani-ex Catalog Search view with live Naruto search results" width="840">
  <br><sub><strong>Catalog Search</strong> - instant AniList/MAL lookup with aired/sub counts, ratings, format tags, and keyboard selection.</sub>
</p>

<p align="center">
  <img src="assets/ani-ex-details.png" alt="ani-ex Series Details view for Frieren with Sixel HD poster, episodes, and streams" width="840">
  <br><sub><strong>Series Details &amp; Streams</strong> - Sixel HD portrait poster, synopsis, episode list, and live HLS/MP4 sources.</sub>
</p>

---

## Demo
https://github.com/user-attachments/assets/0452c455-9550-4164-9034-cda9fbf00716

---

https://github.com/user-attachments/assets/bc8cddb9-ba62-4103-aa6d-97fb96948c5a

---

## Quick Install

Copy and run the one-line installer for your platform (installs dependencies cleanly if missing and links `ani-ex` globally):

### Windows (PowerShell)
```powershell
irm https://raw.githubusercontent.com/KiyoKun01/ani-ex/main/install.ps1 | iex
```
<sub>Inspect script: <a href="install.ps1"><code>install.ps1</code></a> &middot; Run from a normal user folder (not <code>C:\Windows\System32</code>). Uses <code>scoop</code> or <code>winget</code> when available.</sub>

### Linux / macOS / Android Termux
```bash
curl -fsSL https://raw.githubusercontent.com/KiyoKun01/ani-ex/main/install.sh | bash
```
<sub>Inspect script: <a href="install.sh"><code>install.sh</code></a> &middot; Auto-detects <code>apt</code>, <code>pacman</code>, <code>dnf</code>, <code>brew</code>, and Termux <code>pkg</code>.</sub>

### Direct via Node.js (`npx` / `npm`)
If you already have **Node.js 18+** and **Git** installed:

```bash
# Try immediately without installing
npx github:KiyoKun01/ani-ex

# Or install globally in one command
npm install -g git+https://github.com/KiyoKun01/ani-ex.git
```

Then run `ani-ex` anywhere!

<details>
<summary><strong>Manual Install &amp; Platform Notes (Scoop, Homebrew, Linux, Termux, Bun)</strong></summary>

#### Prerequisites
| Dependency | Purpose | Required |
|:---|:---|:---:|
| **Node.js** (v18+) | JavaScript runtime | Yes |
| **mpv** / **VLC** / **IINA** / **mpv-android** | Video playback (streams) | Yes (for watching) |
| **ffmpeg** | Remuxing HLS downloads to `.mp4` cleanly | Recommended |
| **chafa** | Terminal poster art (Sixel HD default) | Optional |

#### Manual Clone by Platform
```powershell
# Windows (PowerShell + Scoop)
scoop install nodejs mpv chafa ffmpeg git
git clone https://github.com/KiyoKun01/ani-ex "$env:USERPROFILE\ani-ex"
cd "$env:USERPROFILE\ani-ex"
npm install && npm link
```

```bash
# Linux (choose your package manager)
sudo apt update && sudo apt install -y nodejs npm git mpv chafa ffmpeg   # Ubuntu/Debian
sudo pacman -S nodejs npm git mpv chafa ffmpeg                         # Arch
sudo dnf install nodejs npm git mpv chafa ffmpeg                       # Fedora

git clone https://github.com/KiyoKun01/ani-ex ~/ani-ex
cd ~/ani-ex && npm install && npm link   # or: sudo npm install -g .
```

```bash
# macOS (Homebrew) - also auto-detects IINA or VLC
brew install node git mpv chafa ffmpeg
git clone https://github.com/KiyoKun01/ani-ex ~/ani-ex
cd ~/ani-ex && npm install && npm link
```

```bash
# Android (Termux) - pair with mpv-android or VLC for Android
pkg update && pkg upgrade -y
pkg install -y nodejs-lts git mpv ffmpeg chafa
termux-setup-storage   # optional: saves downloads to shared Downloads/ani-ex
git clone https://github.com/KiyoKun01/ani-ex ~/ani-ex
cd ~/ani-ex && npm install && npm link
```

#### Note on `bun link` vs `npm link`
With **Bun**, run `bun link` **with no package name** inside the cloned `ani-ex` folder (`bun link ani-ex` only links into another project):
```bash
cd ani-ex && bun install && bun link
```

</details>

---

## Features

- **Fluid Website Poster Grid (`1 Home`)** - Portrait `2:3` **Sixel HD** posters (`chafa`) with zero-flicker cursor highlight, automatic window-resize column/row scaling, and infinite auto-load catalog pagination (`All` / `Sub` / `Dub` / `Trending` / `Random`).
- **Instant HTTP Streaming (Embedded Anivault-API)** - Streams HLS (`.m3u8` + `.vtt` subtitles) and direct `.mp4` mirrors via `MegaPlay Direct`, `Anikoto`, `AnimeHeaven`, and `DesiDub` (Hindi/regional audio) through a built-in local HTTP proxy.
- **Optional Self-Hosted Backend** - Runs cleanly offline-from-proxy out of the box, or points to your own remote instance via `ANIVAULT_API_URL` or `~/.aniex/config.json`.
- **Continue Watching & Episode Progress** - Persists watch progress in `~/.aniex/history.json` with a top **Continue Watching** strip on Home and `[✓]` / `[▶ Last]` episode markers in Details.
- **In-Place Playback & Queue Downloads** - Step straight to next (`n` / `]`) or previous (`[` / `P`) episodes without leaving Details, or press `d` to queue background HLS/MP4 + `.vtt` downloads in `4 Queue` (plus headless `ani-ex dl`).
- **Fast Startup & Low Footprint** - Stale-while-revalidate Home catalog cache, pooled async poster rendering, switchable **Text Only** (`off`) image mode, and 3 curated themes (`Tokyo Slate`, `Hermes Mono`, `Catppuccin Velvet`) selectable anytime with `:`.
- **Cross-Platform Players & Controls** - Auto-detects `mpv`, `IINA`, `VLC`, `mpv-android`, and `VLC Android` intents on Termux; supports Arrow keys, mouse, Vim navigation (`hjkl`, `g`/`G`), and an interactive `[?]` help modal.

---

## Usage

### Interactive TUI
```bash
ani-ex
```
Optional launch flags:
- `ani-ex --no-images` - Text Only poster cards (ideal over SSH or slow terminals)
- `ani-ex --no-anim` - Preserved compatibility flag (TUI already renders without idle ticker loops)
- `ani-ex --api https://your-anivault-api.up.railway.app` - Override Anivault-API base URL

### Headless CLI Mode (Servers / Automation / Media Stacks)
```bash
# Search catalog
ani-ex search "Frieren"
ani-ex search "Naruto" --json

# Inspect metadata & episode count (by AniList ID or title)
ani-ex info 154587

# Download episode(s) directly without TUI
ani-ex dl "Frieren" --ep 1 --type sub
ani-ex dl 20 --ep 1-12 --type dub --quality 1080p --out ~/Media/Anime/Naruto
ani-ex dl "One Piece" --ep 1100,1101 --source animeheaven

# Stream an episode directly in mpv/vlc
ani-ex watch "Frieren" --ep 5 --type sub --player mpv

# Manage watch history
ani-ex history
ani-ex history --clear

# Persist defaults (~/.aniex/config.json)
ani-ex config --download-dir ~/Anime --player mpv --images sixel
ani-ex config --images off --theme velvet
ani-ex config --api-url https://your-anivault-api.up.railway.app
```

---

## Keybindings (TUI)

### Global
| Key | Action |
|:---:|:---|
| `?` | Open interactive keybinding cheatsheet |
| `:` | Open runtime settings (Theme, Sixel HD / Text Only, Player, Audio) |
| `1` / `2` / `3` / `4` | Switch `Home` / `Search` / `Details` / `Queue` |
| `/` | Open Search |
| `r` | Refresh active view (bypasses Home cache) |
| `b` / `Esc` / `Backspace` | Go back / dismiss modal |
| `q` / `Ctrl+C` | Quit |

### `1 Home` (Website Grid)
| Key | Action |
|:---:|:---|
| `Up` `Down` `Left` `Right` / `hjkl` | Navigate poster grid & Continue Watching strip |
| `g` / `G` | Jump to first / last card on page |
| `Tab` | Cycle catalog filter (`All` &rarr; `Sub` &rarr; `Dub` &rarr; `Trending` &rarr; `Random`) |
| `,` / `.` (`[` / `]`) | Previous / Next catalog page (`< 1/N >`) |
| `Enter` / `i` / `w` | Open Series Details (or resume from Continue Watching) |
| `x` | Remove highlighted item from Continue Watching |

### `2 Search` &amp; `4 Queue`
| Screen | Key | Action |
|:---:|:---:|:---|
| **Search** | `/` | Focus & edit search query |
| **Search** | `Up` `Down` + `Enter` | Browse matches & open Details |
| **Search** | `c` | Clear recent searches |
| **Queue** | `Tab` | Switch Downloads &harr; History |
| **Queue** | `c` / `x` | Clear completed jobs / remove selected history item |

### `3 Details` (Metadata + Episodes + Streams)
| Key | Action |
|:---:|:---|
| `Up` `Down` / `k` `j` | Browse episodes or stream servers |
| `Left` `Right` | Switch focus between Episodes and Streams panes |
| `Enter` | Resolve &amp; launch playback (records Continue Watching) |
| `n` / `]` and `[` / `P` | Next / Previous episode in place |
| `f` | Jump to episode number |
| `i` | Collapse / expand Series Details header |
| `d` | Queue episode download in background (`4 Queue`) |
| `Tab` | Toggle `SUB` / `DUB` |
| `D` | Load Hindi / Regional Dub (`DesiDub`) streams |
| `p` | Cycle player (`mpv` / `vlc` / `iina` / `mpv-android` / `vlc-android`) |

---

## Configuration

Saved at `~/.aniex/config.json` (and watch progress at `~/.aniex/history.json`):

```json
{
  "player": "mpv",
  "recentSearches": [],
  "apiUrl": "",
  "imageProtocol": "sixel",
  "theme": "tokyo",
  "defaultAudio": "sub",
  "downloadDir": ""
}
```

| Key | Values | Default | Description |
|:---|:---|:---:|:---|
| `player` | `"mpv"` \| `"vlc"` \| `"iina"` \| `"mpv-android"` \| `"vlc-android"` | `"mpv"` | Preferred video player (auto-detected fallback if absent) |
| `imageProtocol` | `"sixel"` \| `"off"` | `"sixel"` | `sixel` HD poster art (when `chafa` installed) or `off` (Text Only) |
| `theme` | `"tokyo"` \| `"mono"` \| `"velvet"` | `"tokyo"` | Color palette preset |
| `defaultAudio` | `"sub"` \| `"dub"` \| `"hindi"` | `"sub"` | Default audio track mode |
| `apiUrl` | `string` | `""` | Optional external Anivault-API URL (uses embedded engine when empty) |
| `downloadDir` | `string` | `~/Downloads/ani-ex` | Directory for downloaded episodes (uses Android shared Downloads on Termux) |

---

## Architecture

```
ani-ex/
├── package.json
├── .gitattributes                # Enforces LF line endings for cross-platform #!/usr/bin/env node
├── install.ps1                   # Windows one-line PowerShell installer
├── install.sh                    # Linux / macOS / Termux one-line installer
├── README.md
├── assets/
│   ├── ani-ex-logo.svg           # Canonical transparent brand mark (64x64 viewBox)
│   ├── ani-ex-logo.png           # Straight-alpha 512x512 icon
│   ├── ani-ex-wordmark.svg       # Custom vector path wordmark + emblem
│   ├── ani-ex-wordmark.png       # 2x straight-alpha wordmark (960x256)
│   ├── ani-ex-banner.png         # Home grid showcase banner (transparent shadow)
│   ├── ani-ex-search.png         # Framed Search screen capture (transparent shadow)
│   └── ani-ex-details.png        # Framed Details & Streams capture (transparent shadow)
└── src/
    ├── index.js                  # Entry point, flag parsing, TUI screen manager
    ├── cli.js                    # Headless CLI (search, info, dl, watch, history, config)
    ├── api/
    │   ├── provider.js           # Unified metadata (AniList/MAL) & Anivault stream provider
    │   └── anivault/             # Pure-JS Anivault-API engine (Anikoto, MegaPlay, AnimeHeaven, DesiDub, MAL)
    ├── ui/
    │   ├── theme.js              # Curated palettes (tokyo/mono/velvet), Unicode BOX glyphs, tag escaping
    │   ├── poster.js             # Viewport-clipped Sixel HD poster coordinator
    │   ├── queue.js              # Observable background download job store
    │   ├── components.js         # Grid metrics, pill badges, modals (Help & Runtime Settings)
    │   ├── layout.js             # Slim 1-line navbar + keybar and view lifecycle controller
    │   ├── home.js               # Paginated website poster grid + Continue strip
    │   ├── search.js             # Full-width catalog search + recent pills
    │   ├── detail.js             # Post-selection Details + in-place Episodes & Streams
    │   └── queueView.js          # Downloads progress & Continue Watching history
    └── utils/
        ├── config.js             # ~/.aniex/config.json
        ├── history.js            # ~/.aniex/history.json (Continue Watching)
        ├── downloader.js         # Direct MP4 & HLS downloader (ffmpeg + pure-Node fallback)
        ├── image.js              # Async pooled chafa renderer (Sixel HD default, Text Only option)
        ├── player.js             # Windows/Linux/macOS/Termux player launcher
        └── proxy.js              # Local HLS, MP4 Range, and SRT->VTT subtitle proxy
```

---

## License

This project is licensed under the **MIT License** - see [LICENSE](LICENSE).

## Disclaimer

ANI-EX is a personal terminal utility. It does not host or distribute copyrighted video files. All metadata and stream links are resolved dynamically from third-party public sources. Please support creators through official platforms where available.

<p align="center">
  <a href="https://github.com/KiyoKun01/ani-ex/pulls"><img src="https://img.shields.io/badge/PRs-welcome-brightgreen.svg" alt="PRs Welcome"></a>
  <a href="https://github.com/KiyoKun01/ani-ex/releases/tag/v1.0.0"><img src="https://img.shields.io/badge/version-1.0.0-blue.svg" alt="Version"></a>
  <a href="LICENSE"><img src="https://img.shields.io/badge/license-MIT-blue.svg" alt="License"></a>
  <br>
  <img src="https://img.shields.io/badge/runtime-node.js-brightgreen.svg" alt="Node.js">
  <img src="https://img.shields.io/badge/os-windows-brightgreen.svg" alt="Windows">
  <br>
  <a href="https://github.com/KiyoKun01"><img src="https://img.shields.io/badge/lead-KiyoKun-lightblue.svg" alt="Lead KiyoKun"></a>
</p>

<h1 align="center">
  ANI-EX
</h1>

<p align="center">
  <strong>Anime streaming TUI — watch anime directly from your terminal.</strong>
</p>

<p align="center">
  A premium, feature-rich terminal user interface for browsing, searching, and streaming anime.<br/>
  Built with <a href="https://github.com/embark-theme/neo-blessed">neo-blessed</a>, powered by <a href="https://anilist.co">AniList</a> + <a href="https://github.com/yjl9903/AnimeGarden">AnimeGarden</a> + <a href="https://github.com/webtorrent/webtorrent">WebTorrent</a>.
</p>

## Demo

https://github.com/user-attachments/assets/08a74126-71aa-467e-8ac9-84b8f4ceeb18

---

## Table of Contents

- [Features](#features)
- [Prerequisites](#prerequisites)
- [Installation](#installation)
  - [1. Install Scoop](#1-install-scoop-if-not-already-installed)
  - [2. Install dependencies via Scoop](#2-install-dependencies-via-scoop)
  - [3. Clone and install](#3-clone-and-install)
  - [4. Run](#4-run)
  - [Global Installation (optional)](#global-installation-optional)
- [Usage](#usage)
  - [Navigation Flow](#navigation-flow)
- [Keybindings](#keybindings)
  - [Global](#global)
  - [Home Screen](#home-screen)
  - [Search Screen](#search-screen)
  - [Detail Screen](#detail-screen)
  - [Player Screen](#player-screen)
- [Architecture](#architecture)
  - [Layer Overview](#layer-overview)
  - [Data Flow](#data-flow)
- [Terminal Recommendations](#terminal-recommendations)
  - [Recommended Terminals](#recommended-terminals)
- [Configuration](#configuration)
- [Contributing](#contributing)
- [License](#license)
- [Disclaimer](#disclaimer)

---

## Features

- **Rich Home Dashboard** — Spotlight carousel, trending anime, and latest releases with auto-rotating highlights
- **Sixel Image Rendering** — Anime poster art rendered directly in the terminal via [chafa](https://hpjansson.org/chafa/) with intelligent caching
- **Instant Search** — Search AniList's full catalog with recent search history and top airing suggestions
- **Episode Browser** — Detailed anime info panel with episode lists, genre tags, and SUB/DUB toggle
- **Torrent Streaming** — Stream episodes via [WebTorrent](https://webtorrent.io/) in [mpv](https://mpv.io/) (default) or [VLC](https://www.videolan.org/) — no Cloudflare issues
- **Premium Design** — Deep purple/indigo color palette, gradient accents, box-drawing UI, and smooth animations
- **Keyboard-First Navigation** — Full vim-style navigation with contextual status bar hints
- **Responsive Layout** — Full re-render on terminal resize with no visual artifacts
- **Persistent Config** — Player preference and search history saved to `~/.aniex/config.json`

## Prerequisites

| Dependency | Purpose | Required |
|:---|:---|:---:|
| [Node.js](https://nodejs.org/) (v18+) | JavaScript runtime | Yes |
| [Scoop](https://scoop.sh/) | Windows package manager (for installing tools) | Yes |
| [mpv](https://mpv.io/) | Video player (default) | Yes* |
| [VLC](https://www.videolan.org/) | Video player (fallback) | Optional |
| [chafa](https://hpjansson.org/chafa/) | Terminal image rendering (Sixel) | Optional |

> \* At least one video player (mpv or VLC) is required for playback.  
> chafa is optional but **highly recommended** for poster art in the home screen.

## Installation

### 1. Install Scoop (if not already installed)

Open PowerShell and run:

```powershell
Set-ExecutionPolicy -ExecutionPolicy RemoteSigned -Scope CurrentUser
Invoke-RestMethod -Uri https://get.scoop.sh | Invoke-Expression
```

### 2. Install dependencies via Scoop

```powershell
# Install Node.js runtime
scoop install nodejs

# Install chafa for terminal anime posters
scoop bucket add extras
scoop install chafa

# Install video player (at least one is required)
scoop install mpv     # Recommended
scoop install vlc     # Optional fallback
```

### 3. Clone and install

```powershell
git clone https://github.com/KiyoKun01/ani-ex
cd ani-ex
npm install
```

### 4. Run

```powershell
npm start
```

Or run directly:

```powershell
node src/index.js
```

### Global Installation (optional but recommended)

To install `ani-ex` as a global command:

```powershell
npm link
```

Then run from anywhere:

```powershell
ani-ex
```

## Usage

Launch the app and you'll land on the **Home** screen with three sections:

| Section | Description |
|:---|:---|
| **Spotlight** | Auto-rotating featured anime with poster art and synopsis |
| **Trending Now** | Horizontally scrollable grid of popular anime cards |
| **Latest Releases** | Recently aired episodes with episode numbers |

Use arrow keys to navigate between sections and cards, press **Enter** to view details, or press **/** to jump into search.

### Navigation Flow

```
Home --> Search --> Detail --> Player
  ^        ^         ^
  |________|_________|  (press b to go back)
```

## Keybindings

### Global

| Key | Action |
|:---:|:---|
| `q` / `Ctrl+C` | Quit application |
| `/` | Open search / focus search bar |
| `r` | Refresh current screen |
| `b` | Go back to previous screen |

### Home Screen

| Key | Action |
|:---:|:---|
| `Up` `Down` | Navigate between sections (Spotlight > Trending > Latest) |
| `Left` `Right` | Scroll through anime cards |
| `Enter` | Select anime, go to Detail screen |

### Search Screen

| Key | Action |
|:---:|:---|
| `/` | Focus search input |
| `Esc` | Exit search input / unfocus |
| `Up` `Down` | Navigate results |
| `Enter` | Select result, go to Detail screen |
| `c` | Clear search history |
| `h` | Go to Home |

### Detail Screen

| Key | Action |
|:---:|:---|
| `Up` `Down` | Navigate episode list |
| `Tab` | Toggle SUB / DUB mode |
| `Enter` | Select episode, go to Player |

### Player Screen

| Key | Action |
|:---:|:---|
| `Up` `Down` | Select torrent source |
| `Enter` | Launch in video player (mpv/VLC) |
| `p` | Change the default video player (mpv/VLC) |

## Architecture

```
ani-ex/
├── package.json              # Project manifest & scripts
├── .gitignore                # Git ignore rules
├── README.md                 # User-facing documentation
├── PRD.md                    # Product requirements & design decisions
├── LICENSE                   # MIT License
├── CONTRIBUTING.md           # Contribution guidelines
│
├── src/
│   ├── index.js              # Entry point, screen manager, navigation stack
│   │
│   ├── api/
│   │   ├── provider.js       # Unified data provider (AniList + AnimeGarden)
│   │   └── torrent.js        # WebTorrent streaming client
│   │
│   ├── ui/
│   │   ├── components.js     # Design system (colors, box-drawing, widgets)
│   │   ├── layout.js         # Main layout shell (header, content, status bar)
│   │   ├── home.js           # Home screen (spotlights, trending, latest)
│   │   ├── search.js         # Search results screen
│   │   ├── detail.js         # Anime detail & episode list screen
│   │   └── player.js         # Player selection & stream source picker
│   │
│   └── utils/
│       ├── config.js         # Persistent config (~/.aniex/config.json)
│       ├── image.js          # Image rendering via chafa
│       ├── player.js         # mpv/VLC launcher with torrent support
│       └── proxy.js          # Local HTTP proxy for HLS stream decoding
│
└── tests/
    └── test-api.mjs          # API integration tests (npm test)
```

### Layer Overview

| Layer | Files | Responsibility |
|:---|:---|:---|
| **Entry & Routing** | `index.js` | Navigation stack, screen lifecycle, resize handling |
| **API** | `api/provider.js`, `api/torrent.js` | AniList metadata, AnimeGarden magnets, WebTorrent streaming |
| **UI** | `ui/*.js` | Terminal rendering, layout, components, keyboard navigation |
| **Utils** | `utils/*.js` | Config persistence, image rendering, player spawning, proxy |

### Data Flow

```mermaid
graph LR
    A[Home Screen] -->|Select anime| B[Detail Screen]
    A -->|Press /| C[Search Screen]
    C -->|Select result| B
    B -->|Select episode| D[Player Screen]
    D -->|Launch| E[mpv / VLC]
    
    F[AniList API] -.->|search, episodes, home data| A
    G[AnimeGarden API] -.->|magnet links| D
    H[WebTorrent] -.->|localhost stream| E
    I[chafa] -.->|Sixel art| A
```

## Terminal Recommendations

For the best experience, use a terminal that supports:

- **Truecolor** (24-bit color) — Required for the full color palette
- **Sixel graphics** — Required for poster art rendering
- **Unicode** — Required for box-drawing characters and icons

### Recommended Terminals

| Terminal | Truecolor | Sixel | Notes |
|:---|:---:|:---:|:---|
| **Windows Terminal** | Yes | Yes | Best experience on Windows |
| **WezTerm** | Yes | Yes | Cross-platform, excellent Sixel support |
| **Kitty** | Yes | No | Uses its own image protocol |
| **iTerm2** | Yes | Yes | macOS only |

## Configuration

ANI-EX stores its configuration at `~/.aniex/config.json`:

```json
{
  "player": "mpv",
  "recentSearches": ["Naruto", "One Piece"]
}
```

| Key | Values | Default | Description |
|:---|:---|:---:|:---|
| `player` | `"mpv"` \| `"vlc"` | `"mpv"` | Preferred video player |
| `recentSearches` | `string[]` | `[]` | Last 5 search queries |

## Contributing

Contributions are welcome! Since the project is not entirely stable yet and there might still be some bugs, anyone who wants to contribute is highly appreciated.

Please see our [Contribution Guidelines](CONTRIBUTING.md) for more details on how to get started.

## License

This project is licensed under the **MIT License** — see the [LICENSE](LICENSE) file for details.

## Disclaimer

ANI-EX is a tool for personal use. It does not host or distribute any anime content. All streams are fetched from third-party providers via torrent. Please support the official anime industry by purchasing licensed content.

---

<p align="center">
  <strong>Made by <a href="https://github.com/KiyoKun01">KiyoKun</a></strong>
</p>

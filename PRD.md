# ANI-EX — Product Requirements Document

## Overview
ANI-EX is a terminal-based anime streaming TUI (Text User Interface) that provides a premium, website-like experience for discovering and watching anime directly from the command line.

## Architecture

### Data Flow
```
User Search → AniList API (metadata) → Episode Selection → AnimeGarden API (magnet links) → WebTorrent (local HTTP server) → mpv/VLC (playback)
```

### Technology Stack
| Layer        | Technology       | Purpose                                    |
|-------------|------------------|--------------------------------------------|
| Metadata    | AniList GraphQL  | Search, episode lists, home screen data    |
| Streams     | AnimeGarden API  | Fetch magnet links (Nyaa.si mirror)        |
| Playback    | WebTorrent       | Stream torrents via local HTTP server      |
| Player      | mpv / VLC        | External video playback                    |
| TUI         | neo-blessed      | Terminal UI framework                      |
| HTTP Client | got-scraping     | TLS fingerprint spoofing (AnimeGarden)     |
| Images      | chafa            | Terminal image rendering (optional)        |

### File Structure
```
ani-ex/
├── package.json              # Project manifest & scripts
├── .gitignore                # Git ignore rules
├── README.md                 # User-facing documentation
├── LICENSE                   # MIT License
├── CONTRIBUTING.md           # Contribution guidelines
│
├── src/
│   ├── index.js              # Entry point, screen manager, navigation stack
│   │
│   ├── api/
│   │   ├── provider.js       # Unified data provider (AniList + AnimeGarden)
│   │   │                     #   - search()           → AniList search
│   │   │                     #   - getEpisodeList()    → AniList anime details
│   │   │                     #   - getPlayableStreams() → AnimeGarden magnets
│   │   │                     #   - getHomeData()       → AniList trending/popular
│   │   └── torrent.js        # WebTorrent streaming client
│   │                         #   - streamTorrent()     → magnet → localhost URL
│   │                         #   - closeTorrent()      → cleanup on player exit
│   │                         #   - shutdown()          → destroy client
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
```

## Key Design Decisions

### Why AniList instead of Jikan/MAL?
Jikan (MAL wrapper) was experiencing frequent 504 Gateway Timeouts. AniList's native GraphQL API is more reliable and provides richer data in fewer requests.

### Why AnimeGarden + WebTorrent instead of direct streaming?
All mainstream anime streaming sites (Gogoanime, Hianime, KickAssAnime, etc.) have deployed aggressive Cloudflare protection that blocks both standard HTTP scrapers and headless browsers (Puppeteer with stealth). Torrent-based streaming via AnimeGarden completely bypasses this problem.

### Why got-scraping for AnimeGarden but fetch for AniList?
AnimeGarden may have Cloudflare protection requiring TLS fingerprint spoofing (provided by got-scraping). AniList is a public GraphQL API with no bot protection, so native `fetch` is simpler and more reliable.

## Dependencies (3 production)
- `neo-blessed` — Terminal UI framework
- `got-scraping` — HTTP client with TLS fingerprint spoofing
- `webtorrent` — BitTorrent streaming client

## External Requirements
- **mpv** (required) or **VLC** (fallback) — for video playback
- **chafa** (optional) — for terminal image rendering

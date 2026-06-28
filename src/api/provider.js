// ─── Animetsu Provider ───────────────────────────────────────────
// Uses animetsu.net API with got-scraping for TLS fingerprint spoofing
// to bypass Cloudflare protection without needing a proxy server.

import { gotScraping } from 'got-scraping';

const BASE = 'https://animetsu.net/v2/api';
const PROXY = 'https://swiftstream.top/proxy';

/**
 * Make an API request to Animetsu with browser-like TLS fingerprint
 */
async function api(path) {
  const url = `${BASE}/anime/${path}`;
  const response = await gotScraping({
    url,
    headers: {
      'Referer': 'https://animetsu.net/',
      'Origin': 'https://animetsu.net',
    },
    responseType: 'json',
  });
  return response.body;
}

// ─── Unified Search ──────────────────────────────────────────────
export async function search(query, mode = 'sub') {
  try {
    const data = await api(`search/?query=${encodeURIComponent(query)}`);
    if (data?.results?.length > 0) {
      return data.results.map(a => ({
        id: a.id,
        name: a.title?.english || a.title?.romaji || 'Unknown',
        subEpisodes: a.total_eps || 0,
        dubEpisodes: 0,
        _provider: 'animetsu',
      }));
    }
  } catch (err) {
    console.warn('Animetsu search failed:', err.message);
  }
  return [];
}

// ─── Unified Episode List ────────────────────────────────────────
export async function getEpisodeList(showId, mode = 'sub') {
  try {
    const [info, eps] = await Promise.all([
      api(`info/${showId}`),
      api(`eps/${showId}`),
    ]);

    const episodes = (Array.isArray(eps) ? eps : []).map((ep, i) => ({
      episodeString: String(ep.ep_num),
      title: ep.name || null,
      number: ep.ep_num,
      isFiller: ep.is_filler || false,
      _provider: 'animetsu',
    }));

    const meta = {
      name: info?.title?.english || info?.title?.romaji || 'Unknown',
      englishName: info?.title?.english || '',
      description: info?.description
        ? info.description.replace(/<[^>]*>?/gm, '').replace(/\(Source:.*?\)/gi, '').trim()
        : '',
      type: info?.format || info?.type || 'TV',
      status: info?.status || '',
      genres: info?.genres || [],
      studios: (info?.studios || []).map(s => typeof s === 'string' ? s : s.name).filter(Boolean),
      score: info?.average_score ? (info.average_score / 10).toFixed(1) : null,
      thumbnail: info?.cover_image?.large || info?.cover_image?.medium || null,
    };

    return { episodes, meta };
  } catch (err) {
    console.warn('Animetsu episode fetch failed:', err.message);
  }
  return { episodes: [], meta: null };
}

// ─── Unified Stream Fetcher ──────────────────────────────────────
export async function getPlayableStreams(showId, episodeString, mode = 'sub') {
  try {
    // First get available servers
    const servers = await api(`servers/${showId}/${episodeString}`);
    const allStreams = [];

    // Try each server to get sources
    const serverList = Array.isArray(servers) ? servers : [];
    // Put the default server first
    serverList.sort((a, b) => (b.default ? 1 : 0) - (a.default ? 1 : 0));

    for (const server of serverList) {
      try {
        const sourceType = mode === 'dub' ? 'dub' : 'sub';
        const data = await api(`oppai/${showId}/${episodeString}?server=${server.id}&source_type=${sourceType}`);

        if (data?.sources?.length > 0) {
          for (const src of data.sources) {
            // Resolve the URL: if need_proxy or relative path, prepend proxy
            let streamUrl = src.url;
            if (src.need_proxy && !streamUrl.startsWith('http')) {
              streamUrl = PROXY + (streamUrl.startsWith('/') ? streamUrl : `/${streamUrl}`);
            } else if (!streamUrl.startsWith('http')) {
              streamUrl = PROXY + (streamUrl.startsWith('/') ? streamUrl : `/${streamUrl}`);
            }

            allStreams.push({
              quality: src.quality || 'auto',
              url: streamUrl,
              type: (src.type === 'video/mpegurl' || streamUrl.includes('.m3u8')) ? 'm3u8' : 'mp4',
              provider: 'animetsu',
              providerName: `Animetsu (${server.id})`,
              referer: 'https://animetsu.net/',
              subtitles: (data.subs || []).map(s => ({
                url: s.url?.startsWith('http') ? s.url : (PROXY + (s.url?.startsWith('/') ? s.url : `/${s.url}`)),
                lang: s.lang || 'English',
              })),
            });
          }
        }
      } catch {
        // Skip failed servers silently
      }
    }

    return allStreams;
  } catch (err) {
    console.warn('Animetsu stream fetch failed:', err.message);
  }
  return [];
}

// ─── Home Data ───────────────────────────────────────────────────
import fs from 'fs';
import path from 'path';
import os from 'os';

const CACHE_FILE = path.join(os.homedir(), '.aniex', 'home_cache.json');

let cachedHomeData = null;
let homeDataPromise = null;

export async function getHomeData(forceRefresh = false) {
  if (forceRefresh) {
    cachedHomeData = null;
    homeDataPromise = null;
  }
  
  if (cachedHomeData) return cachedHomeData;
  if (homeDataPromise) return homeDataPromise;

  // Try to load from disk cache first if not forcing refresh
  if (!forceRefresh) {
    try {
      if (fs.existsSync(CACHE_FILE)) {
        const stat = fs.statSync(CACHE_FILE);
        // Use cache if less than 15 minutes old (900000ms)
        if (Date.now() - stat.mtimeMs < 900000) {
          cachedHomeData = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
          return cachedHomeData;
        }
      }
    } catch (err) {
      // Ignore cache read errors
    }
  }

  homeDataPromise = (async () => {
    let latestRaw = [];
    try {
      // Fetch just 1 page of 40 items to significantly speed up startup
      const page = await api('recent?page=1&per_page=40');
      if (page?.results) {
        latestRaw.push(...page.results);
      }
    } catch (err) {
      console.warn('Animetsu home fetch failed:', err.message);
    }

    // Deduplicate by ID
    const seen = new Set();
    const deduped = [];
    for (const a of latestRaw) {
      const key = a.id || a.anilist_id;
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push({
          id: a.id,
          name: a.title?.english || a.title?.romaji || 'Unknown',
          episode: a.ep_num || null,
          imageUrl: a.cover_image?.large || a.cover_image?.medium || null,
          synopsis: a.description
            ? a.description.replace(/<[^>]*>?/gm, '').replace(/\(Source:.*?\)/gi, '').trim()
            : '',
          status: a.status || 'Airing',
          type: a.format || 'TV',
          score: a.average_score ? (a.average_score / 10).toFixed(1) : null,
        });
      }
    }

    // Split into sections for the home screen
    const spotlights = deduped.slice(0, 5);
    const remaining = deduped.slice(5);
    const mid = Math.floor(remaining.length / 2);
    const latest = remaining.slice(0, mid);
    const trending = remaining.slice(mid);

    cachedHomeData = { spotlights, trending, latest };

    // Save to disk cache
    try {
      const dir = path.dirname(CACHE_FILE);
      if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
      fs.writeFileSync(CACHE_FILE, JSON.stringify(cachedHomeData), 'utf-8');
    } catch (err) {
      // Ignore cache write errors
    }

    return cachedHomeData;
  })();

  return homeDataPromise;
}


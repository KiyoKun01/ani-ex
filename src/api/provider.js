import fs from 'fs';
import path from 'path';
import os from 'os';
import { gotScraping } from 'got-scraping';

// ─── AniList API Metadata Provider ───────────────────────────────
// Rate limit: AniList allows 30 req/min per IP. We add retry + backoff.
let lastAnilistCall = 0;
const ANILIST_MIN_INTERVAL = 1200; // ms between calls (AniList allows 30/min)

async function anilistApi(query, variables = {}, retries = 3) {
  // Throttle: ensure minimum interval between calls
  const now = Date.now();
  const elapsed = now - lastAnilistCall;
  if (elapsed < ANILIST_MIN_INTERVAL) {
    await new Promise(r => setTimeout(r, ANILIST_MIN_INTERVAL - elapsed));
  }
  lastAnilistCall = Date.now();

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Accept': 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(10000),
      });

      // AniList returns 429 on rate limit
      if (response.status === 429) {
        const retryAfter = parseInt(response.headers.get('retry-after') || '3', 10);
        await new Promise(r => setTimeout(r, retryAfter * 1000));
        lastAnilistCall = Date.now();
        continue;
      }

      const body = await response.json();

      // Check for errors in response body
      if (body?.errors?.length > 0 && !body.data) {
        if (attempt < retries) {
          await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
          lastAnilistCall = Date.now();
          continue;
        }
        return null;
      }

      return body.data;
    } catch (err) {
      if (attempt < retries) {
        await new Promise(r => setTimeout(r, 1500 * (attempt + 1)));
        lastAnilistCall = Date.now();
        continue;
      }
      console.warn(`AniList API error:`, err.message);
      return null;
    }
  }
  return null;
}

// ─── Unified Search ──────────────────────────────────────────────
export async function search(searchQuery, mode = 'sub') {
  const query = `
    query ($search: String) {
      Page (page: 1, perPage: 20) {
        media (search: $search, type: ANIME, sort: SEARCH_MATCH) {
          id
          title {
            romaji
            english
          }
          episodes
        }
      }
    }
  `;
  try {
    const data = await anilistApi(query, { search: searchQuery });
    if (data?.Page?.media?.length > 0) {
      return data.Page.media.map(a => ({
        id: a.id,
        name: a.title.english || a.title.romaji || 'Unknown',
        subEpisodes: a.episodes || 0,
        dubEpisodes: 0,
        _provider: 'anilist',
      }));
    }
  } catch (err) {
    console.warn('AniList search failed:', err.message);
  }
  return [];
}

// ─── Unified Episode List ────────────────────────────────────────
export async function getEpisodeList(showId, mode = 'sub') {
  const query = `
    query ($id: Int) {
      Media (id: $id, type: ANIME) {
        id
        title {
          romaji
          english
        }
        description(asHtml: false)
        format
        status
        genres
        studios {
          edges {
            isMain
            node {
              name
            }
          }
        }
        averageScore
        coverImage {
          large
        }
        episodes
      }
    }
  `;
  try {
    const data = await anilistApi(query, { id: parseInt(showId, 10) });
    const infoData = data?.Media;
    
    if (!infoData) return { episodes: [], meta: null };

    // AniList doesn't provide individual episode titles via this endpoint easily, 
    // so we generate standard episodes up to the count.
    let episodes = [];
    if (infoData.episodes > 0) {
        for (let i = 1; i <= infoData.episodes; i++) {
            episodes.push({
                episodeString: String(i),
                title: `Episode ${i}`,
                number: i,
                isFiller: false,
                _provider: 'anilist'
            });
        }
    } else {
        // Fallback for airing/unknown
        for (let i = 1; i <= 24; i++) { // Guessing up to 24 for ongoing
            episodes.push({
                episodeString: String(i),
                title: `Episode ${i}`,
                number: i,
                isFiller: false,
                _provider: 'anilist'
            });
        }
    }

    const meta = {
      name: infoData.title.english || infoData.title.romaji || 'Unknown',
      englishName: infoData.title.english || '',
      description: infoData.description ? infoData.description.replace(/<[^>]*>?/gm, '') : '',
      type: infoData.format || 'TV',
      status: infoData.status || '',
      genres: infoData.genres || [],
      studios: infoData.studios?.edges?.filter(e => e.isMain).map(e => e.node.name) || [],
      score: infoData.averageScore ? String(infoData.averageScore / 10) : null,
      thumbnail: infoData.coverImage?.large || null,
    };

    return { episodes, meta };
  } catch (err) {
    console.warn('AniList episode fetch failed:', err.message);
  }
  return { episodes: [], meta: null };
}

// ─── Unified Stream Fetcher (Torrent Based) ───────────────────────
export async function getPlayableStreams(showId, episodeString, mode = 'sub') {
  try {
    // 1. Get Anime Name from AniList
    const query = `query ($id: Int) { Media (id: $id, type: ANIME) { title { romaji english } } }`;
    const info = await anilistApi(query, { id: parseInt(showId, 10) });
    const showName = info?.Media?.title?.english || info?.Media?.title?.romaji;
    if (!showName) return [];

    // Format query for AnimeGarden
    const epNum = parseInt(episodeString, 10);
    const epStr = epNum < 10 ? `0${epNum}` : `${epNum}`;
    
    let agQuery = `${showName} ${epStr}`;
    if (mode === 'dub') {
      agQuery += ' dub';
    }

    const url = `https://api.animes.garden/resources?search=${encodeURIComponent(`["${agQuery}"]`)}&page=1&pageSize=15`;
    const response = await gotScraping({ url, responseType: 'json', timeout: { request: 8000 } });
    const data = response.body;

    if (data?.resources?.length > 0) {
      return data.resources.map(r => ({
        quality: r.size || 'Unknown',
        url: r.magnet,
        type: 'torrent', 
        provider: 'animegarden',
        providerName: `Nyaa (${r.publisher?.name || 'Unknown'})`,
        referer: '',
        subtitles: [],
        title: r.title,
      }));
    }
    
    // Fallback search
    if (epNum < 10) {
      const fallbackQuery = `${showName} ${epNum}`;
      const fallbackUrl = `https://api.animes.garden/resources?search=${encodeURIComponent(`["${fallbackQuery}"]`)}&page=1&pageSize=10`;
      const fallbackResponse = await gotScraping({ url: fallbackUrl, responseType: 'json', timeout: { request: 8000 } });
      if (fallbackResponse.body?.resources?.length > 0) {
          return fallbackResponse.body.resources.map(r => ({
            quality: r.size || 'Unknown',
            url: r.magnet,
            type: 'torrent',
            provider: 'animegarden',
            providerName: `Nyaa (${r.publisher?.name || 'Unknown'})`,
            referer: '',
            subtitles: [],
            title: r.title,
          }));
      }
    }
  } catch (err) {
    console.warn('AnimeGarden stream fetch failed:', err.message);
  }
  return [];
}

// ─── Home Data ───────────────────────────────────────────────────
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

  if (!forceRefresh) {
    try {
      if (fs.existsSync(CACHE_FILE)) {
        const stat = fs.statSync(CACHE_FILE);
        if (Date.now() - stat.mtimeMs < 3600000) {
          cachedHomeData = JSON.parse(fs.readFileSync(CACHE_FILE, 'utf-8'));
          return cachedHomeData;
        }
      }
    } catch (err) {}
  }

  homeDataPromise = (async () => {
    try {
      const query = `
        query {
          trending: Page(page: 1, perPage: 15) {
            media(type: ANIME, sort: TRENDING_DESC) {
              id title { romaji english } episodes coverImage { large } description(asHtml: false) status format averageScore
            }
          }
          popular: Page(page: 1, perPage: 15) {
            media(type: ANIME, sort: POPULARITY_DESC) {
              id title { romaji english } episodes coverImage { large } description(asHtml: false) status format averageScore
            }
          }
        }
      `;
      const data = await anilistApi(query);
      if (!data) throw new Error('AniList returned no data');
      
      const formatAnime = (a) => ({
        id: a.id,
        name: a.title.english || a.title.romaji || 'Unknown',
        episode: a.episodes || null,
        imageUrl: a.coverImage?.large || null,
        synopsis: a.description ? a.description.substring(0, 150).replace(/<[^>]*>?/gm, '') + '...' : '',
        status: a.status || 'Airing',
        type: a.format || 'TV',
        score: a.averageScore ? String(a.averageScore / 10) : null,
      });

      const trending = (data?.trending?.media || []).map(formatAnime);
      const popular = (data?.popular?.media || []).map(formatAnime);

      const spotlights = popular.slice(0, 5);
      const trendingList = trending.slice(0, 10);
      const latest = popular.slice(5, 15);

      cachedHomeData = { spotlights, trending: trendingList, latest };

      try {
        const dir = path.dirname(CACHE_FILE);
        if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
        fs.writeFileSync(CACHE_FILE, JSON.stringify(cachedHomeData), 'utf-8');
      } catch (err) {}

      return cachedHomeData;
    } catch(err) {
      homeDataPromise = null;
      console.warn('AniList home fetch failed:', err.message);
      return { spotlights: [], trending: [], latest: [] };
    }
  })();

  return homeDataPromise;
}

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

// ─── Media Info Cache & Torrent Helpers ───────────────────────────
const mediaInfoCache = new Map();

function formatBytes(bytes) {
  if (!bytes) return 'Unknown';
  if (typeof bytes === 'string' && /[a-z]/i.test(bytes)) return bytes;
  const num = typeof bytes === 'number' ? bytes : parseInt(bytes, 10);
  if (isNaN(num) || num <= 0) return typeof bytes === 'string' ? bytes : 'Unknown';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB'];
  const i = Math.floor(Math.log(num) / Math.log(1024));
  return (num / Math.pow(1024, i)).toFixed(1) + ' ' + units[i];
}

function parseNyaaRss(xml) {
  const items = [];
  const itemMatches = xml.match(/<item>[\s\S]*?<\/item>/g) || [];
  
  for (const itemXml of itemMatches) {
    const titleMatch = itemXml.match(/<title><!\[CDATA\[(.*?)\]\]><\/title>/) || itemXml.match(/<title>(.*?)<\/title>/);
    const infoHashMatch = itemXml.match(/<nyaa:infoHash>(.*?)<\/nyaa:infoHash>/);
    const sizeMatch = itemXml.match(/<nyaa:size>(.*?)<\/nyaa:size>/);
    const seedersMatch = itemXml.match(/<nyaa:seeders>(.*?)<\/nyaa:seeders>/);

    const title = titleMatch ? titleMatch[1].trim() : '';
    const infoHash = infoHashMatch ? infoHashMatch[1].trim() : '';
    const size = sizeMatch ? sizeMatch[1].trim() : 'Unknown';
    const seeders = seedersMatch ? parseInt(seedersMatch[1], 10) : 0;

    if (infoHash) {
      const magnet = `magnet:?xt=urn:btih:${infoHash}&dn=${encodeURIComponent(title)}&tr=http%3A%2F%2Fnyaa.tracker.wf%3A7777%2Fannounce&tr=udp%3A%2F%2Fopen.stealth.si%3A80%2Fannounce&tr=udp%3A%2F%2Ftracker.opentrackr.org%3A1337%2Fannounce&tr=udp%3A%2F%2Fexodus.desync.com%3A6969%2Fannounce&tr=udp%3A%2F%2Ftracker.torrent.eu.org%3A451%2Fannounce`;
      
      items.push({
        quality: formatBytes(size),
        url: magnet,
        type: 'torrent',
        provider: 'animegarden',
        providerName: `Nyaa (${seeders} seeds)`,
        referer: '',
        subtitles: [],
        title: title,
        seeders: seeders,
      });
    }
  }

  items.sort((a, b) => (b.seeders || 0) - (a.seeders || 0));
  return items;
}

async function searchGarden(terms) {
  try {
    const url = `https://api.animes.garden/resources?search=${encodeURIComponent(JSON.stringify(terms))}&page=1&pageSize=15`;
    const res = await gotScraping({ url, responseType: 'json', timeout: { request: 6000 } });
    if (res.body?.resources?.length > 0) {
      return res.body.resources.map(r => ({
        quality: formatBytes(r.size),
        url: r.magnet,
        type: 'torrent',
        provider: 'animegarden',
        providerName: `Nyaa (${r.publisher?.name || 'Unknown'})`,
        referer: '',
        subtitles: [],
        title: r.title,
        seeders: 1,
      }));
    }
  } catch (err) {}
  return [];
}

async function searchNyaa(searchQuery) {
  try {
    const url = `https://nyaa.si/?page=rss&q=${encodeURIComponent(searchQuery)}&c=1_2&f=0`;
    const res = await gotScraping({ url, timeout: { request: 6000 } });
    return parseNyaaRss(res.body);
  } catch (err) {}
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
          native
        }
        synonyms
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
    const numId = parseInt(showId, 10);
    const data = await anilistApi(query, { id: numId });
    const infoData = data?.Media;
    
    if (!infoData) return { episodes: [], meta: null };

    mediaInfoCache.set(numId, infoData);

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
export async function getPlayableStreams(showId, episodeString, mode = 'sub', providerName = null, extra = null, passedAnimeName = null) {
  try {
    let infoData = null;
    const numId = parseInt(showId, 10);

    if (!isNaN(numId) && mediaInfoCache.has(numId)) {
      infoData = mediaInfoCache.get(numId);
    } else if (!isNaN(numId)) {
      const query = `query ($id: Int) { Media (id: $id, type: ANIME) { id title { romaji english } synonyms format episodes status } }`;
      const res = await anilistApi(query, { id: numId });
      infoData = res?.Media;
      if (infoData) mediaInfoCache.set(numId, infoData);
    }

    // Build list of candidate titles (Romaji primary for torrents!)
    const titles = [];
    if (infoData?.title?.romaji) titles.push(infoData.title.romaji);
    if (infoData?.title?.english) titles.push(infoData.title.english);
    if (passedAnimeName) titles.push(passedAnimeName);
    if (typeof showId === 'string' && isNaN(numId)) titles.push(showId);
    if (Array.isArray(infoData?.synonyms)) {
      titles.push(...infoData.synonyms.slice(0, 3));
    }

    if (titles.length === 0) return [];

    const isMovie = infoData?.format === 'MOVIE' || infoData?.episodes === 1;
    const epNum = parseInt(episodeString, 10) || 1;
    const epPadded = epNum < 10 ? `0${epNum}` : `${epNum}`;
    const epRaw = `${epNum}`;

    // Generate search term candidates
    const searchCandidates = [];
    const seenSearches = new Set();

    function addSearchTerms(terms) {
      const key = terms.join(' ').toLowerCase();
      if (!seenSearches.has(key)) {
        seenSearches.add(key);
        searchCandidates.push(terms);
      }
    }

    for (const title of titles) {
      if (!title) continue;
      const cleanTitle = title.replace(/[:!?~*]/g, ' ').replace(/\s+/g, ' ').trim();
      
      if (isMovie) {
        addSearchTerms([cleanTitle]);
      } else {
        addSearchTerms([cleanTitle, epPadded]);
        addSearchTerms([cleanTitle, epRaw]);

        // If title contains colon or subtitle (e.g. "Bleach: Thousand-Year Blood War")
        if (title.includes(':')) {
          const mainTitle = title.split(':')[0].trim();
          addSearchTerms([mainTitle, epPadded]);
        }
        // If title contains "Season X" or "Xth Season", try abbreviated S2
        const sMatch = title.match(/Season\s*(\d+)|(\d+)(?:nd|rd|th)\s*Season/i);
        if (sMatch) {
          const sNum = sMatch[1] || sMatch[2];
          const base = cleanTitle.replace(/Season\s*\d+|\d+(?:nd|rd|th)\s*Season/gi, '').trim();
          if (base) {
            addSearchTerms([base, `S${sNum}`, epPadded]);
            addSearchTerms([base, `Season ${sNum}`, epPadded]);
          }
        }
      }
    }

    const streams = [];
    const seenMagnets = new Set();

    function collect(list) {
      for (const item of list) {
        if (item.url && !seenMagnets.has(item.url)) {
          seenMagnets.add(item.url);
          streams.push(item);
        }
      }
    }

    // 1. Query AnimeGarden for top candidates
    for (const terms of searchCandidates.slice(0, 4)) {
      const results = await searchGarden(terms);
      if (results.length > 0) {
        collect(results);
        break; // Stop after first query that yields streams
      }
    }

    // 2. Fallback to Nyaa.si RSS if AnimeGarden yielded no streams
    if (streams.length === 0) {
      for (const terms of searchCandidates.slice(0, 4)) {
        const results = await searchNyaa(terms.join(' '));
        if (results.length > 0) {
          collect(results);
          break;
        }
      }
    }

    // 3. Dub filter / sorting
    if (mode === 'dub' && streams.length > 0) {
      const dubKeywords = /dub|dual-audio|dual audio|multi-audio|english/i;
      const dubStreams = streams.filter(s => dubKeywords.test(s.title));
      if (dubStreams.length > 0) {
        return dubStreams;
      }
    }

    return streams;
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

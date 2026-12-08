import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { getConfig } from '../utils/config.js';
import { cacheGet, cacheSet, debugLog } from './anivault/cache.js';
import { getSiteIds, getSiteIdsByMal } from './anivault/mapper.js';
import { getAnikotoEpisodes, getAnikotoServers, getAnikotoEmbedUrl } from './anivault/anikoto.js';
import { getMegaPlayStream } from './anivault/megaplay.js';
import { getHeavenEpisodes, getHeavenServers, getHeavenStream } from './anivault/animeheaven.js';
import { getDesidubEpisodes, getDesidubServers, getDesidubStream } from './anivault/desidub.js';
import { searchAnime as searchMal, getAnimeDetails as getMalDetails } from './anivault/mal.js';

// ─── Remote Anivault-API Optional Base URL ────────────────────────
function getRemoteApiBase() {
  const configured = process.env.ANIVAULT_API_URL || getConfig('apiUrl', '');
  if (!configured || typeof configured !== 'string') return null;
  const trimmed = configured.trim().replace(/\/+$/, '');
  return /^https?:\/\//i.test(trimmed) ? trimmed : null;
}

async function fetchRemoteJson(pathname, timeoutMs = 10000) {
  const base = getRemoteApiBase();
  if (!base) return null;
  const url = `${base}${pathname.startsWith('/') ? pathname : '/' + pathname}`;
  const res = await fetch(url, { signal: AbortSignal.timeout(timeoutMs) });
  if (!res.ok) throw new Error(`Remote Anivault API HTTP ${res.status}`);
  return res.json();
}

// ─── AniList GraphQL Client (Low-Latency, 429-Aware) ──────────────
let lastAnilistCall = 0;
const ANILIST_MIN_INTERVAL = 350;

async function anilistApi(query, variables = {}, retries = 2) {
  const now = Date.now();
  const elapsed = now - lastAnilistCall;
  if (lastAnilistCall > 0 && elapsed < ANILIST_MIN_INTERVAL) {
    await new Promise((r) => setTimeout(r, ANILIST_MIN_INTERVAL - elapsed));
  }
  lastAnilistCall = Date.now();

  for (let attempt = 0; attempt <= retries; attempt++) {
    try {
      const response = await fetch('https://graphql.anilist.co', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: JSON.stringify({ query, variables }),
        signal: AbortSignal.timeout(8000),
      });

      if (response.status === 429) {
        const retryAfter = parseInt(response.headers.get('retry-after') || '2', 10);
        await new Promise((r) => setTimeout(r, Math.min(retryAfter, 5) * 1000));
        lastAnilistCall = Date.now();
        continue;
      }

      const body = await response.json();
      if (body?.errors?.length > 0 && !body.data) {
        if (attempt < retries) {
          await new Promise((r) => setTimeout(r, 800 * (attempt + 1)));
          continue;
        }
        return null;
      }
      return body.data;
    } catch (err) {
      if (attempt < retries) {
        await new Promise((r) => setTimeout(r, 700 * (attempt + 1)));
        continue;
      }
      debugLog('anilist', 'API request failed', err.message);
      return null;
    }
  }
  return null;
}

const mediaInfoCache = new Map();

// ─── Unified Search ──────────────────────────────────────────────
export async function search(searchQuery, _mode = 'sub') {
  const q = (searchQuery || '').trim();
  if (!q) return [];

  const cacheKey = `search:${q.toLowerCase()}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  if (getRemoteApiBase()) {
    try {
      const remote = await fetchRemoteJson(`/api/search?q=${encodeURIComponent(q)}`, 8000);
      if (Array.isArray(remote?.results) && remote.results.length > 0) {
        const mapped = remote.results.map((a) => ({
          id: a.id || `mal-${a.malId}`,
          malId: a.malId || null,
          name: a.title || 'Unknown',
          subEpisodes: a.episodes || 0,
          dubEpisodes: 0,
          type: a.format || null,
          status: a.status || null,
          imageUrl: a.coverImage || null,
          _provider: remote.source || 'anivault',
        }));
        cacheSet(cacheKey, mapped, 'stream');
        return mapped;
      }
    } catch {}
  }

  const query = `
    query ($search: String) {
      Page (page: 1, perPage: 20) {
        media (search: $search, type: ANIME, sort: SEARCH_MATCH, isAdult: false) {
          id
          idMal
          title { romaji english }
          episodes
          format
          status
          averageScore
          coverImage { large }
          nextAiringEpisode { episode }
        }
      }
    }
  `;

  try {
    const data = await anilistApi(query, { search: q });
    if (data?.Page?.media?.length > 0) {
      const mapped = data.Page.media.map((a) => {
        const airedCount = a.nextAiringEpisode?.episode ? a.nextAiringEpisode.episode - 1 : 0;
        const epCount = a.episodes || airedCount || 0;
        return {
          id: a.id,
          malId: a.idMal || null,
          name: a.title.english || a.title.romaji || 'Unknown',
          romajiName: a.title.romaji || '',
          subEpisodes: epCount,
          dubEpisodes: 0,
          type: a.format || null,
          status: a.status || null,
          score: a.averageScore ? String(a.averageScore) : null,
          imageUrl: a.coverImage?.large || null,
          _provider: 'anilist',
        };
      });
      cacheSet(cacheKey, mapped, 'stream');
      return mapped;
    }
  } catch (err) {
    debugLog('search', 'AniList search failed', err.message);
  }

  try {
    const malResults = await searchMal(q, 15);
    if (malResults.length > 0) {
      const mapped = malResults.map((m) => ({
        id: `mal-${m.malId}`,
        malId: m.malId,
        name: m.title,
        subEpisodes: m.episodes || 0,
        dubEpisodes: 0,
        type: m.type || null,
        score: m.score ? String(Math.round(m.score * 10)) : null,
        imageUrl: m.image || null,
        _provider: 'mal',
      }));
      cacheSet(cacheKey, mapped, 'stream');
      return mapped;
    }
  } catch (err) {
    debugLog('search', 'MAL search failed', err.message);
  }

  return [];
}

// ─── Unified Episode List ────────────────────────────────────────
export async function getEpisodeList(showId, _mode = 'sub') {
  const isMalKey = typeof showId === 'string' && showId.startsWith('mal-');
  const numericId = isMalKey ? parseInt(showId.replace('mal-', ''), 10) : parseInt(showId, 10);
  const cacheKey = `detail:${showId}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  let infoData = null;

  if (!isMalKey && !isNaN(numericId)) {
    if (mediaInfoCache.has(numericId)) {
      infoData = mediaInfoCache.get(numericId);
    } else {
      const query = `
        query ($id: Int) {
          Media (id: $id, type: ANIME) {
            id
            idMal
            title { romaji english native }
            synonyms
            description(asHtml: false)
            format
            status
            genres
            studios { edges { isMain node { name } } }
            averageScore
            coverImage { large }
            episodes
            nextAiringEpisode { episode }
          }
        }
      `;
      const data = await anilistApi(query, { id: numericId });
      infoData = data?.Media || null;
      if (infoData) mediaInfoCache.set(numericId, infoData);
    }
  }

  if (!infoData && !isNaN(numericId)) {
    const malDetails = await getMalDetails(numericId).catch(() => null);
    if (malDetails) {
      infoData = {
        id: null,
        idMal: numericId,
        title: { romaji: malDetails.title, english: malDetails.titleEnglish || malDetails.title },
        description: malDetails.synopsis,
        format: malDetails.type || 'TV',
        status: malDetails.status || '',
        genres: malDetails.genres || [],
        studios: { edges: (malDetails.studios || []).map((name) => ({ isMain: true, node: { name } })) },
        averageScore: malDetails.score ? Math.round(malDetails.score * 10) : null,
        coverImage: { large: malDetails.image || null },
        episodes: malDetails.episodes,
      };
    }
  }

  if (!infoData) return { episodes: [], meta: null };

  let epCount = infoData.episodes || (infoData.nextAiringEpisode?.episode ? infoData.nextAiringEpisode.episode - 1 : 0);
  let anikotoEps = null;

  if (!epCount || epCount <= 0) {
    try {
      const siteIds = infoData.id
        ? await getSiteIds(infoData.id, 'anikoto', {
            title: infoData.title?.english || infoData.title?.romaji,
            altTitle: infoData.title?.romaji,
            malId: infoData.idMal,
          })
        : await getSiteIdsByMal(infoData.idMal, 'anikoto');
      if (siteIds?.siteIds?.anikoto) {
        anikotoEps = await getAnikotoEpisodes(siteIds.siteIds.anikoto);
        if (anikotoEps?.length > 0) epCount = anikotoEps.length;
      }
    } catch {}
  }

  if (!epCount || epCount <= 0) epCount = 12;

  const episodes = anikotoEps?.length > 0
    ? anikotoEps.map((e) => ({
        episodeString: String(e.num),
        title: e.title || `Episode ${e.num}`,
        number: e.num,
        isFiller: false,
        _provider: 'anikoto',
      }))
    : Array.from({ length: epCount }, (_, i) => ({
        episodeString: String(i + 1),
        title: `Episode ${i + 1}`,
        number: i + 1,
        isFiller: false,
        _provider: infoData.id ? 'anilist' : 'mal',
      }));

  const meta = {
    id: infoData.id || `mal-${infoData.idMal}`,
    malId: infoData.idMal || null,
    name: infoData.title?.english || infoData.title?.romaji || 'Unknown',
    romajiName: infoData.title?.romaji || '',
    englishName: infoData.title?.english || '',
    description: infoData.description ? infoData.description.replace(/<[^>]*>?/gm, '') : '',
    type: infoData.format || 'TV',
    status: infoData.status || '',
    genres: infoData.genres || [],
    studios: infoData.studios?.edges?.filter((e) => e.isMain).map((e) => e.node.name) || [],
    score: infoData.averageScore ? String(infoData.averageScore) : null,
    thumbnail: infoData.coverImage?.large || null,
    totalEpisodes: episodes.length,
  };

  const result = { episodes, meta };
  cacheSet(cacheKey, result, 'episodes');
  return result;
}

export function prewarmAnimeSources(showId, meta = null) {
  const isMalKey = typeof showId === 'string' && showId.startsWith('mal-');
  const numId = isMalKey ? parseInt(showId.replace('mal-', ''), 10) : parseInt(showId, 10);
  if (isNaN(numId)) return;

  const known = meta
    ? { title: meta.name || meta.englishName, altTitle: meta.romajiName, malId: meta.malId }
    : null;

  if (isMalKey) {
    getSiteIdsByMal(numId, 'anikoto').catch(() => {});
    getSiteIdsByMal(numId, 'animeheaven').catch(() => {});
  } else {
    getSiteIds(numId, 'anikoto', known).catch(() => {});
    getSiteIds(numId, 'animeheaven', known).catch(() => {});
  }
}

async function fetchFromRemoteApi(showId, epNum, mode, includeDesidub) {
  const base = getRemoteApiBase();
  if (!base) return null;

  const isMalKey = typeof showId === 'string' && showId.startsWith('mal-');
  const idParam = isMalKey
    ? `malId=${encodeURIComponent(showId.replace('mal-', ''))}`
    : `anilistId=${encodeURIComponent(showId)}`;
  const watchId = isMalKey ? `mal-${showId.replace('mal-', '')}` : String(showId);

  const sources = includeDesidub ? ['megaplay', 'anikoto', 'animeheaven', 'desidub'] : ['megaplay', 'anikoto', 'animeheaven'];
  const items = [];

  await Promise.allSettled(
    sources.map(async (src) => {
      if (src === 'megaplay') {
        const w = await fetchRemoteJson(`/api/watch/megaplay/${watchId}/${epNum}/${mode}`, 10000).catch(() => null);
        if (w?.m3u8) {
          items.push({
            id: `remote:megaplay:${epNum}:${mode}`,
            quality: 'Auto HLS',
            url: w.m3u8,
            hlsProxyUrl: w.hlsProxyUrl || null,
            referer: w.embedUrl || 'https://megaplay.buzz/',
            subtitles: w.subtitles || [],
            type: 'hls',
            provider: 'megaplay',
            providerName: 'MegaPlay Direct',
            resolved: true,
          });
        }
        return;
      }

      const srvRes = await fetchRemoteJson(`/api/servers?${idParam}&ep=${epNum}&type=${mode}&source=${src}`, 10000).catch(() => null);
      for (const s of srvRes?.servers || []) {
        items.push({
          id: `remote:${src}:${s.name}:${epNum}:${mode}`,
          quality: src === 'animeheaven' ? 'Direct MP4' : 'Auto HLS',
          url: null,
          type: src === 'animeheaven' ? 'mp4' : 'hls',
          provider: src,
          providerName: `${src === 'anikoto' ? 'Anikoto' : src === 'animeheaven' ? 'AnimeHeaven' : 'DesiDub'} (${s.name})`,
          _remoteParams: { src, watchId, epNum, mode, server: s.name },
          resolved: false,
        });
      }
    })
  );

  return items;
}

// ─── Unified Stream & Server Discovery (Anivault-API Architecture) ──
export async function getPlayableStreams(
  showId,
  episodeString,
  mode = 'sub',
  _providerName = null,
  extra = null,
  passedAnimeName = null
) {
  const epNum = parseInt(episodeString, 10) || 1;
  const includeDesidub = Boolean(extra?.includeDesidub || mode === 'hindi');
  const apiMode = mode === 'hindi' ? 'dub' : mode;

  if (getRemoteApiBase()) {
    try {
      const remoteItems = await fetchFromRemoteApi(showId, epNum, apiMode, includeDesidub);
      if (remoteItems && remoteItems.length > 0) return remoteItems;
    } catch (err) {
      debugLog('provider', 'remote API failed, falling back to built-in engine', err.message);
    }
  }

  const isMalKey = typeof showId === 'string' && showId.startsWith('mal-');
  const numId = isMalKey ? parseInt(showId.replace('mal-', ''), 10) : parseInt(showId, 10);
  if (isNaN(numId)) return [];

  const cachedMeta = !isMalKey ? mediaInfoCache.get(numId) : null;
  const malId = isMalKey ? numId : cachedMeta?.idMal || extra?.malId || null;
  const anilistId = isMalKey ? null : numId;
  const knownMeta = cachedMeta
    ? {
        title: cachedMeta.title?.english || cachedMeta.title?.romaji || passedAnimeName,
        altTitle: cachedMeta.title?.romaji,
        malId: cachedMeta.idMal,
      }
    : passedAnimeName
    ? { title: passedAnimeName, altTitle: null, malId }
    : null;

  const streams = [];

  const tasks = [
    (async () => {
      try {
        const mp = await getMegaPlayStream(malId, anilistId, epNum, apiMode);
        if (mp?.m3u8) {
          streams.push({
            quality: 'Auto HLS',
            url: mp.m3u8,
            referer: mp.referer || 'https://megaplay.buzz/',
            subtitles: mp.subtitles || [],
            type: 'hls',
            provider: 'megaplay',
            providerName: 'MegaPlay Direct',
            resolved: true,
          });
        }
      } catch {}
    })(),

    (async () => {
      try {
        const siteIds = isMalKey
          ? await getSiteIdsByMal(numId, 'anikoto')
          : await getSiteIds(numId, 'anikoto', knownMeta);
        const slug = siteIds?.siteIds?.anikoto;
        if (!slug) return;
        const eps = await getAnikotoEpisodes(slug);
        const match = eps.find((e) => Math.round(e.num) === epNum);
        if (!match) return;
        const allServers = await getAnikotoServers(match.id);
        const filtered = allServers.filter((s) => s.type === apiMode);
        for (const s of filtered) {
          streams.push({
            quality: 'Auto HLS',
            url: null,
            referer: 'https://anikototv.to/',
            subtitles: [],
            type: 'hls',
            provider: 'anikoto',
            providerName: `Anikoto (${s.name})`,
            _sourceId: s.sourceId,
            resolved: false,
          });
        }
      } catch {}
    })(),

    (async () => {
      if (apiMode !== 'sub') return;
      try {
        const siteIds = isMalKey
          ? await getSiteIdsByMal(numId, 'animeheaven')
          : await getSiteIds(numId, 'animeheaven', knownMeta);
        const heavenId = siteIds?.siteIds?.animeheaven;
        if (!heavenId) return;
        const eps = await getHeavenEpisodes(heavenId);
        const match = eps.find((e) => Math.round(e.num) === epNum);
        if (!match) return;
        const srv = await getHeavenServers(match.id, `https://animeheaven.me/anime.php?${heavenId}`);
        for (const s of srv) {
          streams.push({
            quality: 'Direct MP4',
            url: null,
            referer: s.referer,
            subtitles: [],
            type: 'mp4',
            provider: 'animeheaven',
            providerName: 'AnimeHeaven (MP4)',
            _sourceId: s.sourceId,
            _heavenReferer: s.referer,
            resolved: false,
          });
        }
      } catch {}
    })(),
  ];

  if (includeDesidub) {
    tasks.push(
      (async () => {
        try {
          const siteIds = isMalKey
            ? await getSiteIdsByMal(numId, 'desidub')
            : await getSiteIds(numId, 'desidub', knownMeta);
          const slug = siteIds?.siteIds?.desidub;
          if (!slug) return;
          const eps = await getDesidubEpisodes(slug);
          const match = eps.find((e) => Math.round(e.num) === epNum);
          if (!match) return;
          const srvs = await getDesidubServers(match.id);
          for (const s of srvs) {
            streams.push({
              quality: 'Hindi/Multi',
              url: null,
              referer: 'https://www.desidubanime.me/',
              subtitles: [],
              type: 'hls',
              provider: 'desidub',
              providerName: `DesiDub (${s.name})`,
              _sourceId: s.sourceId,
              resolved: false,
            });
          }
        } catch {}
      })()
    );
  }

  await Promise.allSettled(tasks);

  const order = { megaplay: 1, anikoto: 2, animeheaven: 3, desidub: 4 };
  streams.sort((a, b) => (order[a.provider] || 9) - (order[b.provider] || 9));
  return streams;
}

export async function resolveStreamSource(stream) {
  if (!stream) throw new Error('No stream provided');
  if (stream.resolved && stream.url) return stream;

  if (stream._remoteParams) {
    const { src, watchId, epNum, mode, server } = stream._remoteParams;
    const w = await fetchRemoteJson(
      `/api/watch/${src}/${watchId}/${epNum}/${mode}?server=${encodeURIComponent(server)}&strict=1`,
      12000
    );
    const url = w?.m3u8 || w?.rawStreamUrl || w?.mp4;
    if (!url) throw new Error(`Remote server "${server}" returned no playable URL`);
    return {
      ...stream,
      url,
      hlsProxyUrl: w?.hlsProxyUrl || null,
      mp4ProxyUrl: w?.mp4ProxyUrl || w?.streamUrl || null,
      referer: w?.embedUrl || stream.referer,
      subtitles: w?.subtitles || [],
      type: w?.playbackMode === 'mp4' ? 'mp4' : 'hls',
      resolved: true,
    };
  }

  if (stream.provider === 'anikoto' && stream._sourceId) {
    const res = await getAnikotoEmbedUrl(stream._sourceId);
    if (!res?.m3u8) throw new Error(`${stream.providerName} did not return a playable HLS stream`);
    return {
      ...stream,
      url: res.m3u8,
      referer: res.referer || stream.referer,
      subtitles: res.subtitles || [],
      type: 'hls',
      resolved: true,
    };
  }

  if (stream.provider === 'animeheaven' && stream._sourceId) {
    const res = await getHeavenStream(stream._sourceId, stream._heavenReferer);
    const url = res?.mp4 || res?.streamUrl;
    if (!url) throw new Error('AnimeHeaven did not return a playable MP4 stream');
    return {
      ...stream,
      url,
      referer: res.referer || 'https://animeheaven.me/',
      subtitles: [],
      type: 'mp4',
      resolved: true,
    };
  }

  if (stream.provider === 'desidub' && stream._sourceId) {
    const res = await getDesidubStream(stream._sourceId);
    const url = res?.m3u8 || res?.mp4;
    if (!url) throw new Error(`${stream.providerName} did not return a playable stream`);
    return {
      ...stream,
      url,
      referer: res.referer || 'https://www.desidubanime.me/',
      subtitles: res.subtitles || [],
      type: res.type === 'mp4' ? 'mp4' : 'hls',
      resolved: true,
    };
  }

  throw new Error(`Unable to resolve stream from ${stream.providerName}`);
}

export async function resolveFirstPlayableStream(streams) {
  let lastErr = null;
  for (const candidate of streams) {
    try {
      return await resolveStreamSource(candidate);
    } catch (err) {
      lastErr = err;
    }
  }
  throw lastErr || new Error('No playable stream could be resolved');
}

// ─── Home Data (Stale-While-Revalidate + Real Latest Releases) ───
function getCacheFile() {
  return path.join(process.env.ANIEX_HOME || path.join(os.homedir(), '.aniex'), 'home_cache.json');
}
let cachedHomeData = null;
let homeDataPromise = null;

function formatHomeMedia(a) {
  const airedEp = a.nextAiringEpisode?.episode ? a.nextAiringEpisode.episode - 1 : null;
  const totalEpisodes = a.episodes || null;
  const subEpisodes = airedEp || totalEpisodes || null;
  return {
    id: a.id,
    malId: a.idMal || null,
    name: a.title?.english || a.title?.romaji || 'Unknown',
    romajiName: a.title?.romaji || '',
    episode: subEpisodes,
    subEpisodes,
    dubEpisodes: 0,
    totalEpisodes,
    genres: a.genres || [],
    imageUrl: a.coverImage?.large || null,
    synopsis: a.description ? a.description.substring(0, 160).replace(/<[^>]*>?/gm, '') + '...' : '',
    status: a.status || 'RELEASING',
    type: a.format || 'TV',
    score: a.averageScore ? String(a.averageScore) : null,
  };
}

async function fetchFreshHomeData() {
  const query = `
    query {
      spotlights: Page(page: 1, perPage: 6) {
        media(type: ANIME, sort: POPULARITY_DESC, status: RELEASING, isAdult: false) {
          id idMal title { romaji english } episodes nextAiringEpisode { episode }
          coverImage { large } description(asHtml: false) status format averageScore genres
        }
      }
      trending: Page(page: 1, perPage: 20) {
        media(type: ANIME, sort: TRENDING_DESC, isAdult: false) {
          id idMal title { romaji english } episodes nextAiringEpisode { episode }
          coverImage { large } description(asHtml: false) status format averageScore genres
        }
      }
      latest: Page(page: 1, perPage: 20) {
        media(type: ANIME, sort: UPDATED_AT_DESC, status: RELEASING, isAdult: false) {
          id idMal title { romaji english } episodes nextAiringEpisode { episode }
          coverImage { large } description(asHtml: false) status format averageScore genres
        }
      }
    }
  `;

  const data = await anilistApi(query);
  if (!data) throw new Error('AniList returned no data');

  const spotlights = (data?.spotlights?.media || []).map(formatHomeMedia).slice(0, 5);
  const trending = (data?.trending?.media || []).map(formatHomeMedia);
  const latest = (data?.latest?.media || []).map(formatHomeMedia);

  if (spotlights.length === 0 && trending.length === 0 && latest.length === 0) {
    throw new Error('AniList returned empty catalog');
  }

  const payload = { spotlights, trending, latest, cachedAt: Date.now() };
  cachedHomeData = payload;

  try {
    const cacheFile = getCacheFile();
    const dir = path.dirname(cacheFile);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(cacheFile, JSON.stringify(payload), 'utf8');
  } catch {}

  return payload;
}

export async function getHomeData(forceRefresh = false, onBackgroundUpdate = null) {
  let fallbackDisk = cachedHomeData;
  try {
    const cacheFile = getCacheFile();
    if (fs.existsSync(cacheFile)) {
      const disk = JSON.parse(fs.readFileSync(cacheFile, 'utf8'));
      if (disk && (disk.latest?.length || disk.trending?.length || disk.spotlights?.length)) {
        fallbackDisk = disk;
        if (!forceRefresh) {
          cachedHomeData = disk;
          const ageMs = Date.now() - (disk.cachedAt || fs.statSync(cacheFile).mtimeMs);
          if (ageMs > 15 * 60 * 1000 && !homeDataPromise) {
            homeDataPromise = fetchFreshHomeData()
              .then((fresh) => {
                if (typeof onBackgroundUpdate === 'function') onBackgroundUpdate(fresh);
                return fresh;
              })
              .catch(() => cachedHomeData)
              .finally(() => { homeDataPromise = null; });
          }
          return cachedHomeData;
        }
      }
    }
  } catch {}

  if (cachedHomeData && !forceRefresh) return cachedHomeData;

  if (forceRefresh) {
    homeDataPromise = null;
  }

  if (homeDataPromise) return homeDataPromise;

  homeDataPromise = fetchFreshHomeData()
    .catch((err) => {
      debugLog('home', 'AniList home fetch failed', err.message);
      return fallbackDisk || { spotlights: [], trending: [], latest: [] };
    })
    .finally(() => {
      homeDataPromise = null;
    });

  return homeDataPromise;
}

/**
 * Fetch additional paginated catalog entries for seamless infinite browsing.
 */
export async function fetchCatalogPage(filter = 'All', pageNum = 2) {
  const cacheKey = `catalog:${filter}:${pageNum}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  let sortClause = 'UPDATED_AT_DESC, status: RELEASING';
  if (filter === 'Trending') sortClause = 'TRENDING_DESC';
  else if (filter === 'Dub' || filter === 'Random') sortClause = 'POPULARITY_DESC';

  const query = `
    query ($page: Int) {
      Page(page: $page, perPage: 20) {
        media(type: ANIME, sort: ${sortClause}, isAdult: false) {
          id idMal title { romaji english } episodes nextAiringEpisode { episode }
          coverImage { large } description(asHtml: false) status format averageScore genres
        }
      }
    }
  `;

  try {
    const data = await anilistApi(query, { page: pageNum });
    const items = (data?.Page?.media || []).map(formatHomeMedia);
    if (items.length > 0) cacheSet(cacheKey, items, 'stream');
    return items;
  } catch (err) {
    debugLog('catalog', 'fetchCatalogPage failed', err.message);
    return [];
  }
}

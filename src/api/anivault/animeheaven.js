import * as cheerio from 'cheerio';
import { makeClient, errInfo } from './http.js';
import { cacheGet, cacheSet, debugLog } from './cache.js';

const BASE = 'https://animeheaven.me';
const http = makeClient(BASE, `${BASE}/`);
let heavenCookies = '';

function captureHeavenCookies(response) {
  const setCookie = response?.headers?.['set-cookie'];
  if (!Array.isArray(setCookie)) return;

  const jar = new Map();
  for (const cookie of heavenCookies.split(';')) {
    const [name, ...rest] = cookie.trim().split('=');
    if (name && rest.length) jar.set(name, rest.join('='));
  }
  for (const raw of setCookie) {
    const pair = String(raw).split(';', 1)[0]?.trim();
    if (!pair) continue;
    const [name, ...rest] = pair.split('=');
    if (name && rest.length) jar.set(name.trim(), rest.join('='));
  }
  heavenCookies = Array.from(jar.entries()).map(([name, value]) => `${name}=${value}`).join('; ');
}

function heavenCookieHeader(key) {
  const jar = new Map();
  for (const cookie of heavenCookies.split(';')) {
    const value = cookie.trim();
    if (!value) continue;
    const index = value.indexOf('=');
    if (index <= 0) continue;
    jar.set(value.slice(0, index), value.slice(index + 1));
  }
  if (key) jar.set('key', key);
  return Array.from(jar.entries()).map(([name, value]) => `${name}=${value}`).join('; ');
}

function absoluteUrl(url) {
  return new URL(url, BASE).toString();
}

function normalizeTitle(title) {
  return title.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function significantWords(s) {
  return s
    .toLowerCase()
    .replace(/[^a-z0-9\s]/g, ' ')
    .split(/\s+/)
    .filter((w) => w.length >= 2);
}

const TYPE_INDICATOR_WORDS = new Set([
  'ova', 'ona', 'special', 'specials', 'movie', 'film', 'recap', 'picture', 'pv',
  'season', 'part', 'cour', 'saga',
]);

function addsUnrequestedTypeIndicator(query, candidateTitle) {
  const queryWords = new Set(significantWords(query));
  return significantWords(candidateTitle).some((w) => TYPE_INDICATOR_WORDS.has(w) && !queryWords.has(w));
}

function scoreTitle(query, title) {
  const needle = normalizeTitle(query);
  const hay = normalizeTitle(title);
  if (hay === needle) return 100;

  const ratio = Math.min(needle.length, hay.length) / Math.max(needle.length, hay.length);
  const queryIsLonger = needle.length > hay.length;
  const missingWords = queryIsLonger ? significantWords(query).length - significantWords(title).length : 0;
  const candidateAddsSpinoffMarker = !queryIsLonger && addsUnrequestedTypeIndicator(query, title);

  if (hay.startsWith(needle) || needle.startsWith(hay)) {
    if (queryIsLonger && missingWords >= 2) return Math.floor(ratio * 30);
    if (candidateAddsSpinoffMarker) return Math.floor(ratio * 30);
    return ratio >= 0.6 ? 80 : Math.floor(ratio * 60);
  }
  if (hay.includes(needle) || needle.includes(hay)) {
    if (queryIsLonger && missingWords >= 2) return Math.floor(ratio * 25);
    if (candidateAddsSpinoffMarker) return Math.floor(ratio * 25);
    return ratio >= 0.6 ? 60 : Math.floor(ratio * 45);
  }
  let matches = 0;
  for (const ch of needle) if (hay.includes(ch)) matches++;
  return Math.floor((matches / Math.max(needle.length, 1)) * 40);
}

const heavenSearchInFlight = new Map();
const heavenFindInFlight = new Map();

export async function searchAnimeHeaven(query) {
  const normalizedQuery = query.trim().replace(/\s+/g, ' ').toLowerCase();
  const cacheKey = `heaven:search:${normalizedQuery}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const pending = heavenSearchInFlight.get(normalizedQuery);
  if (pending) return pending;

  const request = (async () => {
    const res = await http.get('/fastsearch.php', {
      params: { xhr: 1, s: query },
      headers: { Accept: 'text/html,*/*' },
    });
    captureHeavenCookies(res);
    const $ = cheerio.load(res.data);

    const results = [];
    $('a[href*="anime.php?"]').each((_, el) => {
      const href = $(el).attr('href') ?? '';
      const id = href.split('?')[1]?.trim();
      const title = $(el).find('.fastname').text().trim() || $(el).find('img').attr('alt')?.trim() || '';
      if (!id || !title) return;
      results.push({
        id,
        title,
        url: absoluteUrl(`/anime.php?${id}`),
        image: absoluteUrl($(el).find('img').attr('src') ?? ''),
      });
    });

    cacheSet(cacheKey, results, 'episodes');
    return results;
  })();

  heavenSearchInFlight.set(normalizedQuery, request);
  try {
    return await request;
  } finally {
    if (heavenSearchInFlight.get(normalizedQuery) === request) {
      heavenSearchInFlight.delete(normalizedQuery);
    }
  }
}

async function resolveAnimeHeavenId(title) {
  const noPossessive = title.replace(/[’']s\b/gi, '');
  const withoutApostrophes = title.replace(/[’']/g, '');
  const compact = (value) => value.toLowerCase().replace(/[^a-z0-9]/g, '');
  const variants = Array.from(
    new Set(
      [
        title,
        compact(title),
        noPossessive,
        compact(noPossessive),
        withoutApostrophes,
        title.split(/[:(|-]/)[0]?.trim(),
        noPossessive.split(/[:(|-]/)[0]?.trim(),
      ].filter((value) => Boolean(value && value.trim().length >= 3))
    )
  ).filter(
    (value, index, all) =>
      all.findIndex((item) => item.trim().replace(/\s+/g, ' ').toLowerCase() === value.trim().replace(/\s+/g, ' ').toLowerCase()) === index
  );

  const allResults = [];
  for (const variant of variants) {
    const results = await searchAnimeHeaven(variant).catch(() => []);
    allResults.push(...results);
    if (results.some((result) => normalizeTitle(result.title) === normalizeTitle(title))) break;
  }

  const unique = Array.from(new Map(allResults.map((result) => [result.id, result])).values());
  if (!unique.length) return null;

  const best = unique
    .map((result) => ({ result, score: scoreTitle(title, result.title) }))
    .sort((a, b) => b.score - a.score)[0];

  if (best.score < 60) return null;
  return best.result.id;
}

export async function findAnimeHeavenId(title) {
  const key = normalizeTitle(title);
  const cached = heavenFindInFlight.get(key);
  if (cached) return cached;

  const request = resolveAnimeHeavenId(title);
  heavenFindInFlight.set(key, request);
  try {
    return await request;
  } finally {
    if (heavenFindInFlight.get(key) === request) {
      heavenFindInFlight.delete(key);
    }
  }
}

export async function getHeavenEpisodes(animeId) {
  const cacheKey = `heaven:eps:${animeId}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const res = await http.get(`/anime.php?${animeId}`);
  captureHeavenCookies(res);
  const $ = cheerio.load(res.data);
  const episodes = [];

  $('a').each((_, el) => {
    const onmouseover = $(el).attr('onmouseover') || '';
    const onclick = $(el).attr('onclick') || '';
    const href = $(el).attr('href') || '';
    const text = $(el).text().replace(/\s+/g, ' ').trim();
    const attrs = [onmouseover, onclick, href].join(' ');
    if (!/(?:gate[ha]\s*\(|gate\.php|episode)/i.test(attrs + ' ' + text)) return;

    const key =
      attrs.match(/gate[ha]\s*\(\s*["']([^"']+)["']/i)?.[1] ||
      attrs.match(/gate[ha]\s*\(\s*([^,)\s]+)/i)?.[1] ||
      href.match(/[?&](?:key|id)=([^&#]+)/i)?.[1];

    const rawNum =
      $(el).find('.watch2').first().text().trim() ||
      text.match(/episode\s*([0-9]+(?:\.[0-9]+)?)/i)?.[1] ||
      text.match(/^([0-9]+(?:\.[0-9]+)?)$/)?.[1] ||
      '';

    const num = Number(rawNum.replace(/^0+(\d)/, '$1'));
    if (!key || !Number.isFinite(num)) return;

    episodes.push({
      id: decodeURIComponent(key),
      num,
      title: `Episode ${rawNum}`,
    });
  });

  const unique = Array.from(new Map(episodes.map((ep) => [ep.id, ep])).values()).sort((a, b) => a.num - b.num);
  cacheSet(cacheKey, unique, 'episodes');
  return unique;
}

export async function getHeavenServers(episodeId, referer = `${BASE}/`) {
  return [{ name: 'AnimeHeaven', sourceId: episodeId, type: 'sub', referer }];
}

export async function getHeavenStream(episodeId, referer = `${BASE}/`) {
  const cacheKey = `heaven:stream:${episodeId}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  try {
    const res = await http.get('/gate.php', {
      headers: {
        Cookie: heavenCookieHeader(episodeId),
        Referer: referer,
        Origin: BASE,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Cache-Control': 'no-cache',
      },
    });

    const html = String(res.data ?? '');
    const $ = cheerio.load(html);
    if (/watch\s+episode\s+on\s+animeheaven\.me/i.test($.root().text().replace(/\s+/g, ' '))) {
      return null;
    }

    const sources = $('video source')
      .map((_, el) => $(el).attr('src')?.trim() || '')
      .get()
      .filter((url) => /^https?:\/\//i.test(url));

    const primary = sources.find((url) => /\.mp4(?:$|\?)/i.test(url)) || sources[0];
    if (!primary) return null;

    const stream = {
      embedUrl: `${BASE}/gate.php`,
      streamUrl: primary,
      referer,
      mp4: primary,
      m3u8: null,
      type: 'mp4',
      serverName: 'AnimeHeaven',
      subtitles: [],
    };
    cacheSet(cacheKey, stream, 'stream');
    return stream;
  } catch (err) {
    debugLog('animeheaven', 'getHeavenStream failed', errInfo(err));
    return null;
  }
}

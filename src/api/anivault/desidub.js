import * as cheerio from 'cheerio';
import axios from 'axios';
import crypto from 'node:crypto';
import { makeClient, DEFAULT_UA, errInfo } from './http.js';
import { cacheGet, cacheSet, debugLog } from './cache.js';

const BASE = 'https://www.desidubanime.me';
const http = makeClient(BASE, `${BASE}/`);

const HEADERS = {
  'User-Agent': DEFAULT_UA,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  Referer: `${BASE}/`,
};

let desidubBackoffUntil = 0;
let desidubNextRequestAt = 0;
let desidubRequestQueue = Promise.resolve();

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

http.interceptors.request.use((config) => {
  const scheduled = desidubRequestQueue.then(async () => {
    const now = Date.now();
    const waitUntil = Math.max(desidubBackoffUntil, desidubNextRequestAt);
    if (waitUntil > now) await sleep(waitUntil - now);
    desidubNextRequestAt = Date.now() + 900;
  });
  desidubRequestQueue = scheduled.catch(() => {});
  return scheduled.then(() => config);
});

http.interceptors.response.use(
  (res) => res,
  (err) => {
    if (err?.response?.status === 429) {
      const retryAfterSec = parseInt(String(err.response.headers?.['retry-after'] || ''), 10);
      const cooldownMs = Number.isFinite(retryAfterSec) ? Math.max(retryAfterSec * 1000, 15000) : 60000;
      desidubBackoffUntil = Math.max(desidubBackoffUntil, Date.now() + cooldownMs);
    }
    return Promise.reject(err);
  }
);

function unpackPacked(packed) {
  const match = packed.match(
    /eval\(function\(p,a,c,k,e,[rd]\)\{[\s\S]*?return\s+p;?\}\s*\(\s*['"]([\s\S]*?)['"]\s*,\s*(\d+)\s*,\s*(\d+)\s*,\s*['"]([\s\S]*?)['"]\.split\(['"]\|['"]\)/
  );
  if (match) {
    const [, p, aStr, cStr, kStr] = match;
    return decodePacked(p, parseInt(aStr, 10), parseInt(cStr, 10), kStr.split('|'));
  }
  return '';
}

function decodePacked(p, radix, count, dict) {
  const chars = '0123456789abcdefghijklmnopqrstuvwxyzABCDEFGHIJKLMNOPQRSTUVWXYZ';
  function toBase(val, rad) {
    let res = '';
    while (val > 0) {
      res = chars[val % rad] + res;
      val = Math.floor(val / rad);
    }
    return res || '0';
  }
  for (let i = count - 1; i >= 0; i--) {
    const key = toBase(i, radix);
    const val = dict[i] || key;
    p = p.replace(new RegExp('\\b' + key + '\\b', 'g'), val);
  }
  return p;
}

function decryptAes128Cbc(encryptedHex, keyStr = 'kiemtienmua911ca', ivStr = '1234567890oiuytr') {
  try {
    const decipher = crypto.createDecipheriv('aes-128-cbc', Buffer.from(keyStr, 'utf8'), Buffer.from(ivStr, 'utf8'));
    const encrypted = Buffer.from(encryptedHex, 'hex');
    return Buffer.concat([decipher.update(encrypted), decipher.final()]).toString('utf8');
  } catch {
    return '';
  }
}

function cleanMediaUrl(url) {
  return url.replace(/\\\//g, '/').replace(/&amp;/g, '&').trim();
}

function extractSubtitlesFromText(text) {
  const subtitles = [];
  const vttMatches = text.match(/["'](https?:\/\/[^\s"']+\.(?:vtt|srt)[^\s"']*)["']/gi) || [];
  for (const raw of vttMatches) {
    const v = raw.replace(/["']/g, '');
    if (v.includes('_sli') || v.toLowerCase().includes('thumb')) continue;
    const low = v.toLowerCase();
    const lang = low.includes('hin') ? 'Hindi' : low.includes('jap') ? 'Japanese' : 'English';
    if (!subtitles.some((s) => s.url === v)) {
      subtitles.push({ lang, url: v, default: lang === 'English' });
    }
  }
  return subtitles;
}

function normalizeTitle(title) {
  return title.toLowerCase().replace(/[^a-z0-9]/g, '');
}

function scoreTitle(query, title) {
  const needle = normalizeTitle(query);
  const hay = normalizeTitle(title);
  if (!needle || !hay) return 0;
  if (hay === needle) return 100;
  const ratio = Math.min(needle.length, hay.length) / Math.max(needle.length, hay.length);
  if (hay.startsWith(needle) || needle.startsWith(hay)) return Math.floor(ratio * 90);
  if (hay.includes(needle) || needle.includes(hay)) return Math.floor(ratio * 75);
  return 0;
}

let cachedSearchNonce = null;
async function getDesidubSearchNonce() {
  if (cachedSearchNonce) return cachedSearchNonce;
  try {
    const res = await http.get('/', { headers: HEADERS, timeout: 8000 });
    const match =
      String(res.data).match(/"search_actions":\s*"([a-f0-9]+)"/i) ||
      String(res.data).match(/nonce['"]?\s*:\s*['"]([a-f0-9]+)['"]/i);
    if (match) {
      cachedSearchNonce = match[1];
      return cachedSearchNonce;
    }
  } catch {}
  return '248d7f7bcc';
}

export async function searchDesidub(query) {
  const cacheKey = `desidub:search:${query.toLowerCase().trim()}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const results = [];
  try {
    const nonce = await getDesidubSearchNonce();
    const res = await http.get('/wp-admin/admin-ajax.php', {
      params: { action: 'instant_search', query, nonce },
      headers: { ...HEADERS, 'X-Requested-With': 'XMLHttpRequest' },
      timeout: 8000,
    });
    const html = res.data?.data?.html || (typeof res.data?.html === 'string' ? res.data.html : '');
    if (html) {
      const $ = cheerio.load(html);
      $('a').each((_, el) => {
        const $el = $(el);
        const link = $el.attr('href') || '';
        const title = $el.find('h3 span').first().text().trim() || $el.attr('title') || $el.text().trim();
        const slugMatch = link.match(/\/anime\/([^/]+)\//);
        const slug = slugMatch ? slugMatch[1] : '';
        if (slug && title && !results.some((r) => r.slug === slug)) {
          results.push({ slug, title });
        }
      });
    }
  } catch {}

  cacheSet(cacheKey, results, 'episodes');
  return results;
}

export async function findDesidubSlug(title) {
  const cleanTitle = title.replace(/[’']s\b/gi, '').trim();
  const variants = Array.from(
    new Set([cleanTitle, cleanTitle.split(/[:(|-]/)[0]?.trim()].filter((v) => v && v.length >= 3))
  );

  for (const variant of variants) {
    const results = await searchDesidub(variant).catch(() => []);
    let best = null;
    let bestScore = 0;
    for (const item of results) {
      const s = Math.max(scoreTitle(cleanTitle, item.title), scoreTitle(cleanTitle, item.slug.replace(/-/g, ' ')));
      if (s > bestScore) {
        bestScore = s;
        best = item.slug;
      }
    }
    if (bestScore >= 55 && best) return best;
  }
  return null;
}

export async function getDesidubEpisodes(slug) {
  const cacheKey = `desidub:episodes:${slug}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const episodes = [];
  try {
    const res = await http.get(`/anime/${slug}/`, { headers: HEADERS, timeout: 10000 });
    const html = String(res.data);
    const $ = cheerio.load(html);

    $('.episodelist ul li, .eplister ul li, #episode_list li, .ep-item, #episodes-container a').each((_, el) => {
      const $el = $(el);
      const link = $el.attr('href') || $el.find('a').first().attr('href') || '';
      const epSlugMatch = link.match(/\/watch\/([^/]+)\//);
      const epSlug = epSlugMatch ? epSlugMatch[1] : '';
      const text = $el.text().trim();
      const numMatch = text.match(/Episode\s*(\d+(?:\.\d+)?)/i) || epSlug.match(/episode-(\d+(?:\.\d+)?)/i);
      const num = numMatch ? parseFloat(numMatch[1]) : episodes.length + 1;
      if (epSlug && !episodes.some((e) => e.id === epSlug)) {
        episodes.push({ num, id: epSlug, title: text || `Episode ${num}` });
      }
    });

    if (episodes.length === 0) {
      const match =
        html.match(/postId\s*[:=]\s*["'](\d+)["']/i) ||
        html.match(/data-season=["'](\d+)["']/i);
      const postId = match?.[1];
      if (postId) {
        let page = 1;
        let maxPage = 1;
        do {
          const ajaxRes = await http.get('/wp-admin/admin-ajax.php', {
            params: { action: 'get_episodes', anime_id: postId, page: String(page), order: 'asc' },
            headers: HEADERS,
            timeout: 10000,
          });
          if (ajaxRes.status === 200 && ajaxRes.data?.success && Array.isArray(ajaxRes.data.data?.episodes)) {
            maxPage = parseInt(String(ajaxRes.data.data.max_episodes_page || maxPage), 10) || maxPage;
            for (const ep of ajaxRes.data.data.episodes) {
              const epSlugMatch = (ep.url || '').match(/\/watch\/([^/]+)\//);
              const epSlug = epSlugMatch ? epSlugMatch[1] : '';
              const num = parseFloat(String(ep.meta_number || ep.number).replace(/[^0-9.]/g, '')) || episodes.length + 1;
              if (epSlug && !episodes.some((e) => e.id === epSlug)) {
                episodes.push({ num, id: epSlug, title: ep.title || `Episode ${num}` });
              }
            }
          } else break;
          page++;
        } while (page <= maxPage && page <= 15);
      }
    }
    episodes.sort((a, b) => a.num - b.num);
  } catch (err) {
    debugLog('desidub', 'getDesidubEpisodes failed', errInfo(err));
  }

  if (episodes.length > 0) cacheSet(cacheKey, episodes, 'episodes');
  return episodes;
}

export async function getDesidubServers(episodeSlug) {
  const cacheKey = `desidub:servers:${episodeSlug}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const servers = [];
  try {
    const res = await http.get(`/watch/${episodeSlug}/`, { timeout: 10000 });
    const html = String(res.data);
    const embedIdMatches = html.match(/data-embed-id=["']([^"']+)["']/g) || [];

    for (const matchStr of embedIdMatches) {
      const embedId = matchStr.replace(/data-embed-id=["']/g, '').replace(/["']/g, '');
      if (!embedId || !embedId.includes(':')) continue;
      const [nameB64, urlB64] = embedId.split(':');
      const name = Buffer.from(nameB64 + '='.repeat((4 - (nameB64.length % 4)) % 4), 'base64').toString('utf8').trim();
      let url = Buffer.from(urlB64 + '='.repeat((4 - (urlB64.length % 4)) % 4), 'base64').toString('utf8').trim();
      if (url.includes('<iframe')) {
        const srcMatch = url.match(/src=['"]([^'"]+)['"]/i);
        if (srcMatch) url = srcMatch[1];
      }
      if (/streamp2p|p2pplay\.pro|strp2p\.site/i.test(name + url)) continue;
      const isDub = /dub|cloud\.desidubanime/i.test(name + url);
      servers.push({ name, sourceId: url, type: isDub ? 'dub' : 'sub' });
    }
  } catch (err) {
    debugLog('desidub', 'getDesidubServers failed', errInfo(err));
  }

  if (servers.length > 0) cacheSet(cacheKey, servers, 'episodes');
  return servers;
}

export async function getDesidubStream(embedUrl) {
  let url = embedUrl.trim();
  if (url.includes('<iframe')) {
    const srcMatch = url.match(/src=['"]([^'"]+)['"]/i);
    if (srcMatch) url = srcMatch[1];
  }

  try {
    if (url.includes('vidmoly.') || url.includes('rubyvidhub.') || url.includes('streamruby.') || url.includes('smoothpre.') || url.includes('earnvids.')) {
      const res = await axios.get(url, { headers: HEADERS, timeout: 10000 });
      const html = String(res.data);
      const text = unpackPacked(html) || html;
      const m3u8 = text.match(/(https?:\/\/[^\s"']+\.m3u8[^\s"']*)/i)?.[1] || null;
      return m3u8 ? { embedUrl: url, m3u8, referer: url, subtitles: extractSubtitlesFromText(text), serverName: 'DesiDub', type: 'hls' } : null;
    }

    if (url.includes('rpmstream.') || url.includes('upns.') || url.includes('strp2p.')) {
      const urlObj = new URL(url);
      const domain = urlObj.host;
      const videoId = urlObj.hash ? urlObj.hash.replace('#', '') : urlObj.pathname.split('/').pop();
      const res = await axios.get(`https://${domain}/api/v1/video?id=${videoId}`, {
        headers: { 'User-Agent': DEFAULT_UA, Referer: `https://${domain}/#${videoId}` },
        timeout: 10000,
      });
      if (typeof res.data === 'string') {
        const decrypted = decryptAes128Cbc(res.data.trim());
        if (decrypted) {
          const data = JSON.parse(decrypted);
          const m3u8 = data.cfNative || data.source || null;
          if (m3u8) {
            return { embedUrl: url, m3u8, referer: `https://${domain}/#${videoId}`, subtitles: [], serverName: 'DesiDub', type: 'hls' };
          }
        }
      }
    }

    if (url.includes('cloud.desidubanime.me')) {
      let playUrl = url;
      if (url.includes('/external/')) {
        const ext = await axios.get(url, { headers: { ...HEADERS, Referer: `${BASE}/` }, timeout: 12000 });
        const playMatch = String(ext.data).match(/(?:src|href)=['"](\/play\/[^'"]+)['"]/i);
        if (playMatch) playUrl = `https://cloud.desidubanime.me${playMatch[1]}`;
      }
      const playRes = await axios.get(playUrl, { headers: { ...HEADERS, Referer: 'https://cloud.desidubanime.me/' }, timeout: 12000 });
      const html = String(playRes.data);
      const text = cleanMediaUrl(unpackPacked(html) || html);
      const m3u8 = text.match(/['"](https?:\/\/[^'"]+\.m3u8[^'"]*)['"]/i)?.[1] || null;
      if (m3u8) {
        return { embedUrl: playUrl, m3u8, referer: playUrl, subtitles: extractSubtitlesFromText(text), serverName: 'DesiDub Cloud', type: 'hls' };
      }
    }

    const res = await axios.get(url, { headers: HEADERS, timeout: 10000 });
    const text = cleanMediaUrl(unpackPacked(String(res.data)) || String(res.data));
    const m3u8 = text.match(/(https?:\/\/[^\s"']+\.m3u8[^\s"']*)/i)?.[1] || null;
    if (m3u8) return { embedUrl: url, m3u8, referer: url, subtitles: extractSubtitlesFromText(text), serverName: 'DesiDub', type: 'hls' };
  } catch (err) {
    debugLog('desidub', 'getDesidubStream failed', errInfo(err));
  }
  return null;
}

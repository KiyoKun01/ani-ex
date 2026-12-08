import * as cheerio from 'cheerio';
import axios from 'axios';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { makeClient, makeAjaxClient, DEFAULT_UA, errInfo } from './http.js';
import { cacheGet, cacheSet, debugLog } from './cache.js';

const BASE = (process.env.ANIKOTO_BASE_URL || 'https://anikototv.to').replace(/\/+$/, '');
const http = makeClient(BASE, `${BASE}/`);
const ajax = makeAjaxClient(BASE, `${BASE}/`);

const DEFAULT_HEADERS = {
  'User-Agent': DEFAULT_UA,
  Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,image/avif,image/webp,*/*;q=0.8',
  'Accept-Language': 'en-US,en;q=0.9',
  'Accept-Encoding': 'gzip, deflate, br',
  Connection: 'keep-alive',
  'Cache-Control': 'no-cache',
  Referer: `${BASE}/`,
};

function normalizeTitle(title) {
  return title
    .toLowerCase()
    .replace(/&/g, ' and ')
    .replace(/[’']/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim()
    .replace(/\s+/g, ' ');
}

function scoreTitle(query, title) {
  const needle = normalizeTitle(query);
  const hay = normalizeTitle(title);
  if (!needle || !hay) return 0;
  if (hay === needle) return 100;
  if (hay.startsWith(needle + ' ') || hay.startsWith(needle + ':')) return 90;

  const queryTokens = needle.split(' ').filter(Boolean);
  const titleTokens = hay.split(' ').filter(Boolean);
  if (queryTokens.length < 2 || titleTokens.length < 2) return 0;

  const overlap = queryTokens.filter((token) => titleTokens.includes(token)).length;
  const queryCoverage = overlap / queryTokens.length;
  const titleCoverage = overlap / titleTokens.length;

  if (queryCoverage >= 0.9 && titleCoverage >= 0.6) return 75;
  return 0;
}

export async function searchAnikoto(query) {
  const cacheKey = `anikoto:search:${query.toLowerCase().trim()}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const res = await http.get('/filter', { params: { keyword: query } });
  const $ = cheerio.load(res.data);
  const results = [];

  $('.items.flw-wrap .film_list-wrap .flw-item, .film_list-wrap .flw-item, .ani.items .item, section .items .item').each(
    (_, el) => {
      const $el = $(el);
      const anchor = $el.is('a') ? $el : $el.find('a').first();
      const href = anchor.attr('href') ?? '';
      const slug = href
        .replace(/^https?:\/\/[^/]+/, '')
        .replace(/^\/watch\//, '')
        .replace(/\/ep-\d+$/, '')
        .replace(/\/$/, '');
      const titleAnchor = $el.find('.name, .d-title').first();
      const title = titleAnchor.text().trim() || anchor.attr('title')?.trim() || '';
      const japaneseTitle = titleAnchor.attr('data-jp')?.trim() || anchor.attr('data-jp')?.trim() || undefined;
      if (!slug || !title) return;
      results.push({ slug, title, japaneseTitle });
    }
  );

  cacheSet(cacheKey, results, 'episodes');
  return results;
}

export async function findAnikotoSlug(title) {
  const noPossessive = title.replace(/[’']s\b/gi, '');
  const variants = Array.from(
    new Set(
      [
        title,
        noPossessive,
        title.replace(/[’']/g, ''),
        title.replace(/[+]/g, ' '),
        noPossessive.replace(/[+]/g, ' '),
      ].filter((value) => Boolean(value && value.trim().length >= 4))
    )
  );

  const allResults = [];
  for (const variant of variants) {
    const results = await searchAnikoto(variant).catch(() => []);
    allResults.push(...results);
    // Stop early on exact match
    if (results.some((r) => scoreTitle(title, r.title) === 100 || (r.japaneseTitle && scoreTitle(title, r.japaneseTitle) === 100))) {
      break;
    }
  }

  const unique = Array.from(new Map(allResults.map((result) => [result.slug, result])).values());
  if (!unique.length) return null;

  const ranked = unique
    .map((result) => ({
      result,
      score: Math.max(
        scoreTitle(title, result.title),
        result.japaneseTitle ? scoreTitle(title, result.japaneseTitle) : 0
      ),
    }))
    .filter((entry) => entry.score >= 75)
    .sort((a, b) => b.score - a.score);

  if (!ranked.length) return null;

  const bestScore = ranked[0].score;
  const best = ranked.filter((entry) => entry.score === bestScore);
  if (best.length > 1 && new Set(best.map((entry) => normalizeTitle(entry.result.title))).size > 1) {
    return null;
  }
  return best[0].result.slug;
}

async function fetchRawEpisodes(slug) {
  const cacheKey = `anikoto:eps:${slug}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const res = await http.get(`/watch/${slug}`);
  const $ = cheerio.load(res.data);
  const animeId = $('#watch-main').attr('data-id') ?? '';

  if (animeId && $('#w-episodes a').length === 0) {
    try {
      const data = await ajax.get(`/ajax/episode/list/${animeId}`);
      const result = data.data?.result;
      if (result) {
        const ajaxDoc = cheerio.load(result);
        $('#w-episodes').html(ajaxDoc.root().html() || '');
      }
    } catch {}
  }

  const episodes = [];
  $('#w-episodes ul.ep-range li a, #w-episodes a[href], #w-episodes a[data-num]').each((_, el) => {
    const $el = $(el);
    const href = $el.attr('href') ?? '';
    if (!href.includes('/watch/') && !$el.attr('data-num')) return;

    const epNumRaw =
      $el.attr('data-num') || $el.find('.number, .d-title, span').first().text().trim() || href.split('/ep-')[1] || '';
    const num = parseFloat(epNumRaw);
    if (!Number.isFinite(num)) return;

    episodes.push({
      num,
      title: $el.attr('title')?.trim() || `Episode ${epNumRaw}`,
      dataIds: $el.attr('data-ids') ?? $el.attr('data-id') ?? undefined,
      dataMal: $el.attr('data-mal') ?? undefined,
      dataTimestamp: $el.attr('data-timestamp') ?? undefined,
    });
  });

  const unique = Array.from(new Map(episodes.map((ep) => [ep.num, ep])).values()).sort((a, b) => a.num - b.num);
  if (unique.length > 0) cacheSet(cacheKey, unique, 'episodes');
  return unique;
}

export async function getAnikotoEpisodes(slug) {
  const raw = await fetchRawEpisodes(slug);
  return raw.map((ep) => ({
    num: ep.num,
    id: `${slug}::${ep.num}::${ep.dataIds ?? ''}::${ep.dataMal ?? ''}::${ep.dataTimestamp ?? ''}`,
    title: ep.title,
  }));
}

export async function getAnikotoServers(episodeId) {
  const [slug, epNumStr, dataIds] = episodeId.split('::');
  if (!slug || !epNumStr) return [];

  const servers = [];
  if (dataIds) {
    try {
      const res = await ajax.get('/ajax/server/list', { params: { servers: dataIds } });
      const html = res.data?.result || (typeof res.data === 'string' ? res.data : '');
      const $ = cheerio.load(html);

      $('.server, li').each((_, el) => {
        const $el = $(el);
        const linkId = $el.attr('data-link-id');
        if (!linkId) return;

        const typeLabel = $el.closest('.type').find('label, .name').text().trim().toLowerCase();
        const name = $el.text().trim() || 'Server';
        const svId = $el.attr('data-sv-id') || '';
        const type = typeLabel.includes('dub') ? 'dub' : typeLabel.includes('raw') ? 'raw' : 'sub';

        servers.push({
          name,
          sourceId: `${slug}::${epNumStr}::reg::${linkId}::${svId}::${encodeURIComponent(name)}`,
          type,
        });
      });
    } catch (err) {
      debugLog('anikoto', 'getAnikotoServers failed', errInfo(err));
    }
  }

  return servers;
}

// ── Vidstream / VidPlay ──────────────────────────────────────────
async function resolveVidstream(embedUrl, referer) {
  try {
    const { data: html } = await axios.get(embedUrl, {
      headers: { ...DEFAULT_HEADERS, Referer: referer },
      timeout: 8000,
    });

    const epIdMatch = html.match(/data-ep-id=["'](\d+)["']/);
    const typeMatch = html.match(/type:\s*'(\w+)'/);
    const domain2Match = html.match(/domain2_url:\s*'([^']+)'/);
    if (!epIdMatch || !typeMatch || !domain2Match) return null;

    const epId = epIdMatch[1];
    const epType = typeMatch[1];
    const domain2 = domain2Match[1].trim();

    const saveDataUrl = `${domain2}/save_data.php?id=${epId}-${epType}`;
    const { data } = await axios.get(saveDataUrl, {
      headers: { ...DEFAULT_HEADERS, Referer: referer },
      timeout: 8000,
    });

    const sources = data?.data?.sources ?? [];
    const subtitles = (data?.data?.tracks ?? [])
      .filter((t) => t?.file)
      .map((t) => ({ url: t.file, lang: t.label ?? 'Unknown', default: Boolean(t.default) }));
    const m3u8 = sources[0]?.url;
    if (!m3u8) return null;

    return { embedUrl, m3u8, referer: `${domain2}/`, subtitles, serverName: 'Vidstream', type: 'hls' };
  } catch (err) {
    debugLog('anikoto', 'vidstream failed', errInfo(err));
    return null;
  }
}

// ── Megacloud ────────────────────────────────────────────────────
let _megacloudKeysCache = null;
let _megacloudKeysCacheAt = 0;

async function getMegacloudKeys() {
  const now = Date.now();
  if (_megacloudKeysCache && now - _megacloudKeysCacheAt < 15 * 60 * 1000) return _megacloudKeysCache;
  const { data } = await axios.get(
    'https://raw.githubusercontent.com/yogesh-hacker/MegacloudKeys/refs/heads/main/keys.json',
    { timeout: 5000 }
  );
  _megacloudKeysCache = data;
  _megacloudKeysCacheAt = now;
  return data;
}

async function doMegacloud(embedUrl, html, referer, serverName) {
  try {
    const origin = new URL(embedUrl).origin;
    const match1 = html.match(/\b[a-zA-Z0-9]{48}\b/);
    const match2 = html.match(/\b([a-zA-Z0-9]{16})\b.*?\b([a-zA-Z0-9]{16})\b.*?\b([a-zA-Z0-9]{16})\b/);
    const nonce = match1?.[0] || (match2 ? match2[1] + match2[2] + match2[3] : null);
    if (!nonce) return null;

    const sId = embedUrl.split('/e-1/')[1]?.split('?')[0] ?? embedUrl.split('/').pop()?.split('?')[0];
    const sourcesUrl = `${origin}/embed-2/v3/e-1/getSources?id=${sId}&_k=${nonce}`;

    const { data } = await axios.get(sourcesUrl, {
      headers: { ...DEFAULT_HEADERS, Accept: '*/*', 'X-Requested-With': 'XMLHttpRequest', Referer: referer },
      timeout: 8000,
    });

    const subtitles = (data?.tracks || [])
      .filter((t) => t?.file)
      .map((t) => ({ url: t.file, lang: t.label ?? 'Unknown', default: Boolean(t.default) }));

    let m3u8 = null;
    if (!data?.encrypted || data?.sources?.[0]?.file?.includes('.m3u8')) {
      m3u8 = data?.sources?.[0]?.file ?? null;
    } else {
      const keys = await getMegacloudKeys();
      const secret = keys['mega'];
      const decryptUrl =
        `https://megacloud-api-nine.vercel.app/` +
        `?encrypted_data=${encodeURIComponent(data.sources[0].file)}` +
        `&nonce=${encodeURIComponent(nonce)}` +
        `&secret=${encodeURIComponent(secret)}`;
      const { data: decrypted } = await axios.get(decryptUrl, { timeout: 8000 });
      m3u8 = (typeof decrypted === 'string' ? decrypted : JSON.stringify(decrypted)).match(/"file":"(.*?)"/)?.[1] ?? null;
    }

    if (!m3u8) return null;
    return { embedUrl, m3u8, referer, subtitles, serverName, type: 'hls' };
  } catch (err) {
    debugLog('anikoto', 'megacloud failed', errInfo(err));
    return null;
  }
}

// ── Megaplay 'enc' AES-256-CBC decryption + HMAC URL signing ─────
function decodeScriptString(value) {
  return value.replace(/\\u([\dA-Fa-f]{4})|\\x([\dA-Fa-f]{2})|\\([\\'"bnfrtv0])/g, (_, unicode, hex, escaped) => {
    if (unicode) return String.fromCharCode(Number.parseInt(unicode, 16));
    if (hex) return String.fromCharCode(Number.parseInt(hex, 16));
    return { b: '\b', n: '\n', f: '\f', r: '\r', t: '\t', v: '\v', 0: '\0' }[escaped] ?? escaped;
  });
}

function getScriptStrings(script) {
  const strings = [];
  let index = 0;
  let previous = '';
  while (index < script.length) {
    const char = script[index];
    if (char === '/' && script[index + 1] === '/') {
      index = script.indexOf('\n', index + 2);
      if (index < 0) break;
      continue;
    }
    if (char === '/' && script[index + 1] === '*') {
      index = script.indexOf('*/', index + 2);
      if (index < 0) break;
      index += 2;
      continue;
    }
    if (char === '/' && /[=(:,[!&|?{};]/.test(previous)) {
      index++;
      let inClass = false;
      while (index < script.length) {
        if (script[index] === '\\') {
          index += 2;
          continue;
        }
        if (script[index] === '[') inClass = true;
        if (script[index] === ']') inClass = false;
        if (script[index] === '/' && !inClass) {
          index++;
          while (/[a-z]/i.test(script[index] ?? '')) index++;
          break;
        }
        index++;
      }
      continue;
    }
    if (char === "'" || char === '"') {
      const quote = char;
      let value = '';
      index++;
      while (index < script.length && script[index] !== quote) {
        if (script[index] === '\\' && index + 1 < script.length) value += script[index++];
        value += script[index++];
      }
      strings.push(decodeScriptString(value));
      index++;
      continue;
    }
    if (char === '`') {
      index++;
      while (index < script.length && script[index] !== '`') index += script[index] === '\\' ? 2 : 1;
      index++;
      continue;
    }
    if (!/\s/.test(char)) previous = char;
    index++;
  }
  return [...new Set(strings)];
}

function decryptMegaPlaySource(value, script) {
  if (!value) return null;
  const encrypted = Buffer.from(value, 'base64url');
  if (!encrypted.length || encrypted.length % 16) return null;
  const values = getScriptStrings(script).filter((item) => Buffer.byteLength(item) > 0 && Buffer.byteLength(item) <= 32);
  const ivs = values.filter((item) => Buffer.byteLength(item) === 16);
  for (const keyValue of values) {
    const key = Buffer.alloc(32);
    Buffer.from(keyValue).copy(key);
    for (const ivValue of ivs) {
      try {
        const decipher = crypto.createDecipheriv('aes-256-cbc', key, Buffer.from(ivValue));
        const decrypted = Buffer.concat([decipher.update(encrypted), decipher.final()]);
        const data = JSON.parse(decrypted.toString('utf8'));
        const source = data?.file ?? data?.url ?? data?.sources?.file ?? data?.sources?.[0]?.file;
        if (typeof source === 'string' && source) return source;
      } catch {}
    }
  }
  return null;
}

function getMegaPlaySigningKey(script) {
  const objectName = script.match(/\blet\s+([A-Za-z_$][\w$]*)\s*;\s*!\s*function\s*\(\)\s*\{/i)?.[1];
  const entry = script.match(/\bconst\s+[A-Za-z_$][\w$]*\s*=\s*new URLSearchParams\b/);
  if (!objectName || !entry) return null;

  const encoderIndex = script.indexOf('new TextEncoder();return');
  if (encoderIndex < 0) return null;

  const keyVar = script
    .slice(encoderIndex, encoderIndex + 1600)
    .match(/new TextEncoder\(\);return[\s\S]{0,1200}?\]\(([A-Za-z_$][\w$]*)\),\{/i)?.[1];
  if (!keyVar) return null;

  const keyExpression = script.match(
    new RegExp(`(?:const|let|var)\\s+${keyVar}\\s*=\\s*(${objectName}\\.[A-Za-z_$][\\w$]*\\(\\d+\\))`)
  )?.[1];
  if (!keyExpression) return null;

  try {
    const safeGlobals = Object.assign(Object.create(null), { decodeURI, encodeURI });
    const context = vm.createContext(safeGlobals, {
      codeGeneration: { strings: false, wasm: false },
      microtaskMode: 'afterEvaluate',
    });
    vm.runInContext(`${script.slice(0, entry.index)};__megaPlaySigningKey=${keyExpression};`, context, {
      timeout: 5000,
    });
    return typeof context.__megaPlaySigningKey === 'string' ? context.__megaPlaySigningKey : null;
  } catch {
    return null;
  }
}

function signMegaPlayUrl(value, signingKey) {
  if (!value || !signingKey || /[?&]token=/i.test(value)) return value;
  const match = String(value).match(/\/([a-f0-9]{32})\/([a-f0-9]{32})\//i);
  if (!match) return value;

  const pathKey = `${match[1].toLowerCase()}/${match[2].toLowerCase()}`;
  const payload = `${Math.floor(Date.now() / 1000) + 90}|${pathKey}`;
  const signature = crypto.createHmac('sha256', signingKey).update(payload).digest('base64url');
  const token = `${Buffer.from(payload).toString('base64url')}.${signature}`;
  const endpoint = new URL(value);
  endpoint.searchParams.set('token', token);
  return endpoint.href;
}

async function getMegaplayScripts(host, html, referer) {
  try {
    const origin = `https://${host}/`;
    const scriptUrls = [...html.matchAll(/<script[^>]+src=["']([^"']+)["']/gi)].map((m) => new URL(m[1], origin).href);
    const contents = await Promise.all(
      scriptUrls.map((url) =>
        axios
          .get(url, { headers: { ...DEFAULT_HEADERS, Referer: referer }, timeout: 8000 })
          .then((res) => res.data)
          .catch(() => null)
      )
    );
    const script = contents.find((value) => typeof value === 'string' && /getSources/i.test(value) && /AES-CBC/i.test(value)) ?? null;
    const signingScript = contents.find((value) => typeof value === 'string' && value.includes('[a-f0-9]{32}') && value.includes('token=')) ?? null;
    const signingKey = signingScript ? getMegaPlaySigningKey(signingScript) : null;
    return { script, signingKey };
  } catch {
    return { script: null, signingKey: null };
  }
}

async function doMegaplay(host, html, referer, serverName) {
  const match = html.match(/<title>File ([0-9]+)/);
  if (!match) return null;
  const id = match[1];

  try {
    const { data } = await axios.get(`https://${host}/stream/getSources?id=${id}`, {
      headers: { ...DEFAULT_HEADERS, 'X-Requested-With': 'XMLHttpRequest', Referer: referer },
      timeout: 8000,
    });

    let m3u8 = data?.sources?.file;
    const subtitles = (data?.tracks || [])
      .filter((t) => t?.file)
      .map((t) => ({ url: t.file, lang: t.label ?? 'Unknown', default: Boolean(t.default) }));

    if (!m3u8 && data?.enc) {
      const { script, signingKey } = await getMegaplayScripts(host, html, referer);
      if (script) {
        const decrypted = decryptMegaPlaySource(data.enc, script);
        if (decrypted) {
          m3u8 = signMegaPlayUrl(decrypted, signingKey) ?? decrypted;
        }
      }
    }

    if (m3u8 && m3u8.includes('mewstream.buzz')) {
      let replacementHost = '1oe.lostproject.club';
      const firstTrack = subtitles.find((t) => t.url && !t.url.includes('mewstream.buzz'));
      if (firstTrack) {
        try { replacementHost = new URL(firstTrack.url).host; } catch {}
      }
      try {
        const parsed = new URL(m3u8);
        parsed.host = replacementHost;
        m3u8 = parsed.toString();
      } catch {}
    }

    if (!m3u8) return null;
    return { embedUrl: `https://${host}/`, m3u8, referer, subtitles, serverName, type: 'hls' };
  } catch (err) {
    debugLog('anikoto', 'megaplay failed', errInfo(err));
    return null;
  }
}

async function resolveAnikotoEmbed(embedUrl, serverName) {
  try {
    const hostname = new URL(embedUrl).hostname;

    if (hostname.includes('megaplay.buzz') || hostname.includes('vidwish.live') || hostname.includes('megacloud.bloggy.click')) {
      const url = embedUrl.replace('vidwish.live', 'megaplay.buzz').replace('megacloud.bloggy.click', 'megaplay.buzz');
      const host = new URL(url).host;
      const referer = `https://${host}/`;
      const { data: html } = await axios.get(url, { headers: { ...DEFAULT_HEADERS, Referer: referer }, timeout: 8000 });
      return doMegaplay(host, html, referer, serverName);
    }

    if (hostname.includes('megacloud.blog')) {
      const referer = new URL(embedUrl).origin + '/';
      const { data: html } = await axios.get(embedUrl, { headers: { ...DEFAULT_HEADERS, Referer: referer }, timeout: 8000 });
      return doMegacloud(embedUrl, html, referer, serverName);
    }

    if (hostname.includes('vidtube.site')) {
      const host = new URL(embedUrl).host;
      const referer = `https://${host}/`;
      const { data: html } = await axios.get(embedUrl, { headers: { ...DEFAULT_HEADERS, Referer: referer }, timeout: 8000 });
      return doMegaplay(host, html, referer, serverName);
    }

    let currentUrl = embedUrl;
    for (let i = 0; i < 2; i++) {
      const host = new URL(currentUrl).host;
      const referer = `https://${host}/`;
      const res = await axios.get(currentUrl, { headers: { ...DEFAULT_HEADERS, Referer: referer }, timeout: 8000 });
      const html = res.data;
      const resolvedUrl = res.request?.res?.responseUrl;
      if (resolvedUrl && resolvedUrl !== currentUrl) currentUrl = resolvedUrl;

      const iframeMatch = typeof html === 'string' ? html.match(/<iframe[^>]+src=["']([^"']+)["']/i) : null;
      if (iframeMatch) {
        const resolved = new URL(iframeMatch[1], currentUrl).toString();
        if (resolved !== currentUrl) {
          currentUrl = resolved;
          continue;
        }
      }

      const finalHost = new URL(currentUrl).hostname;
      if (finalHost.includes('megaplay.buzz') || finalHost.includes('vidwish.live') || finalHost.includes('vidtube.site')) {
        return doMegaplay(new URL(currentUrl).host, html, `https://${new URL(currentUrl).host}/`, serverName);
      }
      if (finalHost.includes('megacloud.blog')) {
        return doMegacloud(currentUrl, html, `https://${new URL(currentUrl).host}/`, serverName);
      }
      return null;
    }
    return null;
  } catch (err) {
    debugLog('anikoto', 'resolveAnikotoEmbed failed', errInfo(err));
    return null;
  }
}

export async function getAnikotoEmbedUrl(sourceId) {
  const parts = sourceId.split('::');
  if (parts[0] === 'kiwi') return null;

  const [slug, epNumStr, , linkId, svId, encodedName] = parts;
  if (!slug || !linkId) return null;
  const serverName = encodedName ? decodeURIComponent(encodedName) : 'Anikoto';

  try {
    const svParam = svId ? { sv: svId } : {};
    const epReferer = `${BASE}/watch/${slug}/ep-${epNumStr}`;
    const res = await ajax.get('/ajax/server', {
      params: { get: linkId, ...svParam },
      headers: { Referer: epReferer },
    });
    const embedUrl = res.data?.result?.url;
    if (!embedUrl) return null;

    const lower = serverName.toLowerCase();
    const isVidstreamLike = lower.includes('vidstream') || lower.includes('vidplay') || lower.includes('vid-');

    let result = null;
    if (isVidstreamLike) {
      result = await resolveVidstream(embedUrl, epReferer).catch(() => null);
      if (result) result.serverName = serverName;
    }
    if (!result) {
      result = await resolveAnikotoEmbed(embedUrl, serverName);
    }
    return result;
  } catch (err) {
    debugLog('anikoto', 'getAnikotoEmbedUrl failed', errInfo(err));
    return null;
  }
}

export async function resolveMegaPlayPlayer(playerUrl) {
  return resolveAnikotoEmbed(playerUrl, 'MegaPlay Direct');
}

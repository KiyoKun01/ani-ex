import * as cheerio from 'cheerio';
import { makeClient } from './http.js';
import { cacheGet, cacheSet } from './cache.js';

const BASE = 'https://myanimelist.net';
const http = makeClient(BASE, `${BASE}/`);

class RateLimitQueue {
  constructor(delayMs) {
    this.delayMs = delayMs;
    this.queue = [];
    this.running = false;
  }

  add(task) {
    return new Promise((resolve, reject) => {
      this.queue.push(async () => {
        try {
          resolve(await task());
        } catch (e) {
          reject(e);
        }
      });
      this.process();
    });
  }

  async process() {
    if (this.running) return;
    this.running = true;
    while (this.queue.length) {
      const task = this.queue.shift();
      await task();
      if (this.queue.length) await new Promise((r) => setTimeout(r, this.delayMs));
    }
    this.running = false;
  }
}

const malQueue = new RateLimitQueue(600);

function fullSizeImage(url) {
  if (!url) return null;
  return url
    .replace(/\/r\/\d+x\d+\//, '/')
    .replace(/\?s=[a-f0-9]+$/i, '')
    .replace(/([tv])\.jpg$/i, '.jpg');
}

function sidebarRow($, label) {
  let match = null;
  $('.leftside .spaceit_pad, .leftside .spaceit').each((_, el) => {
    const dark = $(el).find('span.dark_text').first();
    if (dark.length && dark.text().trim().replace(/:$/, '').toLowerCase() === label.toLowerCase()) {
      match = $(el);
    }
  });
  return match;
}

function sidebarText($, label) {
  const row = sidebarRow($, label);
  if (!row) return null;
  const clone = row.clone();
  clone.find('span.dark_text').remove();
  const text = clone.text().trim().replace(/^,\s*/, '');
  return text && text.toLowerCase() !== 'unknown' && text !== 'add some' ? text : null;
}

function sidebarLinks($, label) {
  const row = sidebarRow($, label);
  if (!row) return [];
  const out = [];
  row.find('a').each((_, a) => {
    const t = $(a).text().trim();
    if (t) out.push(t);
  });
  return out;
}

async function scrapeAnimeDetails(malId) {
  const res = await http.get(`/anime/${malId}`);
  const $ = cheerio.load(res.data);

  const title =
    $('h1.title-name strong').first().text().trim() ||
    $('span[itemprop="name"]').first().text().trim();
  if (!title) return null;

  const synopsisRaw = $('p[itemprop="description"]').first().text().trim();
  const synopsis = synopsisRaw ? synopsisRaw.replace(/\[Written by MAL Rewrite\]/i, '').trim() || null : null;

  const image = fullSizeImage(
    $('img[itemprop="image"]').first().attr('data-src') ||
      $('img[itemprop="image"]').first().attr('src') ||
      null
  );

  const scoreText = $('span[itemprop="ratingValue"]').first().text().trim();
  const score = scoreText && !isNaN(parseFloat(scoreText)) ? parseFloat(scoreText) : null;

  const episodesText = sidebarText($, 'Episodes');
  const episodes = episodesText ? parseInt(episodesText, 10) || null : null;

  return {
    malId,
    title,
    titleEnglish: sidebarText($, 'English'),
    titleJapanese: sidebarText($, 'Japanese'),
    synopsis,
    image,
    type: sidebarText($, 'Type'),
    episodes,
    status: sidebarText($, 'Status'),
    score,
    genres: sidebarLinks($, 'Genres'),
    studios: sidebarLinks($, 'Studios'),
  };
}

export async function getAnimeDetails(malId) {
  const cacheKey = `mal:anime:${malId}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const result = await malQueue.add(() => scrapeAnimeDetails(malId));
  if (result) cacheSet(cacheKey, result, 'mapping');
  return result;
}

export async function searchAnime(query, limit = 15) {
  const q = query.trim();
  if (!q) return [];
  const cacheKey = `mal:search:${q.toLowerCase()}:${limit}`;
  const cached = cacheGet(cacheKey);
  if (cached) return cached;

  const result = await malQueue.add(async () => {
    const res = await http.get('/anime.php', {
      params: { q, cat: 'anime' },
      headers: {
        'User-Agent':
          'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1',
      },
    });
    const $ = cheerio.load(res.data);
    const items = [];
    const seen = new Set();

    $('a.box-unit1-btn').each((_, a) => {
      const card = $(a);
      const href = card.attr('href');
      if (!href) return;
      const idMatch = href.match(/\/anime\/(\d+)\//);
      if (!idMatch) return;
      const malId = parseInt(idMatch[1], 10);
      if (seen.has(malId)) return;

      const title = card.find('li.title').first().text().trim();
      if (!title) return;

      const img = card.find('img').first();
      const image = fullSizeImage(img.attr('data-src') || img.attr('src') || null);
      const scoreLi = card.find('li').filter((_, li) => $(li).find('span').first().text().trim() === 'Score').first();
      const scoreText = scoreLi.length ? scoreLi.clone().find('span').remove().end().text().trim() : '';
      const score = scoreText && !isNaN(parseFloat(scoreText)) ? parseFloat(scoreText) : null;
      const ddText = card.find('dd').first().text().trim();
      const ddMatch = ddText.match(/^(\S+)\s+(\d+)\s*eps?/i);

      seen.add(malId);
      items.push({
        malId,
        title,
        image,
        type: ddMatch ? ddMatch[1] : null,
        episodes: ddMatch ? parseInt(ddMatch[2], 10) : null,
        score,
      });
    });

    return items.slice(0, limit);
  });

  cacheSet(cacheKey, result, 'stream');
  return result;
}

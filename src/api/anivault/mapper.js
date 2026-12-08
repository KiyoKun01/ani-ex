import { anilistClient } from './http.js';
import { cacheGet, cacheSet } from './cache.js';
import { findAnimeHeavenId } from './animeheaven.js';
import { findAnikotoSlug } from './anikoto.js';
import { findDesidubSlug } from './desidub.js';
import { getAnimeDetails } from './mal.js';

async function enrichSource(result, source) {
  if (!result || result.title === 'Unknown') return result;
  const tryTitles = [result.title, result.altTitle].filter(Boolean);

  if (source === 'animeheaven' && !result.siteIds.animeheaven) {
    for (const t of tryTitles) {
      const id = await findAnimeHeavenId(t).catch(() => null);
      if (id) { result.siteIds.animeheaven = id; break; }
    }
  } else if (source === 'anikoto' && !result.siteIds.anikoto) {
    for (const t of tryTitles) {
      const slug = await findAnikotoSlug(t).catch(() => null);
      if (slug) { result.siteIds.anikoto = slug; break; }
    }
  } else if (source === 'desidub' && !result.siteIds.desidub) {
    for (const t of tryTitles) {
      const slug = await findDesidubSlug(t).catch(() => null);
      if (slug) { result.siteIds.desidub = slug; break; }
    }
  }
  return result;
}

async function getAnilistTitle(anilistId) {
  const query = `query ($id: Int) {
    Media(id: $id, type: ANIME) { idMal title { romaji english } }
  }`;
  const res = await anilistClient.post('', { query, variables: { id: anilistId } });
  const media = res.data?.data?.Media;
  const english = media?.title?.english ?? null;
  const romaji = media?.title?.romaji ?? null;
  return {
    title: english ?? romaji ?? 'Unknown',
    altTitle: english && romaji && english !== romaji ? romaji : null,
    malId: media?.idMal ?? null,
  };
}

export async function getSiteIds(anilistId, source, knownMeta = null) {
  const cacheKey = `siteids:${anilistId}`;
  const cached = cacheGet(cacheKey);
  if (cached) {
    await enrichSource(cached, source);
    cacheSet(cacheKey, cached);
    return cached;
  }

  let info = knownMeta;
  if (!info || (!info.title && !info.altTitle)) {
    info = await getAnilistTitle(anilistId).catch(() => ({ title: 'Unknown', altTitle: null, malId: null }));
  }

  const result = {
    anilistId,
    malId: info.malId ?? null,
    title: info.title || 'Unknown',
    altTitle: info.altTitle || null,
    siteIds: {},
  };

  await enrichSource(result, source);
  cacheSet(cacheKey, result);
  return result;
}

export async function getSiteIdsByMal(malId, source) {
  const cacheKey = `siteids:mal:${malId}`;
  const cached = cacheGet(cacheKey);
  if (cached) {
    await enrichSource(cached, source);
    cacheSet(cacheKey, cached);
    return cached;
  }

  const details = await getAnimeDetails(malId).catch(() => null);
  if (!details) return null;

  const result = {
    anilistId: null,
    malId,
    title: details.titleEnglish || details.title || 'Unknown',
    altTitle: details.title && details.titleEnglish && details.title !== details.titleEnglish ? details.title : null,
    siteIds: {},
  };

  await enrichSource(result, source);
  cacheSet(cacheKey, result);
  return result;
}

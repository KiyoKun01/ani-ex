import axios from 'axios';
import { resolveMegaPlayPlayer } from './anikoto.js';
import { DEFAULT_UA, errInfo } from './http.js';
import { debugLog } from './cache.js';

export async function getMegaPlayStream(malId, anilistId, episode, language = 'sub') {
  if (!Number.isInteger(episode) || episode < 1) return null;
  const idKind = malId && Number(malId) > 0 ? 'mal' : anilistId && Number(anilistId) > 0 ? 'ani' : null;
  const id = idKind === 'mal' ? Number(malId) : Number(anilistId);
  if (!idKind || !Number.isInteger(id) || id <= 0) return null;

  const playerUrl = `https://megaplay.buzz/stream/${idKind}/${id}/${episode}/${encodeURIComponent(language)}`;
  try {
    const response = await axios.get(playerUrl, {
      headers: {
        'User-Agent': DEFAULT_UA,
        Accept: 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'en-US,en;q=0.9',
        Referer: 'https://megaplay.buzz/',
      },
      timeout: 12000,
      maxRedirects: 5,
    });
    const finalUrl = response.request?.res?.responseUrl || playerUrl;
    const html = typeof response.data === 'string' ? response.data : '';
    if (!html || !/<html|<iframe|<title/i.test(html)) return null;

    const stream = await resolveMegaPlayPlayer(finalUrl);
    if (!stream) return null;
    return { ...stream, embedUrl: stream.embedUrl || finalUrl };
  } catch (err) {
    debugLog('megaplay', 'direct player resolution failed', errInfo(err));
    return null;
  }
}

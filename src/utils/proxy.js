import http from 'node:http';
import axios from 'axios';
import { DEFAULT_UA } from '../api/anivault/http.js';

let server = null;
let currentPort = null;

const PNG_MAGIC = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
const PNG_IEND = Buffer.from('49454e44ae426082', 'hex');

function getRefererHeaders(ref) {
  const headers = {
    'User-Agent': DEFAULT_UA,
    Accept: '*/*',
    'Accept-Language': 'en-US,en;q=0.9',
  };
  if (ref && /^https?:\/\//i.test(ref)) {
    headers.Referer = ref;
    try {
      headers.Origin = new URL(ref).origin;
    } catch {}
  }
  return headers;
}

function classifyPlaylistUri(uri) {
  let pathname = '';
  try {
    pathname = new URL(uri).pathname.toLowerCase();
  } catch {
    pathname = String(uri || '').split(/[?#]/)[0].toLowerCase();
  }
  if (pathname.endsWith('.m3u8')) return 'm3u8';
  if (pathname.endsWith('.m4s') || pathname.endsWith('.mp4')) return 'mp4';
  if (pathname.endsWith('.key')) return 'key';
  return 'ts';
}

function rewriteHlsPlaylist(body, sourceUrl, ref) {
  const base = new URL(sourceUrl);
  const proxyPlaylistUri = (uri) => getHlsProxyUrl(new URL(uri, base).toString(), ref);
  const proxySegmentUri = (uri) => {
    const abs = new URL(uri, base).toString();
    const kind = classifyPlaylistUri(abs);
    if (kind === 'm3u8') return getHlsProxyUrl(abs, ref);
    if (kind === 'mp4') return getHlsSegmentProxyUrl(abs, ref, 'mp4');
    if (kind === 'key') return getHlsSegmentProxyUrl(abs, ref, 'key');
    return getHlsSegmentProxyUrl(abs, ref, 'ts');
  };
  const lines = body.split(/\r?\n/);

  let hasDefaultAudio = lines.some(
    (line) => line.includes('#EXT-X-MEDIA:TYPE=AUDIO') && line.includes('DEFAULT=YES')
  );
  let firstAudioMarked = false;
  let nextLineIsVariant = false;

  return lines
    .map((line) => {
      const trimmed = line.trim();
      if (!trimmed) return line;

      let processedLine = line;
      if (!hasDefaultAudio && !firstAudioMarked && trimmed.includes('#EXT-X-MEDIA:TYPE=AUDIO')) {
        processedLine = processedLine
          .replace(/DEFAULT=NO/g, 'DEFAULT=YES')
          .replace(/AUTOSELECT=NO/g, 'AUTOSELECT=YES');
        firstAudioMarked = true;
      }

      if (trimmed.startsWith('#EXT-X-STREAM-INF')) {
        nextLineIsVariant = true;
        return processedLine;
      }

      if (processedLine.trim().startsWith('#') && processedLine.includes('URI=')) {
        const isPlaylistTag = trimmed.startsWith('#EXT-X-MEDIA') || trimmed.startsWith('#EXT-X-I-FRAME-STREAM-INF');
        return processedLine.replace(/URI="([^"]+)"/g, (_m, uri) => {
          const rewritten = isPlaylistTag ? proxyPlaylistUri(uri) : proxySegmentUri(uri);
          return `URI="${rewritten}"`;
        });
      }

      if (processedLine.trim().startsWith('#')) return processedLine;

      if (nextLineIsVariant) {
        nextLineIsVariant = false;
        return proxyPlaylistUri(trimmed);
      }
      return proxySegmentUri(trimmed);
    })
    .join('\n');
}

export async function startProxy() {
  if (server && currentPort) return currentPort;

  return new Promise((resolve, reject) => {
    server = http.createServer(async (req, res) => {
      try {
        const reqUrl = new URL(req.url, `http://127.0.0.1:${currentPort}`);
        const targetUrl = reqUrl.searchParams.get('url');
        const ref = reqUrl.searchParams.get('ref') || undefined;

        if (!targetUrl || !/^https?:\/\//i.test(targetUrl)) {
          res.statusCode = 400;
          return res.end('Missing or invalid ?url=');
        }

        const headers = getRefererHeaders(ref);
        if (req.headers.range) headers.Range = req.headers.range;

        // ── Subtitle Proxy (SRT -> WebVTT) ────────────────────────
        if (reqUrl.pathname.startsWith('/proxy/subtitle')) {
          const upstream = await axios.get(targetUrl, {
            responseType: 'text',
            transformResponse: (d) => d,
            timeout: 10000,
            headers,
          });
          let text = String(upstream.data ?? '');
          if (!text.trim().startsWith('WEBVTT')) {
            text = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
          }
          res.writeHead(200, {
            'Content-Type': 'text/vtt; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          return res.end(text);
        }

        // ── Direct Video Proxy (streaming MP4 with Range support) ──
        if (reqUrl.pathname.startsWith('/proxy/video')) {
          let origin = 'https://animeheaven.me';
          if (ref && /^https?:\/\//i.test(ref)) {
            try { origin = new URL(ref).origin; } catch {}
          }
          const upstream = await axios.get(targetUrl, {
            responseType: 'stream',
            timeout: 20000,
            headers: {
              ...headers,
              Referer: ref || 'https://animeheaven.me/',
              Origin: origin,
            },
            validateStatus: (s) => (s >= 200 && s < 300) || s === 206,
          });

          const outHeaders = {
            'Access-Control-Allow-Origin': '*',
            'Accept-Ranges': upstream.headers['accept-ranges'] || 'bytes',
          };
          for (const h of ['content-type', 'content-length', 'content-range', 'etag', 'last-modified']) {
            if (upstream.headers[h]) outHeaders[h] = upstream.headers[h];
          }
          res.writeHead(upstream.status, outHeaders);
          upstream.data.on('error', () => res.end());
          return upstream.data.pipe(res);
        }

        // ── HLS Playlist & Segment Proxy (with 1 transient retry) ─
        let upstream = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try {
            upstream = await axios.get(targetUrl, {
              responseType: 'arraybuffer',
              timeout: 15000,
              headers,
              validateStatus: (s) => (s >= 200 && s < 300) || s === 206,
            });
            break;
          } catch (fetchErr) {
            const status = fetchErr?.response?.status;
            const retryable = !status || status >= 500 || status === 429;
            if (attempt === 1 || !retryable) throw fetchErr;
            await new Promise((r) => setTimeout(r, 350));
          }
        }

        const contentType = String(upstream.headers['content-type'] ?? '');
        const body = Buffer.from(upstream.data);

        if (targetUrl.includes('.m3u8') || contentType.includes('mpegurl') || body.subarray(0, 7).toString('utf8') === '#EXTM3U') {
          const text = body.toString('utf8');
          if (!text.trim().startsWith('#EXTM3U')) {
            res.statusCode = 502;
            return res.end('Upstream did not return valid m3u8');
          }
          res.writeHead(200, {
            'Content-Type': 'application/vnd.apple.mpegurl; charset=utf-8',
            'Access-Control-Allow-Origin': '*',
          });
          return res.end(rewriteHlsPlaylist(text, targetUrl, ref));
        }

        // Strip PNG header ONLY if buffer genuinely starts with PNG magic bytes AND has IEND
        let payload = body;
        if (body.length > 16 && body.subarray(0, 8).equals(PNG_MAGIC)) {
          const iend = body.indexOf(PNG_IEND);
          if (iend !== -1 && body.length > iend + 8) {
            payload = body.subarray(iend + 8);
          }
        }

        const looksLikeMpegTs = payload.length > 0 && payload[0] === 0x47 && (payload.length < 189 || payload[188] === 0x47);
        const boxTag = payload.length >= 8 ? payload.subarray(4, 8).toString('ascii') : '';
        const looksLikeMp4 = boxTag === 'ftyp' || boxTag === 'moof' || boxTag === 'styp' || boxTag === 'mdat';

        let mime = contentType || 'application/octet-stream';
        if (looksLikeMpegTs || targetUrl.includes('.ts') || contentType.includes('mp2t') || contentType.includes('image/jpeg')) {
          mime = 'video/mp2t';
        } else if (looksLikeMp4 || targetUrl.includes('.m4s') || targetUrl.includes('.mp4') || contentType.includes('mp4')) {
          mime = 'video/mp4';
        }

        const segHeaders = {
          'Content-Type': mime,
          'Content-Length': String(payload.length),
          'Access-Control-Allow-Origin': '*',
        };
        if (upstream.headers['content-range']) segHeaders['Content-Range'] = upstream.headers['content-range'];
        res.writeHead(upstream.status, segHeaders);
        return res.end(payload);
      } catch (err) {
        if (!res.headersSent) {
          res.statusCode = err?.response?.status || 502;
          res.end(err?.message || 'Proxy error');
        } else {
          res.end();
        }
      }
    });

    server.listen(0, '127.0.0.1', () => {
      currentPort = server.address().port;
      resolve(currentPort);
    });

    server.on('error', (err) => {
      server = null;
      currentPort = null;
      reject(err);
    });
  });
}

export function stopProxy() {
  if (server) {
    try { server.close(); } catch {}
    server = null;
    currentPort = null;
  }
}

export function getHlsProxyUrl(targetUrl, ref) {
  if (!server || !currentPort) throw new Error('Proxy server is not running');
  const refParam = ref ? `&ref=${encodeURIComponent(ref)}` : '';
  return `http://127.0.0.1:${currentPort}/proxy/hls/stream.m3u8?url=${encodeURIComponent(targetUrl)}${refParam}`;
}

export function getHlsSegmentProxyUrl(targetUrl, ref, ext = 'ts') {
  if (!server || !currentPort) throw new Error('Proxy server is not running');
  const safeExt = /^[a-z0-9]{1,8}$/i.test(ext) ? ext : 'ts';
  const refParam = ref ? `&ref=${encodeURIComponent(ref)}` : '';
  return `http://127.0.0.1:${currentPort}/proxy/hls/seg.${safeExt}?url=${encodeURIComponent(targetUrl)}${refParam}`;
}

export function getVideoProxyUrl(targetUrl, ref) {
  if (!server || !currentPort) throw new Error('Proxy server is not running');
  const refParam = ref ? `&ref=${encodeURIComponent(ref)}` : '';
  return `http://127.0.0.1:${currentPort}/proxy/video/video.mp4?url=${encodeURIComponent(targetUrl)}${refParam}`;
}

export function getSubtitleProxyUrl(targetUrl, ref) {
  if (!server || !currentPort) throw new Error('Proxy server is not running');
  const refParam = ref ? `&ref=${encodeURIComponent(ref)}` : '';
  return `http://127.0.0.1:${currentPort}/proxy/subtitle/sub.vtt?url=${encodeURIComponent(targetUrl)}${refParam}`;
}

export function getProxyUrl(targetUrl, options = {}) {
  if (options.type === 'mp4') return getVideoProxyUrl(targetUrl, options.referer);
  return getHlsProxyUrl(targetUrl, options.referer);
}

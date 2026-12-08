// ─── Terminal Episode Downloader ─────────────────────────────────
// Downloads MP4 directly or HLS (.m3u8) streams via ffmpeg (or pure-Node TS fallback)
// Also downloads English subtitle (.vtt) alongside video if available

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawn } from 'node:child_process';
import axios from 'axios';
import { getConfig, getDefaultDownloadDir } from './config.js';
import { startProxy, getHlsProxyUrl, getVideoProxyUrl } from './proxy.js';
import { DEFAULT_UA } from '../api/anivault/http.js';

export function sanitizeFilename(name) {
  return String(name || 'Unknown')
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'Anime';
}

export function hasFfmpeg() {
  try {
    const cmd = process.platform === 'win32' ? 'where' : 'which';
    execFileSync(cmd, ['ffmpeg'], { stdio: 'ignore' });
    return true;
  } catch {
    const scoopPath = path.join(os.homedir(), 'scoop', 'shims', 'ffmpeg.exe');
    return process.platform === 'win32' && fs.existsSync(scoopPath);
  }
}

function getFfmpegBin() {
  if (process.platform === 'win32') {
    const scoopPath = path.join(os.homedir(), 'scoop', 'shims', 'ffmpeg.exe');
    if (fs.existsSync(scoopPath)) return scoopPath;
  }
  return 'ffmpeg';
}

function pickSubtitleTrack(subtitles) {
  if (!Array.isArray(subtitles) || subtitles.length === 0) return null;
  const tracks = subtitles.filter((s) => s?.url && s.kind !== 'thumbnails');
  return (
    tracks.find((s) => /english|\ben\b/i.test(s.lang || s.label || '') && s.default) ||
    tracks.find((s) => /english|\ben\b/i.test(s.lang || s.label || '')) ||
    tracks.find((s) => s.default) ||
    tracks[0] ||
    null
  );
}

async function downloadSubtitleFile(subUrl, outSubPath, referer) {
  try {
    const headers = { 'User-Agent': DEFAULT_UA };
    if (referer) headers.Referer = referer;
    const res = await axios.get(subUrl, { responseType: 'text', transformResponse: (d) => d, timeout: 10000, headers });
    let text = String(res.data || '');
    if (!text.trim().startsWith('WEBVTT')) {
      text = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    }
    fs.writeFileSync(outSubPath, text, 'utf8');
    return outSubPath;
  } catch {
    return null;
  }
}

function parseVariantQuality(masterText, masterUrl, preferredQuality = 'best') {
  const lines = masterText.split(/\r?\n/);
  const variants = [];
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim();
    if (line.startsWith('#EXT-X-STREAM-INF')) {
      const resMatch = line.match(/RESOLUTION=\d+x(\d+)/i);
      const bwMatch = line.match(/BANDWIDTH=(\d+)/i);
      const nextUri = lines.slice(i + 1).find((l) => l.trim() && !l.trim().startsWith('#'))?.trim();
      if (nextUri) {
        variants.push({
          height: resMatch ? parseInt(resMatch[1], 10) : 0,
          bandwidth: bwMatch ? parseInt(bwMatch[1], 10) : 0,
          url: new URL(nextUri, masterUrl).toString(),
        });
      }
    }
  }
  if (variants.length === 0) return masterUrl;
  variants.sort((a, b) => b.height - a.height || b.bandwidth - a.bandwidth);
  if (preferredQuality && /\d+/.test(preferredQuality)) {
    const targetH = parseInt(preferredQuality.match(/\d+/)[0], 10);
    const exact = variants.find((v) => v.height === targetH);
    if (exact) return exact.url;
  }
  return variants[0].url;
}

async function downloadDirectMp4(url, outPath, referer, onProgress) {
  const partPath = `${outPath}.part`;
  const headers = { 'User-Agent': DEFAULT_UA };
  if (referer) {
    headers.Referer = referer;
    try { headers.Origin = new URL(referer).origin; } catch {}
  }

  try {
    const res = await axios.get(url, { responseType: 'stream', timeout: 30000, headers });
    const totalBytes = parseInt(res.headers['content-length'] || '0', 10) || 0;
    let downloadedBytes = 0;

    await new Promise((resolve, reject) => {
      const writer = fs.createWriteStream(partPath);
      res.data.on('data', (chunk) => {
        downloadedBytes += chunk.length;
        if (onProgress) {
          const percent = totalBytes > 0 ? Math.min(99, Math.round((downloadedBytes / totalBytes) * 100)) : null;
          onProgress({ percent, downloadedBytes, totalBytes, stage: 'downloading' });
        }
      });
      res.data.on('error', reject);
      writer.on('error', reject);
      writer.on('finish', resolve);
      res.data.pipe(writer);
    });

    fs.renameSync(partPath, outPath);
  } catch (err) {
    try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
    throw err;
  }
}

function parsePlaylistDurationSec(text) {
  let sum = 0;
  for (const m of String(text || '').matchAll(/#EXTINF:\s*([\d.]+)/gi)) {
    const d = parseFloat(m[1]);
    if (Number.isFinite(d) && d > 0) sum += d;
  }
  return sum;
}

function summarizeFfmpegError(lines) {
  const noiseRe = /^(?:ffmpeg version|built with|configuration:|lib\w+|Metadata:|Input #|Output #|Stream #|Duration:|Press \[q\]|size=|frame=)/i;
  const meaningful = lines.filter((l) => l && !noiseRe.test(l));
  const picked = (meaningful.length > 0 ? meaningful : lines).slice(-3).join(' ');
  return picked.replace(/\s+/g, ' ').trim();
}

async function downloadHlsWithFfmpeg(proxyPlaylistUrl, outPath, onProgress, initialTotalSec = 0) {
  const partPath = `${outPath}.part.mp4`;
  const ffmpeg = getFfmpegBin();
  const isHlsUrl = /^https?:\/\//i.test(proxyPlaylistUrl) || /\.m3u8(\?|$)/i.test(proxyPlaylistUrl);
  const inputArgs = isHlsUrl ? ['-allowed_extensions', 'ALL', '-i', proxyPlaylistUrl] : ['-i', proxyPlaylistUrl];

  await new Promise((resolve, reject) => {
    const proc = spawn(
      ffmpeg,
      ['-y', '-loglevel', 'info', '-stats', ...inputArgs, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', partPath],
      { stdio: ['ignore', 'ignore', 'pipe'], windowsHide: true }
    );

    const errLines = [];
    let totalSec = initialTotalSec || 0;
    let lastEmitAt = 0;
    let lastPct = -1;
    proc.stderr.on('data', (d) => {
      const s = d.toString();
      for (const rawLine of s.split(/[\r\n]+/)) {
        const line = rawLine.trim();
        if (!line) continue;
        if (!/^size=|^frame=/.test(line)) {
          errLines.push(line);
          if (errLines.length > 40) errLines.shift();
        }
      }
      const durM = s.match(/Duration:\s*(\d+):(\d+):([\d.]+)/);
      if (durM) {
        const parsed = Number(durM[1]) * 3600 + Number(durM[2]) * 60 + Number(durM[3]);
        if (parsed > 0) totalSec = parsed;
      }
      const timeM = s.match(/time=(\d+):(\d+):([\d.]+)/);
      if (timeM && onProgress) {
        const curSec = Number(timeM[1]) * 3600 + Number(timeM[2]) * 60 + Number(timeM[3]);
        const percent = totalSec > 0 ? Math.min(99, Math.round((curSec / totalSec) * 100)) : null;
        const now = Date.now();
        if ((percent !== null && percent !== lastPct) || now - lastEmitAt >= 350) {
          lastEmitAt = now;
          if (percent !== null) lastPct = percent;
          onProgress({ percent, currentTime: timeM[0].replace('time=', ''), stage: 'remuxing' });
        }
      }
    });

    proc.on('error', reject);
    proc.on('exit', (code) => {
      if (code === 0 && fs.existsSync(partPath)) {
        resolve();
      } else {
        try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
        const msg = summarizeFfmpegError(errLines);
        reject(new Error(msg ? `ffmpeg (${code}): ${msg}` : `ffmpeg exited with code ${code}`));
      }
    });
  });

  fs.renameSync(partPath, outPath);
}

async function downloadHlsPureNode(proxyMasterUrl, outPath, preferredQuality, onProgress) {
  const partPath = `${outPath}.part`;
  const masterText = (await axios.get(proxyMasterUrl, { responseType: 'text', timeout: 15000 })).data;
  const variantUrl = parseVariantQuality(String(masterText), proxyMasterUrl, preferredQuality);
  const playlistText = variantUrl === proxyMasterUrl
    ? String(masterText)
    : String((await axios.get(variantUrl, { responseType: 'text', timeout: 15000 })).data);

  const segments = playlistText
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !l.startsWith('#'))
    .map((l) => new URL(l, variantUrl).toString());

  if (segments.length === 0) throw new Error('No HLS segments found in playlist');

  const buffers = new Array(segments.length);
  let nextIdx = 0;
  let completed = 0;

  async function worker() {
    while (true) {
      const idx = nextIdx++;
      if (idx >= segments.length) return;
      const res = await axios.get(segments[idx], { responseType: 'arraybuffer', timeout: 20000 });
      buffers[idx] = Buffer.from(res.data);
      completed++;
      if (onProgress) {
        onProgress({
          percent: Math.round((completed / segments.length) * 100),
          completedSegments: completed,
          totalSegments: segments.length,
          stage: 'segments',
        });
      }
    }
  }

  try {
    await Promise.all(Array.from({ length: Math.min(4, segments.length) }, worker));

    const stream = fs.createWriteStream(partPath);
    for (const buf of buffers) stream.write(buf);
    await new Promise((resolve, reject) => {
      stream.on('error', reject);
      stream.on('finish', resolve);
      stream.end();
    });

    fs.renameSync(partPath, outPath);
  } catch (err) {
    try { if (fs.existsSync(partPath)) fs.unlinkSync(partPath); } catch {}
    throw err;
  }
}

/**
 * Download an episode stream to disk
 * @param {object} resolvedStream - { url, referer, subtitles, type, hlsProxyUrl, mp4ProxyUrl }
 * @param {object} meta - { animeName, episodeNumber, mode, outputDir, quality }
 * @param {function} onProgress - progress callback
 */
export async function downloadEpisode(resolvedStream, meta, onProgress = null) {
  const baseDir = meta.outputDir || getConfig('downloadDir', '') || getDefaultDownloadDir();
  const showDir = path.join(baseDir, sanitizeFilename(meta.animeName));
  fs.mkdirSync(showDir, { recursive: true });

  const epStr = String(meta.episodeNumber || 1).padStart(2, '0');
  const modeTag = (meta.mode || 'sub').toUpperCase();
  const baseName = `${sanitizeFilename(meta.animeName)} - EP ${epStr} [${modeTag}]`;

  const useFfmpeg = hasFfmpeg();
  const isMp4 = resolvedStream.type === 'mp4';
  const ext = isMp4 || useFfmpeg ? '.mp4' : '.ts';
  const outPath = path.join(showDir, `${baseName}${ext}`);

  if (onProgress) onProgress({ percent: 0, stage: 'preparing', filePath: outPath });

  let finalOutPath = outPath;

  if (isMp4) {
    const mp4Url = resolvedStream.mp4ProxyUrl || resolvedStream.url;
    await downloadDirectMp4(mp4Url, finalOutPath, resolvedStream.referer, onProgress);
  } else {
    let proxyUrl = resolvedStream.hlsProxyUrl;
    if (!proxyUrl) {
      await startProxy();
      proxyUrl = getHlsProxyUrl(resolvedStream.url, resolvedStream.referer);
    }

    if (useFfmpeg) {
      const masterText = String((await axios.get(proxyUrl, { responseType: 'text', timeout: 15000 })).data || '');
      const chosenVariant = parseVariantQuality(masterText, proxyUrl, meta.quality || 'best');
      let estDurationSec = parsePlaylistDurationSec(masterText);
      if (estDurationSec <= 0 && chosenVariant !== proxyUrl) {
        try {
          const varText = (await axios.get(chosenVariant, { responseType: 'text', timeout: 10000 })).data;
          estDurationSec = parsePlaylistDurationSec(varText);
        } catch {}
      }
      try {
        await downloadHlsWithFfmpeg(chosenVariant, finalOutPath, onProgress, estDurationSec);
      } catch {
        // Fallback: fetch segments via pure Node (handles disguised CDN segments) then remux locally
        const tsFallbackPath = outPath.replace(/\.mp4$/i, '.ts');
        await downloadHlsPureNode(proxyUrl, tsFallbackPath, meta.quality || 'best', onProgress);
        try {
          await downloadHlsWithFfmpeg(tsFallbackPath, finalOutPath, onProgress, estDurationSec);
          try { if (fs.existsSync(tsFallbackPath)) fs.unlinkSync(tsFallbackPath); } catch {}
        } catch {
          if (!fs.existsSync(tsFallbackPath)) throw new Error('Failed to download or remux HLS stream');
          finalOutPath = tsFallbackPath;
        }
      }
    } else {
      await downloadHlsPureNode(proxyUrl, finalOutPath, meta.quality || 'best', onProgress);
    }
  }

  let subtitlePath = null;
  const subTrack = pickSubtitleTrack(resolvedStream.subtitles);
  if (subTrack?.url) {
    const subFile = path.join(showDir, `${baseName}.vtt`);
    subtitlePath = await downloadSubtitleFile(subTrack.url, subFile, resolvedStream.referer);
  }

  if (onProgress) onProgress({ percent: 100, stage: 'done', filePath: finalOutPath, subtitlePath });
  return { filePath: finalOutPath, subtitlePath };
}

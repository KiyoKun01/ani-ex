// ─── Video Player Launcher ───────────────────────────────────────
// Launches anime episodes via mpv (default) or VLC (fallback)
// Supports --referrer and subtitle tracks for AnimeKai streams

import { execSync, spawn } from 'child_process';
import path from 'path';
import fs from 'fs';
import os from 'os';
import { startProxy, getProxyUrl } from './proxy.js';

/**
 * Check if a command exists on the system
 */
function hasCommand(cmd) {
  try {
    const isWin = process.platform === 'win32';
    execSync(`${isWin ? 'where' : 'which'} ${cmd}`, { stdio: 'ignore' });
    return true;
  } catch {
    if (cmd === 'vlc' && process.platform === 'win32') {
      return fs.existsSync('C:\\Program Files\\VideoLAN\\VLC\\vlc.exe') ||
        fs.existsSync('C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe');
    }
    return false;
  }
}

/**
 * Detect available player: mpv > vlc > none
 */
function detectPlayer() {
  if (hasCommand('mpv')) return 'mpv';
  if (hasCommand('vlc')) return 'vlc';
  return null;
}

/**
 * Launch video playback
 * @param {string} streamUrl - Streaming URL (m3u8 or mp4)
 * @param {string} title - Episode title for display
 * @param {object} options - { referer, subtitleUrl, subtitles, type, preferredPlayer }
 */
export async function launchPlayer(streamUrl, title = 'Anime Episode', options = {}) {
  const player = options.preferredPlayer || detectPlayer();

  // Start local proxy to bypass PNG Steganography
  await startProxy();
  const proxiedUrl = getProxyUrl(streamUrl);

  // If there's an English subtitle URL, download it locally first
  if (options.subtitles && Array.isArray(options.subtitles) && options.subtitles.length > 0) {
    const englishSub = options.subtitles.find(s =>
      s.lang?.toLowerCase().includes('english') && s.kind !== 'thumbnails'
    );
    if (englishSub && englishSub.url.startsWith('http')) {
      try {
        const subHeaders = {
          'Referer': 'https://animetsu.net/',
          'Origin': 'https://animetsu.net',
        };
        const res = await fetch(englishSub.url, { headers: subHeaders });
        if (res.ok) {
          const text = await res.text();
          const tmpDir = path.join(os.tmpdir(), 'aniex_subs');
          if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
          const subPath = path.join(tmpDir, `sub_${Date.now()}.vtt`);
          fs.writeFileSync(subPath, text);
          options.subtitleUrl = subPath;
        }
      } catch (err) {
        // Subtitle download failed silently
      }
    }
  } else if (options.subtitleUrl && options.subtitleUrl.startsWith('http')) {
    try {
      const subHeaders = {
        'Referer': 'https://animetsu.net/',
        'Origin': 'https://animetsu.net',
      };
      const res = await fetch(options.subtitleUrl, { headers: subHeaders });
      if (res.ok) {
        const text = await res.text();
        const tmpDir = path.join(os.tmpdir(), 'aniex_subs');
        if (!fs.existsSync(tmpDir)) fs.mkdirSync(tmpDir, { recursive: true });
        const subPath = path.join(tmpDir, `sub_${Date.now()}.vtt`);
        fs.writeFileSync(subPath, text);
        options.subtitleUrl = subPath;
      }
    } catch (err) {
      // Subtitle download failed silently
    }
  }

  if (player === 'mpv') {
    return launchMpv(proxiedUrl, title, options);
  } else if (player === 'vlc') {
    return launchVlc(proxiedUrl, title, options);
  } else {
    throw new Error('No video player found. Install mpv (recommended) or VLC.');
  }
}

/**
 * Launch video in mpv player (default)
 * Uses spawn() with argument array to avoid cmd.exe quote mangling
 */
function launchMpv(streamUrl, title, options = {}) {
  const isProxied = streamUrl.startsWith('http://127.0.0.1');

  // Build args as a clean array — NO manual quoting needed with spawn()
  const args = [
    streamUrl,
    `--title=${title}`,
    '--force-window=yes',
    '--keep-open=yes',
  ];

  if (!isProxied) {
    const ua = options.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';
    if (options.referer) {
      args.push(`--referrer=${options.referer}`);
      args.push(`--http-header-fields=Referer: ${options.referer},User-Agent: ${ua}`);
    } else {
      args.push(`--http-header-fields=User-Agent: ${ua}`);
    }
  }

  // Add subtitle track
  if (options.subtitleUrl) {
    args.push(`--sub-file=${options.subtitleUrl}`);
    args.push('--sub-visibility=yes');
  }

  const child = spawn('mpv', args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  return { player: 'mpv', pid: child.pid };
}

/**
 * Launch video in VLC player (fallback)
 * Uses spawn() with argument array to avoid cmd.exe quote mangling
 */
function launchVlc(streamUrl, title, options = {}) {
  const ua = options.userAgent || 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0.0.0 Safari/537.36';

  const args = [
    streamUrl,
    `--meta-title=${title}`,
    `--http-user-agent=${ua}`,
  ];

  if (options.referer) {
    args.push(`--http-referrer=${options.referer}`);
  }

  // Add subtitle track
  if (options.subtitleUrl) {
    args.push(`--sub-file=${options.subtitleUrl}`);
  }

  // Resolve VLC executable path
  let vlcExe = 'vlc';
  if (process.platform === 'win32') {
    try {
      execSync('where vlc', { stdio: 'ignore' });
    } catch {
      if (fs.existsSync('C:\\Program Files\\VideoLAN\\VLC\\vlc.exe')) {
        vlcExe = 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe';
      } else if (fs.existsSync('C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe')) {
        vlcExe = 'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe';
      }
    }
  }

  const child = spawn(vlcExe, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.unref();

  return { player: 'vlc', pid: child.pid };
}




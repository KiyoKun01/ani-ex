// ─── Cross-Platform Video Player Launcher ────────────────────────
// Supports Windows, macOS (mpv/IINA/VLC), Linux (mpv/VLC/Flatpak),
// and Android Termux (mpv CLI / mpv-android / VLC Android / termux-open-url)

import { execFileSync, spawn } from 'node:child_process';
import path from 'node:path';
import fs from 'node:fs';
import os from 'node:os';
import axios from 'axios';
import { startProxy, getProxyUrl } from './proxy.js';
import { DEFAULT_UA } from '../api/anivault/http.js';

export function isTermux() {
  return process.platform === 'android' || Boolean(process.env.TERMUX_VERSION) || fs.existsSync('/data/data/com.termux');
}

function hasCommand(cmd) {
  try {
    const isWin = process.platform === 'win32';
    execFileSync(isWin ? 'where' : 'which', [cmd], { stdio: 'ignore' });
    return true;
  } catch {
    if (cmd === 'vlc' && process.platform === 'win32') {
      return (
        fs.existsSync('C:\\Program Files\\VideoLAN\\VLC\\vlc.exe') ||
        fs.existsSync('C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe')
      );
    }
    if (process.platform === 'darwin') {
      if (cmd === 'vlc') return fs.existsSync('/Applications/VLC.app/Contents/MacOS/VLC');
      if (cmd === 'iina') return fs.existsSync('/Applications/IINA.app/Contents/MacOS/iina-cli') || fs.existsSync('/Applications/IINA.app');
    }
    return false;
  }
}

export function getAvailablePlayers() {
  if (isTermux()) {
    const players = ['mpv-android', 'vlc-android'];
    if (hasCommand('mpv')) players.push('mpv');
    if (hasCommand('termux-open-url')) players.push('termux-open');
    return players;
  }

  const players = [];
  if (hasCommand('mpv')) players.push('mpv');
  if (process.platform === 'darwin' && hasCommand('iina')) players.push('iina');
  if (hasCommand('vlc')) players.push('vlc');
  return players.length > 0 ? players : ['mpv', 'vlc'];
}

export function detectPlayer() {
  if (isTermux()) {
    // If Termux has X11/Wayland active and CLI mpv installed, prefer native mpv;
    // otherwise launch Android's mpv-android app via Intent
    if ((process.env.DISPLAY || process.env.WAYLAND_DISPLAY) && hasCommand('mpv')) {
      return 'mpv';
    }
    return 'mpv-android';
  }
  if (hasCommand('mpv')) return 'mpv';
  if (process.platform === 'darwin' && hasCommand('iina')) return 'iina';
  if (hasCommand('vlc')) return 'vlc';
  return null;
}

function pickPreferredSubtitle(subtitles) {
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

async function downloadTempSubtitle(url, referer) {
  try {
    const headers = { 'User-Agent': DEFAULT_UA };
    if (referer) headers.Referer = referer;
    const res = await axios.get(url, { responseType: 'text', transformResponse: (d) => d, timeout: 8000, headers });
    let text = String(res.data || '');
    if (!text.trim().startsWith('WEBVTT')) {
      text = 'WEBVTT\n\n' + text.replace(/(\d{2}:\d{2}:\d{2}),(\d{3})/g, '$1.$2');
    }
    const tmpDir = path.join(os.tmpdir(), 'aniex_subs');
    fs.mkdirSync(tmpDir, { recursive: true });
    const subPath = path.join(tmpDir, `sub_${Date.now()}.vtt`);
    fs.writeFileSync(subPath, text, 'utf8');
    return subPath;
  } catch {
    return null;
  }
}

/**
 * Launch video playback
 * @param {string} streamUrl - Streaming URL (m3u8 or mp4)
 * @param {string} title - Episode title for display
 * @param {object} options - { referer, subtitleUrl, subtitles, type, preferredPlayer, hlsProxyUrl, mp4ProxyUrl }
 */
export async function launchPlayer(streamUrl, title = 'Anime Episode', options = {}) {
  const detected = detectPlayer();
  let player = options.preferredPlayer || detected;

  // On Termux without GUI, map plain 'mpv'/'vlc' config cleanly to Android Intents
  if (isTermux() && !(process.env.DISPLAY || process.env.WAYLAND_DISPLAY)) {
    if (player === 'mpv') player = 'mpv-android';
    if (player === 'vlc') player = 'vlc-android';
  }

  let playbackUrl = streamUrl;
  if (options.type === 'mp4' && options.mp4ProxyUrl) {
    playbackUrl = options.mp4ProxyUrl;
  } else if (options.type !== 'mp4' && options.hlsProxyUrl) {
    playbackUrl = options.hlsProxyUrl;
  } else if (/^https?:\/\//i.test(streamUrl)) {
    await startProxy();
    playbackUrl = getProxyUrl(streamUrl, { type: options.type, referer: options.referer });
  }

  // Download primary English subtitle track to temp VTT file if available
  let localSubPath = options.subtitleUrl || null;
  if (!localSubPath) {
    const subTrack = pickPreferredSubtitle(options.subtitles);
    if (subTrack?.url?.startsWith('http')) {
      localSubPath = await downloadTempSubtitle(subTrack.url, options.referer);
    }
  } else if (localSubPath.startsWith('http')) {
    localSubPath = await downloadTempSubtitle(localSubPath, options.referer);
  }

  const playerOpts = { ...options, subtitleUrl: localSubPath };

  if (player === 'mpv') return launchMpv(playbackUrl, title, playerOpts);
  if (player === 'vlc') return launchVlc(playbackUrl, title, playerOpts);
  if (player === 'iina') return launchIina(playbackUrl, title, playerOpts);
  if (player === 'mpv-android') return launchAndroidIntent(playbackUrl, title, 'mpv', playerOpts);
  if (player === 'vlc-android') return launchAndroidIntent(playbackUrl, title, 'vlc', playerOpts);
  if (player === 'termux-open') return launchTermuxOpen(playbackUrl);

  throw new Error('No supported video player found. Install mpv (recommended), VLC, or mpv-android on Termux.');
}

function launchMpv(streamUrl, title, options = {}) {
  const args = [
    streamUrl,
    `--title=${title}`,
    '--force-window=yes',
    '--keep-open=yes',
  ];

  if (options.subtitleUrl) {
    args.push(`--sub-file=${options.subtitleUrl}`);
    args.push('--sub-visibility=yes');
  }

  const child = spawn('mpv', args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.on('error', () => {});
  child.unref();
  return { player: 'mpv', pid: child.pid };
}

function launchIina(streamUrl, title, options = {}) {
  const iinaBin = fs.existsSync('/Applications/IINA.app/Contents/MacOS/iina-cli')
    ? '/Applications/IINA.app/Contents/MacOS/iina-cli'
    : 'iina';
  const args = [streamUrl];
  if (options.subtitleUrl) args.push(`--mpv-sub-file=${options.subtitleUrl}`);

  const child = spawn(iinaBin, args, { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return { player: 'iina', pid: child.pid };
}

function launchVlc(streamUrl, title, options = {}) {
  const args = [streamUrl, `--meta-title=${title}`];
  if (options.subtitleUrl) args.push(`--sub-file=${options.subtitleUrl}`);

  let vlcExe = 'vlc';
  if (process.platform === 'win32' && !hasCommand('vlc')) {
    if (fs.existsSync('C:\\Program Files\\VideoLAN\\VLC\\vlc.exe')) {
      vlcExe = 'C:\\Program Files\\VideoLAN\\VLC\\vlc.exe';
    } else if (fs.existsSync('C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe')) {
      vlcExe = 'C:\\Program Files (x86)\\VideoLAN\\VLC\\vlc.exe';
    }
  } else if (process.platform === 'darwin' && fs.existsSync('/Applications/VLC.app/Contents/MacOS/VLC')) {
    vlcExe = '/Applications/VLC.app/Contents/MacOS/VLC';
  }

  const child = spawn(vlcExe, args, {
    detached: true,
    stdio: 'ignore',
    windowsHide: false,
  });
  child.on('error', () => {});
  child.unref();
  return { player: 'vlc', pid: child.pid };
}

function launchAndroidIntent(streamUrl, title, target = 'mpv', options = {}) {
  const component =
    target === 'vlc'
      ? 'org.videolan.vlc/org.videolan.vlc.gui.video.VideoPlayerActivity'
      : 'is.xyz.mpv/.MPVActivity';

  const args = [
    'start',
    '--user',
    '0',
    '-a',
    'android.intent.action.VIEW',
    '-d',
    streamUrl,
    '-t',
    'video/*',
    '-e',
    'title',
    title,
    '-n',
    component,
  ];

  // Note: am returns immediately after dispatching the Android Intent
  try {
    const child = spawn('am', args, { detached: true, stdio: 'ignore' });
    child.on('error', () => launchTermuxOpen(streamUrl));
    child.unref();
    return { player: target === 'vlc' ? 'vlc-android' : 'mpv-android', pid: child.pid };
  } catch {
    return launchTermuxOpen(streamUrl);
  }
}

function launchTermuxOpen(streamUrl) {
  const cmd = hasCommand('termux-open-url') ? 'termux-open-url' : 'xdg-open';
  const child = spawn(cmd, [streamUrl], { detached: true, stdio: 'ignore' });
  child.on('error', () => {});
  child.unref();
  return { player: cmd, pid: child.pid };
}

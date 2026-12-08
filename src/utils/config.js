// ─── Config Persistence ──────────────────────────────────────────
// Saves/loads user preferences to ~/.aniex/config.json

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function getConfigDir() {
  return process.env.ANIEX_HOME || path.join(os.homedir(), '.aniex');
}

function getConfigFile() {
  return path.join(getConfigDir(), 'config.json');
}

export function getDefaultDownloadDir() {
  // Prefer shared Android Downloads on Termux if storage permission was granted
  const termuxDownloads = path.join(os.homedir(), 'storage', 'downloads');
  if ((process.platform === 'android' || process.env.TERMUX_VERSION) && fs.existsSync(termuxDownloads)) {
    return path.join(termuxDownloads, 'ani-ex');
  }
  return path.join(os.homedir(), 'Downloads', 'ani-ex');
}

const DEFAULTS = {
  player: 'mpv',
  recentSearches: [],
  apiUrl: '',
  imageProtocol: 'sixel', // 'sixel' (Sixel HD default) | 'off' (Text Only)
  theme: 'tokyo',         // 'tokyo' | 'mono' | 'velvet'
  defaultAudio: 'sub',    // 'sub' | 'dub' | 'hindi'
  downloadDir: '',
};

export function loadConfig() {
  try {
    const dir = getConfigDir();
    const file = getConfigFile();
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(file)) {
      const raw = fs.readFileSync(file, 'utf-8');
      return { ...DEFAULTS, ...JSON.parse(raw) };
    }
  } catch {
    // Silent fail — return defaults
  }
  return { ...DEFAULTS };
}

export function saveConfig(key, value) {
  try {
    const config = loadConfig();
    config[key] = value;
    const dir = getConfigDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(getConfigFile(), JSON.stringify(config, null, 2), 'utf-8');
    return config;
  } catch {
    return null;
  }
}

export function getConfig(key, fallback = null) {
  const config = loadConfig();
  if (config[key] !== undefined && config[key] !== '') return config[key];
  return fallback;
}

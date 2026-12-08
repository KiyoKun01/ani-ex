// ─── Async Terminal Image Renderer (Sixel HD Portrait / Text-Only) ─
// Downloads anime poster and renders via chafa --format=sixel preserving true portrait aspect.
// Supports Sixel HD (default when chafa is installed) and Text Only ('off') mode.

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { execFile, execFileSync } from 'node:child_process';
import { promisify } from 'node:util';
import { getConfig } from './config.js';

const execFileAsync = promisify(execFile);
const CACHE_DIR = path.join(os.tmpdir(), 'aniex_img_cache');
try { fs.mkdirSync(CACHE_DIR, { recursive: true }); } catch {}

let CHAFA_BIN = null;
try {
  const isWin = process.platform === 'win32';
  execFileSync(isWin ? 'where' : 'which', ['chafa'], { stdio: 'ignore' });
  CHAFA_BIN = 'chafa';
} catch {
  const scoopPath = path.join(os.homedir(), 'scoop', 'shims', 'chafa.exe');
  if (process.platform === 'win32' && fs.existsSync(scoopPath)) {
    CHAFA_BIN = scoopPath;
  }
}

export function hasChafa() {
  return Boolean(CHAFA_BIN);
}

/**
 * Returns configured image mode ('sixel' default, or 'off' for Text Only).
 * Coerces legacy 'auto' and 'symbols' values cleanly to 'sixel'.
 */
export function getConfiguredImageMode() {
  if (process.env.ANIEX_NO_IMAGES === '1') return 'off';
  const pref = String(getConfig('imageProtocol', 'sixel') || 'sixel').toLowerCase();
  return pref === 'off' ? 'off' : 'sixel';
}

/**
 * Effective image protocol used at render time ('sixel' | 'off').
 */
export function getImageProtocol() {
  const mode = getConfiguredImageMode();
  if (mode === 'off' || !CHAFA_BIN) return 'off';
  return 'sixel';
}

/**
 * Build portrait-preserving chafa Sixel arguments (no --stretch distortion).
 */
export function buildChafaArgs(filePath, width, height) {
  return [
    '--format=sixel',
    filePath,
    '--size', `${width}x${height}`,
    '--color-space', 'din99d',
    '--color-extractor', 'median',
    '--dither', 'none',
    '--animate', 'off',
  ];
}

// Bounded concurrency pool so image conversions never saturate CPU or spawn bursts
const MAX_CONCURRENT_CHAFA = 3;
let activeJobs = 0;
const jobQueue = [];

function runPooled(fn) {
  return new Promise((resolve, reject) => {
    const task = async () => {
      activeJobs++;
      try {
        resolve(await fn());
      } catch (e) {
        reject(e);
      } finally {
        activeJobs--;
        const next = jobQueue.shift();
        if (next) next();
      }
    };

    if (activeJobs < MAX_CONCURRENT_CHAFA) task();
    else jobQueue.push(task);
  });
}

async function downloadImage(url) {
  if (!url) return null;
  try {
    const hash = crypto.createHash('md5').update(url).digest('hex');
    const ext = url.includes('.png') ? '.png' : '.jpg';
    const filePath = path.join(CACHE_DIR, `${hash}${ext}`);

    if (fs.existsSync(filePath)) {
      const stat = fs.statSync(filePath);
      if (Date.now() - stat.mtimeMs < 6 * 3600000) return filePath;
    }

    const res = await fetch(url, { signal: AbortSignal.timeout(6000) });
    if (!res.ok) return null;
    const buffer = Buffer.from(await res.arrayBuffer());
    fs.writeFileSync(filePath, buffer);
    return filePath;
  } catch {
    return null;
  }
}

function cleanChafaOutput(raw) {
  const cleaned = raw
    .replace(/\x1b\[\?25[hl]/g, '')
    .replace(/\x1b\[\d+;\d+[Hf]/g, '')
    .replace(/\x1b\[\d*[ABCD]/g, '')
    .replace(/\x1b\[\d*[JK]/g, '')
    .replace(/\x1b\[\d*[ST]/g, '')
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[\d;]*[A-HJKST]/g, '');
  const sixelMatch = cleaned.match(/\x1bP[^\x1b]*q[\s\S]*?\x1b\\/);
  return sixelMatch ? sixelMatch[0] : cleaned.trim();
}

/**
 * Render a portrait anime poster asynchronously via chafa --format=sixel
 * @param {string} url
 * @param {object} opts - { width, height, emptyOnOff }
 * @returns {Promise<string>} Sixel art string or placeholder/empty in Text Only mode
 */
export async function renderImage(url, opts = {}) {
  const width = opts.width || 16;
  const height = opts.height || 11;
  const protocol = getImageProtocol();

  if (protocol === 'off' || !CHAFA_BIN) {
    return opts.emptyOnOff ? '' : createPlaceholder(width, height);
  }

  const renderKey = crypto.createHash('md5').update(`${url}|${width}x${height}|sixel_portrait_v2`).digest('hex');
  const artCachePath = path.join(CACHE_DIR, `${renderKey}.art`);
  try {
    if (fs.existsSync(artCachePath)) {
      const cached = fs.readFileSync(artCachePath, 'utf8');
      if (cached) return cached;
    }
  } catch {}

  const filePath = await downloadImage(url);
  if (!filePath) return opts.emptyOnOff ? '' : createPlaceholder(width, height);

  try {
    const art = await runPooled(async () => {
      const args = buildChafaArgs(filePath, width, height);
      const { stdout } = await execFileAsync(CHAFA_BIN, args, {
        encoding: 'utf8',
        timeout: 4500,
        windowsHide: true,
        maxBuffer: 2 * 1024 * 1024,
      });
      return cleanChafaOutput(stdout).trimEnd();
    });

    if (art) {
      try { fs.writeFileSync(artCachePath, art, 'utf8'); } catch {}
      return art;
    }
    return opts.emptyOnOff ? '' : createPlaceholder(width, height);
  } catch {
    return opts.emptyOnOff ? '' : createPlaceholder(width, height);
  }
}

function createPlaceholder(width, height) {
  const lines = [];
  const w = Math.max(8, Math.min(width, 20));
  const h = Math.max(4, Math.min(height, 8));

  lines.push('┌' + '─'.repeat(w - 2) + '┐');
  for (let i = 0; i < h - 2; i++) {
    if (i === Math.floor((h - 2) / 2)) {
      const label = w >= 12 ? ' No Image ' : ' N/A ';
      const pad = Math.max(0, w - 2 - label.length);
      const left = Math.floor(pad / 2);
      const right = pad - left;
      lines.push('│' + ' '.repeat(left) + label.slice(0, w - 2) + ' '.repeat(right) + '│');
    } else {
      lines.push('│' + ' '.repeat(w - 2) + '│');
    }
  }
  lines.push('└' + '─'.repeat(w - 2) + '┘');

  return lines.join('\n');
}

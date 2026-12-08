import fs from 'fs';
import path from 'path';
import os from 'os';

// ─── In-Memory TTL Cache ─────────────────────────────────────────
const store = new Map();

const TTL_MS = {
  mapping:  24 * 60 * 60 * 1000, // 24h
  episodes: 60 * 60 * 1000,      // 1h
  stream:   5 * 60 * 1000,       // 5m
};

export function cacheGet(key) {
  const entry = store.get(key);
  if (!entry) return null;
  if (entry.expiresAt && Date.now() > entry.expiresAt) {
    store.delete(key);
    return null;
  }
  return entry.value;
}

export function cacheSet(key, value, type = 'mapping') {
  const ttl = TTL_MS[type] || TTL_MS.mapping;
  store.set(key, { value, expiresAt: Date.now() + ttl });
}

export function cacheDel(key) {
  store.delete(key);
}

// ─── Silent Debug Logger (never pollutes TUI stdout/stderr) ───────
const DEBUG_ENABLED = process.env.ANIEX_DEBUG === '1';
function getLogPath() {
  return path.join(process.env.ANIEX_HOME || path.join(os.homedir(), '.aniex'), 'debug.log');
}

export function debugLog(scope, message, extra = undefined) {
  if (!DEBUG_ENABLED) return;
  try {
    const logPath = getLogPath();
    const dir = path.dirname(logPath);
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    const line = `[${new Date().toISOString()}] [${scope}] ${message}${extra !== undefined ? ' ' + JSON.stringify(extra) : ''}\n`;
    fs.appendFileSync(logPath, line, 'utf8');
  } catch {
    // ignore log failures
  }
}

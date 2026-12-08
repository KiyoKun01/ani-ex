// ─── Watch History & Continue Watching Persistence ───────────────
// Stores last watched episodes and per-anime episode progress in ~/.aniex/history.json

import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

function getHistoryDir() {
  return process.env.ANIEX_HOME || path.join(os.homedir(), '.aniex');
}

function getHistoryFile() {
  return path.join(getHistoryDir(), 'history.json');
}
const MAX_HISTORY_ITEMS = 30;

function readHistoryFile() {
  try {
    const file = getHistoryFile();
    if (!fs.existsSync(file)) return [];
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'));
    return Array.isArray(parsed) ? parsed : [];
  } catch {
    return [];
  }
}

function writeHistoryFile(items) {
  try {
    fs.mkdirSync(getHistoryDir(), { recursive: true });
    fs.writeFileSync(getHistoryFile(), JSON.stringify(items, null, 2), 'utf-8');
  } catch {}
}

/**
 * Record watched episode progress for an anime
 */
export function recordWatchProgress({
  showId,
  malId = null,
  animeName,
  imageUrl = null,
  episodeNumber,
  totalEpisodes = null,
  mode = 'sub',
  providerName = null,
}) {
  if (!showId || !animeName) return null;
  const epNum = parseFloat(episodeNumber);
  if (!Number.isFinite(epNum) || epNum <= 0) return null;

  const items = readHistoryFile();
  const key = String(showId);
  const existingIdx = items.findIndex((item) => String(item.showId) === key);
  const existing = existingIdx >= 0 ? items[existingIdx] : null;

  const watchedSet = new Set(Array.isArray(existing?.watchedEpisodes) ? existing.watchedEpisodes : []);
  watchedSet.add(epNum);
  const watchedEpisodes = Array.from(watchedSet).sort((a, b) => a - b);

  const resolvedTotal = totalEpisodes || existing?.totalEpisodes || null;
  const nextEpisode = resolvedTotal && epNum >= resolvedTotal ? epNum : epNum + 1;

  const updatedEntry = {
    showId,
    malId: malId || existing?.malId || null,
    animeName: animeName || existing?.animeName || 'Unknown',
    imageUrl: imageUrl || existing?.imageUrl || null,
    lastEpisode: epNum,
    nextEpisode,
    totalEpisodes: resolvedTotal,
    mode: mode || existing?.mode || 'sub',
    providerName: providerName || existing?.providerName || null,
    watchedEpisodes,
    updatedAt: Date.now(),
  };

  if (existingIdx >= 0) items.splice(existingIdx, 1);
  items.unshift(updatedEntry);

  const trimmed = items.slice(0, MAX_HISTORY_ITEMS);
  writeHistoryFile(trimmed);
  return updatedEntry;
}

export function getContinueWatching(limit = 12) {
  const items = readHistoryFile();
  return items.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0)).slice(0, limit);
}

export function getAnimeHistory(showId) {
  if (!showId) return null;
  const key = String(showId);
  return readHistoryFile().find((item) => String(item.showId) === key) || null;
}

export function removeWatchHistory(showId) {
  const key = String(showId);
  const filtered = readHistoryFile().filter((item) => String(item.showId) !== key);
  writeHistoryFile(filtered);
  return filtered;
}

export function clearWatchHistory() {
  writeHistoryFile([]);
}

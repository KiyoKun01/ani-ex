// ─── Background Download Queue Store ─────────────────────────────
// Tracks active, completed, and failed episode downloads across views
// and exposes reactive listener updates for header [Queue ↓N] & Queue view.

import { downloadEpisode } from '../utils/downloader.js';

let jobs = [];
let nextId = 1;
const listeners = new Set();

function notify() {
  const snapshot = getDownloadJobs();
  for (const fn of listeners) {
    try { fn(snapshot); } catch {}
  }
}

export function subscribeQueue(fn) {
  listeners.add(fn);
  return () => listeners.delete(fn);
}

export function getDownloadJobs() {
  return jobs.map((j) => ({ ...j }));
}

export function getActiveDownloadCount() {
  return jobs.filter((j) => j.status === 'queued' || j.status === 'downloading').length;
}

export function clearCompletedDownloads() {
  jobs = jobs.filter((j) => j.status === 'queued' || j.status === 'downloading');
  notify();
}

export function removeDownloadJob(id) {
  jobs = jobs.filter((j) => j.id !== id);
  notify();
}

export function clearAllJobsForTest() {
  jobs = [];
  nextId = 1;
  notify();
}

/**
 * Start a background episode download without duplicating an active download for the same episode.
 */
export async function startDownloadJob(meta, resolvedStream, opts = {}) {
  const dlFn = opts.downloader || downloadEpisode;
  const epStr = String(meta.episodeNumber || '1');
  const mode = String(meta.mode || 'sub').toLowerCase();
  const key = `${meta.showId || meta.animeName}:${epStr}:${mode}`;

  const existing = jobs.find((j) => j.key === key && (j.status === 'queued' || j.status === 'downloading'));
  if (existing) {
    return existing;
  }

  const job = {
    id: nextId++,
    key,
    showId: meta.showId || null,
    malId: meta.malId || null,
    animeName: meta.animeName || 'Unknown',
    episodeNumber: epStr,
    mode,
    providerName: meta.providerName || resolvedStream?.providerName || 'Auto',
    status: 'downloading',
    stage: 'preparing',
    percent: 0,
    filePath: null,
    subtitlePath: null,
    error: null,
    createdAt: Date.now(),
  };

  jobs.unshift(job);
  if (jobs.length > 30) jobs = jobs.slice(0, 30);
  notify();

  try {
    const result = await dlFn(
      resolvedStream,
      { animeName: job.animeName, episodeNumber: job.episodeNumber, mode: job.mode },
      (prog) => {
        if (prog && prog.percent !== null && prog.percent !== undefined) {
          job.percent = prog.percent;
        }
        if (prog?.stage) job.stage = prog.stage;
        if (prog?.filePath) job.filePath = prog.filePath;
        notify();
      }
    );

    job.status = 'done';
    job.stage = 'done';
    job.percent = 100;
    job.filePath = result?.filePath || job.filePath;
    job.subtitlePath = result?.subtitlePath || null;
    notify();
    return job;
  } catch (err) {
    const rawMsg = err?.message?.trim() || err?.errors?.[0]?.message?.trim() || err?.code || '';
    const cleaned = String(rawMsg).replace(/[\r\n]+/g, ' ').replace(/\s+/g, ' ').trim();
    job.status = 'error';
    job.stage = 'failed';
    job.error = cleaned || 'Download failed';
    notify();
    return job;
  }
}

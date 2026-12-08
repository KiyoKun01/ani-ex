// ─── Queue & Watch History Screen ([4 Queue]) ────────────────────
// Live offline download progress + persistent error/save records
// paired with full Continue Watching resume ledger.

import blessed from 'neo-blessed';
import {
  COLORS,
  BOX,
  escapeBlessedTags,
  trunc,
  renderProgressBar,
} from './components.js';
import {
  getDownloadJobs,
  clearCompletedDownloads,
  removeDownloadJob,
  subscribeQueue,
} from './queue.js';
import { getContinueWatching, removeWatchHistory } from '../utils/history.js';
import { getConfig, getDefaultDownloadDir } from '../utils/config.js';

export function showQueueScreen(layout, navigate) {
  const { screen, content, setTab, setStatus, registerViewCleanup, bindKey, isModalBlocking } = layout;

  setTab('queue');
  let alive = true;
  let activePane = 'history'; // 'downloads' | 'history'

  const termW = screen.width || 80;
  const isNarrow = termW < 76;
  const saveDir = getConfig('downloadDir', '') || getDefaultDownloadDir();

  const dlPane = blessed.box({
    parent: content,
    top: 0,
    left: isNarrow ? 0 : 2,
    width: isNarrow ? '100%' : '100%-4',
    height: '45%',
    label: ` {${COLORS.accent}-fg}downloads (${escapeBlessedTags(trunc(saveDir, 38))}){/} `,
    border: 'line',
    tags: true,
    style: { bg: COLORS.surface, border: { fg: COLORS.border } },
  });

  const dlList = blessed.list({
    parent: dlPane,
    top: 0,
    left: 0,
    width: '100%-2',
    height: '100%-2',
    scrollable: true,
    mouse: true,
    keys: true,
    vi: true,
    tags: true,
    scrollbar: { ch: BOX.scroll, style: { bg: COLORS.accentDim } },
    style: {
      fg: COLORS.text,
      bg: COLORS.surface,
      selected: { fg: COLORS.textBright, bg: COLORS.highlightBg, bold: true },
    },
  });

  const histPane = blessed.box({
    parent: content,
    top: '45%',
    left: isNarrow ? 0 : 2,
    width: isNarrow ? '100%' : '100%-4',
    height: '55%',
    label: ` {${COLORS.accent}-fg}continue watching{/} `,
    border: 'line',
    tags: true,
    style: { bg: COLORS.surface, border: { fg: COLORS.borderFocus } },
  });

  const histList = blessed.list({
    parent: histPane,
    top: 0,
    left: 0,
    width: '100%-2',
    height: '100%-2',
    scrollable: true,
    mouse: true,
    keys: true,
    vi: true,
    tags: true,
    scrollbar: { ch: BOX.scroll, style: { bg: COLORS.accentDim } },
    style: {
      fg: COLORS.text,
      bg: COLORS.surface,
      selected: { fg: COLORS.textBright, bg: COLORS.highlightBg, bold: true },
    },
  });

  let jobs = [];
  let historyItems = [];

  function renderLists() {
    if (!alive) return;
    jobs = getDownloadJobs();
    historyItems = getContinueWatching(25);

    const prevDlIdx = dlList.selected || 0;
    dlList.clearItems();
    if (jobs.length === 0) {
      dlList.addItem(` {${COLORS.textMuted}-fg}No downloads yet. Press [d] on any episode in Details to download.{/}`);
    } else {
      const dlW = typeof dlPane.width === 'number' && dlPane.width > 0 ? dlPane.width : termW;
      const nameW = Math.max(14, dlW - 44);
      jobs.forEach((j) => {
        const badge = j.status === 'done'
          ? `{${COLORS.success}-fg}[${BOX.check} DONE]{/}`
          : j.status === 'error'
          ? `{${COLORS.error}-fg}[${BOX.cross2} ERR ]{/}`
          : `{${COLORS.info}-fg}[${BOX.download} ${String(j.percent).padStart(2, ' ')}%]{/}`;
        const bar = renderProgressBar(j.percent, 100, 10);
        const barColor = j.status === 'done' ? COLORS.success : j.status === 'error' ? COLORS.error : COLORS.warmAccent;
        const extra = j.status === 'error'
          ? ` {${COLORS.error}-fg}${escapeBlessedTags(trunc(j.error || '', 26))}{/}`
          : ` {${COLORS.textMuted}-fg}${escapeBlessedTags(j.providerName)}{/}`;
        dlList.addItem(` ${badge} {${COLORS.textBright}-fg}${escapeBlessedTags(trunc(j.animeName, nameW))} EP ${j.episodeNumber}{/} {${barColor}-fg}[${bar}]{/}${extra}`);
      });
      dlList.select(Math.min(prevDlIdx, jobs.length - 1));
    }

    const prevHistIdx = histList.selected || 0;
    histList.clearItems();
    if (historyItems.length === 0) {
      histList.addItem(` {${COLORS.textMuted}-fg}Watch history is empty. Play an episode to track Continue Watching.{/}`);
    } else {
      const hW = typeof histPane.width === 'number' && histPane.width > 0 ? histPane.width : termW;
      const nameW = Math.max(16, hW - 40);
      historyItems.forEach((h) => {
        const tot = h.totalEpisodes ? `/${h.totalEpisodes}` : '';
        const bar = h.totalEpisodes ? ` [${renderProgressBar(h.lastEpisode, h.totalEpisodes, 8)}]` : '';
        const modePill = `{${COLORS.subPillBg}-bg}{${COLORS.subPillFg}-fg} ${(h.mode || 'sub').toUpperCase()} {/}`;
        histList.addItem(
          ` {${COLORS.warmAccent}-fg}${BOX.play}{/} {${COLORS.textBright}-fg}${escapeBlessedTags(trunc(h.animeName, nameW))}{/}  {${COLORS.accent}-fg}Next EP ${h.nextEpisode}${tot}{/}{${COLORS.warmAccent}-fg}${bar}{/}  ${modePill}`
        );
      });
      histList.select(Math.min(prevHistIdx, historyItems.length - 1));
    }

    screen.render();
  }

  function updateFocus() {
    dlPane.style.border.fg = activePane === 'downloads' ? COLORS.borderFocus : COLORS.border;
    histPane.style.border.fg = activePane === 'history' ? COLORS.borderFocus : COLORS.border;
    if (!isModalBlocking()) {
      if (activePane === 'downloads') dlList.focus();
      else histList.focus();
    }

    setStatus([
      ['↑↓', 'move'],
      ['tab', activePane === 'downloads' ? 'history' : 'downloads'],
      ['enter', 'details'],
      ['x', 'remove'],
      ['c', 'clear done'],
      ['1', 'home'],
    ]);
    screen.render();
  }

  const unsub = subscribeQueue(renderLists);
  registerViewCleanup(() => {
    alive = false;
    unsub();
  });

  histList.on('select', (_item, idx) => {
    if (isModalBlocking() || !historyItems[idx]) return;
    const item = historyItems[idx];
    navigate('detail', {
      showId: item.showId,
      malId: item.malId,
      animeName: item.animeName,
      imageUrl: item.imageUrl,
      totalEpisodes: item.totalEpisodes,
      episodeNumber: String(item.nextEpisode || item.lastEpisode || 1),
      mode: item.mode || 'sub',
    });
  });

  bindKey(['tab'], () => {
    if (isModalBlocking()) return;
    activePane = activePane === 'history' ? 'downloads' : 'history';
    updateFocus();
  });

  bindKey(['c'], () => {
    if (isModalBlocking()) return;
    clearCompletedDownloads();
    renderLists();
  });

  bindKey(['x'], () => {
    if (isModalBlocking()) return;
    if (activePane === 'downloads') {
      const job = jobs[dlList.selected || 0];
      if (job) removeDownloadJob(job.id);
    } else {
      const item = historyItems[histList.selected || 0];
      if (item) {
        removeWatchHistory(item.showId);
        renderLists();
      }
    }
  });

  bindKey(['b', 'escape', 'backspace'], () => {
    if (isModalBlocking()) return;
    layout.goBack();
  });

  bindKey(['h'], () => {
    if (isModalBlocking()) return;
    navigate('home', { fromBack: true });
  });

  renderLists();
  updateFocus();
}

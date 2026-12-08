// ─── Post-Selection Anime Details + Episodes & Streams Workspace ──
// Combines full metadata + poster with split/tabbed Episode list & Stream picker
// Supports Next/Prev EP in-place, Sub/Dub/DesiDub, Jump-to-EP, and Queue Downloads.

import blessed from 'neo-blessed';
import {
  COLORS,
  BOX,
  escapeBlessedTags,
  trunc,
  wrapText,
  renderStarRating,
  formatGenrePills,
  formatEpisodeItem,
  formatStreamItem,
  renderModeToggle,
  renderProgressBar,
  createLoadingSpinner,
  createErrorBox,
  dismissActiveModal,
} from './components.js';
import { createPosterPainter } from './poster.js';
import {
  getEpisodeList,
  prewarmAnimeSources,
  getPlayableStreams,
  resolveStreamSource,
  resolveFirstPlayableStream,
} from '../api/provider.js';
import { getImageProtocol } from '../utils/image.js';
import { getConfig, saveConfig } from '../utils/config.js';
import { getAnimeHistory, recordWatchProgress } from '../utils/history.js';
import { launchPlayer, detectPlayer, getAvailablePlayers } from '../utils/player.js';
import { startDownloadJob } from './queue.js';

export async function showDetailScreen(layout, navigate, data = {}) {
  const { screen, content, setTab, setStatus, registerViewCleanup, bindKey, isModalBlocking } = layout;

  setTab('detail', trunc(data.animeName || 'Anime', 16));

  let alive = true;
  let streamToken = 0;
  let debounceTimer = null;
  const painter = createPosterPainter(screen, content);

  registerViewCleanup(() => {
    alive = false;
    clearTimeout(debounceTimer);
    painter.dispose();
  });

  if (!data.showId) {
    createErrorBox(content, 'No anime selected yet. Open one from Home [1] or Search [2].');
    bindKey(['b', 'escape', 'backspace'], () => { if (!isModalBlocking()) layout.goBack(); });
    bindKey(['h'], () => { if (!isModalBlocking()) navigate('home', {}); });
    setStatus([['1', 'Home'], ['2', 'Search'], ['b/Esc', 'Back']]);
    screen.render();
    return;
  }

  let currentMode = data.mode || getConfig('defaultAudio', 'sub') || 'sub';
  let includeDesidub = Boolean(data.includeDesidub || currentMode === 'hindi');
  const availablePlayers = getAvailablePlayers();
  let currentPlayer = getConfig('player', '') || detectPlayer() || availablePlayers[0] || 'mpv';
  if (!availablePlayers.includes(currentPlayer)) currentPlayer = availablePlayers[0] || currentPlayer;

  let episodes = [];
  let animeMeta = null;
  let streams = [];
  let streamEpNum = null;
  let streamMode = currentMode;
  let isLoadingStreams = false;
  let selectedEpIdx = 0;
  let focusedPane = 'episodes'; // 'episodes' | 'streams'
  let metaCollapsed = false;
  let isLaunching = false;
  let historyEntry = getAnimeHistory(data.showId);
  let statusBannerText = `{${COLORS.textDim}-fg}Select an episode (${BOX.arrowL}/${BOX.arrowR} switch pane, Enter to play){/}`;

  // Persistent child widgets recreated cleanly on resize/collapse
  let infoBox = null;
  let posterBox = null;
  let episodesBox = null;
  let episodeList = null;
  let streamsBox = null;
  let streamList = null;
  let streamFooterBox = null;
  let termuxTabBar = null;

  function currentEpNum() {
    const ep = episodes[selectedEpIdx];
    return String(ep?.episodeString || ep?.number || data.episodeNumber || 1);
  }

  function boxW(el, fallback) {
    return typeof el?.width === 'number' && el.width > 0 ? el.width : fallback;
  }

  function updateFooterHints() {
    const isNarrow = (screen.width || 80) < 76;
    if (isNarrow) {
      setStatus([
        ['↑↓', focusedPane === 'episodes' ? 'ep' : 'stream'],
        ['←→', 'switch'],
        ['enter', 'play'],
        ['d', 'save'],
        ['b', 'back'],
      ]);
    } else {
      setStatus([
        ['↑↓', focusedPane === 'episodes' ? 'episodes' : 'streams'],
        ['←→', 'pane'],
        ['enter', focusedPane === 'episodes' ? 'play best' : 'play mirror'],
        ['n/[', 'next/prev ep'],
        ['d', 'download'],
        ['p', currentPlayer.toLowerCase()],
        ['?', 'help'],
      ]);
    }
  }

  function renderInfoContent() {
    if (!infoBox) return;
    const w = screen.width || 80;
    const isNarrow = w < 76;
    const imgProto = getImageProtocol();
    const showPoster = Boolean(posterBox);
    const rightPad = showPoster ? 19 : 2;
    const descWidth = Math.max(20, boxW(infoBox, w - 4) - rightPad - 3);
    const modeToggle = renderModeToggle(currentMode, data.subEpisodes, data.dubEpisodes);

    if (metaCollapsed) {
      const title = escapeBlessedTags(trunc(data.animeName || animeMeta?.name || 'Anime', descWidth - 28));
      const watchedCnt = historyEntry?.watchedEpisodes?.length || 0;
      const tot = episodes.length || animeMeta?.totalEpisodes || 0;
      const prog = tot ? `  [${renderProgressBar(watchedCnt, tot, 8)}] ${watchedCnt}/${tot}` : '';
      infoBox.setContent(
        ` {bold}{${COLORS.textBright}-fg}${title}{/}  {${COLORS.warmAccent}-fg}${prog}{/}  ${modeToggle}  {${COLORS.textMuted}-fg}[i] expand{/}`
      );
      return;
    }

    if (!animeMeta) {
      infoBox.setContent(
        [
          '',
          `${' '.repeat(rightPad)}{bold}{${COLORS.textBright}-fg}${escapeBlessedTags(data.animeName || 'Loading anime...')}{/}`,
          `${' '.repeat(rightPad)}{${COLORS.border}-fg}${BOX.h.repeat(Math.min(48, descWidth))}{/}`,
          `${' '.repeat(rightPad)}${modeToggle}  {${COLORS.textMuted}-fg}[Tab] Toggle  ·  [i] Collapse{/}`,
        ].join('\n')
      );
      return;
    }

    const rawPrimary = data.animeName || animeMeta.name || animeMeta.englishName || 'Unknown';
    const primaryTitle = escapeBlessedTags(trunc(rawPrimary, Math.max(10, descWidth - 12)));
    const rawEng = animeMeta.englishName || '';
    const secTitle = rawEng && rawEng.toLowerCase() !== (animeMeta.name || '').toLowerCase()
      ? ` {${COLORS.textDim}-fg}(${escapeBlessedTags(trunc(rawEng, Math.max(8, descWidth - rawPrimary.length - 16))) }){/}`
      : '';
    const formatBadge = animeMeta.type ? `{${COLORS.accent}-fg}[${escapeBlessedTags(animeMeta.type)}]{/}` : '';
    const stars = animeMeta.score ? renderStarRating(animeMeta.score) : '';
    const scorePct = animeMeta.score ? ` {${COLORS.textDim}-fg}${animeMeta.score}%{/}` : '';
    const statusStr = animeMeta.status ? `{${COLORS.success}-fg}${BOX.activeDot} ${escapeBlessedTags(animeMeta.status)}{/}` : '';
    const studios = escapeBlessedTags((animeMeta.studios || []).slice(0, 2).join(', ') || 'Unknown');
    const lastStr = historyEntry ? ` {${COLORS.border}-fg}${BOX.v}{/} {${COLORS.warmAccent}-fg}Last: EP ${historyEntry.lastEpisode}{/}` : '';
    const genres = formatGenrePills(animeMeta.genres || [], isNarrow ? 2 : 4);
    const wrapped = wrapText(animeMeta.description || '', descWidth).slice(0, isNarrow ? 2 : 5);

    const lines = [
      `${' '.repeat(rightPad)}{bold}{${COLORS.textBright}-fg}${primaryTitle}{/}${isNarrow ? '' : secTitle}  ${formatBadge}`,
      `${' '.repeat(rightPad)}${stars}${scorePct}  ${statusStr}  {${COLORS.textMuted}-fg}${studios}{/}${lastStr}`,
      `${' '.repeat(rightPad)}{${COLORS.border}-fg}${BOX.h.repeat(Math.min(70, descWidth))}{/}`,
      ...wrapped.map((l) => `${' '.repeat(rightPad)}{${COLORS.textDim}-fg}${escapeBlessedTags(l)}{/}`),
      ...(!isNarrow ? [`${' '.repeat(rightPad)}${genres}`] : []),
      `${' '.repeat(rightPad)}${modeToggle}  {${COLORS.textMuted}-fg}tab audio  ${BOX.middleDot}  i ${metaCollapsed ? 'expand' : 'collapse'}{/}`,
    ];
    infoBox.setContent(lines.join('\n'));

    const thumbUrl = animeMeta.thumbnail || data.imageUrl;
    if (showPoster && posterBox && thumbUrl && !posterBox._attached) {
      posterBox._attached = true;
      painter.attach(posterBox, thumbUrl, 16, 12);
    }
  }

  function refreshEpisodeListItems() {
    if (!episodeList) return;
    historyEntry = getAnimeHistory(data.showId);
    const savedTop = selectedEpIdx;
    episodeList.clearItems();
    if (episodes.length === 0) {
      episodeList.addItem(` {${COLORS.textMuted}-fg}${BOX.cross2} No ${currentMode.toUpperCase()} episodes available{/}`);
      return;
    }
    const maxTitleW = Math.max(12, boxW(episodesBox, Math.floor((screen.width || 80) * 0.45)) - 22);
    episodes.forEach((ep, i) => {
      episodeList.addItem(formatEpisodeItem(ep, i, historyEntry, maxTitleW));
    });
    selectedEpIdx = Math.max(0, Math.min(savedTop, episodes.length - 1));
    episodeList.select(selectedEpIdx);
  }

  function renderStreamsListItems() {
    if (!streamList || !streamsBox) return;
    const epNum = currentEpNum();
    const audioLbl = currentMode.toUpperCase();
    streamsBox.setLabel(` {${COLORS.accent}-fg}streams · ep ${epNum}{/} {${COLORS.textMuted}-fg}· ${audioLbl.toLowerCase()}{/} `);
    streamList.clearItems();

    if (isLoadingStreams) {
      streamList.addItem(` {${COLORS.textDim}-fg}Loading ${audioLbl} streams for EP ${epNum}...{/}`);
    } else if (streams.length === 0) {
      streamList.addItem(` {${COLORS.warning}-fg}${BOX.cross2} No streams found (${audioLbl}). Try [Tab] or [D] DesiDub.{/}`);
    } else {
      streams.forEach((s, i) => streamList.addItem(formatStreamItem(s, i)));
      streamList.select(0);
    }
    if (streamFooterBox) {
      const sw = boxW(streamsBox, Math.floor((screen.width || 80) * 0.55));
      streamFooterBox.setContent(
        ` {${COLORS.border}-fg}${BOX.h.repeat(Math.max(10, sw - 4))}{/}\n` +
        ` ${statusBannerText}\n` +
        ` {${COLORS.textMuted}-fg}[Enter] Play  [d] Download  [p] Player:${currentPlayer.toUpperCase()}  [D] DesiDub Hindi{/}`
      );
    }
  }

  function updatePaneFocusStyles() {
    if (termuxTabBar && episodesBox && streamsBox) {
      if (focusedPane === 'streams') {
        episodesBox.hide();
        streamsBox.show();
      } else {
        streamsBox.hide();
        episodesBox.show();
      }
    }
    if (episodesBox) {
      episodesBox.style.border.fg = focusedPane === 'episodes' ? COLORS.borderFocus : COLORS.border;
    }
    if (streamsBox) {
      streamsBox.style.border.fg = focusedPane === 'streams' ? COLORS.borderFocus : COLORS.border;
    }
    if (!isModalBlocking()) {
      if (focusedPane === 'episodes' && episodeList && episodesBox && !episodesBox.hidden) {
        episodeList.focus();
      } else if (focusedPane === 'streams' && streamList && streamsBox && !streamsBox.hidden) {
        streamList.focus();
      }
    }
    if (termuxTabBar) {
      termuxTabBar.setContent(
        ` ${focusedPane === 'episodes' ? `{${COLORS.highlightBg}-bg}{${COLORS.accent}-fg}{bold}[Episodes (${episodes.length})]{/}` : `{${COLORS.textDim}-fg}Episodes (${episodes.length}){/}`}  ` +
        `${focusedPane === 'streams' ? `{${COLORS.highlightBg}-bg}{${COLORS.accent}-fg}{bold}[Streams (EP ${currentEpNum()})]{/}` : `{${COLORS.textDim}-fg}Streams (EP ${currentEpNum()}){/}`}  ` +
        `{${COLORS.textMuted}-fg}[${BOX.arrowL}${BOX.arrowR}] Switch{/}`
      );
    }
    updateFooterHints();
    screen.render();
  }

  async function fetchStreamsForEpisode(epNumStr, immediate = false) {
    clearTimeout(debounceTimer);
    const reqId = ++streamToken;
    const reqMode = currentMode;
    const reqDesidub = includeDesidub;
    streams = [];
    streamEpNum = epNumStr;
    streamMode = reqMode;
    isLoadingStreams = true;
    statusBannerText = `{${COLORS.info}-fg}${BOX.bullet} Fetching ${reqMode.toUpperCase()} streams for EP ${epNumStr}...{/}`;
    renderStreamsListItems();
    screen.render();

    const execute = async () => {
      if (!alive || reqId !== streamToken) return;
      try {
        const fetched = await getPlayableStreams(
          data.showId,
          epNumStr,
          reqMode,
          null,
          { malId: animeMeta?.malId || data.malId, includeDesidub: reqDesidub },
          data.animeName || animeMeta?.name
        );
        if (!alive || reqId !== streamToken) return;
        streams = fetched || [];
        isLoadingStreams = false;
        statusBannerText = streams.length > 0
          ? `{${COLORS.success}-fg}${BOX.check} ${streams.length} source(s) ready for EP ${epNumStr}{/}`
          : `{${COLORS.warning}-fg}${BOX.cross2} No streams for EP ${epNumStr} (${reqMode.toUpperCase()}){/}`;
        renderStreamsListItems();
        screen.render();
      } catch (err) {
        if (!alive || reqId !== streamToken) return;
        streams = [];
        isLoadingStreams = false;
        statusBannerText = `{${COLORS.error}-fg}${BOX.cross2} ${escapeBlessedTags(err.message)}{/}`;
        renderStreamsListItems();
        screen.render();
      }
    };

    if (immediate) execute();
    else debounceTimer = setTimeout(execute, 160);
  }

  function rebuildPaneGeometry() {
    if (!alive) return;
    painter.clearSlots();
    content.children.slice().forEach((c) => { try { c.destroy(); } catch {} });

    const termW = screen.width || 80;
    const termH = screen.height || 24;
    const isNarrow = termW < 76;
    const imgProto = getImageProtocol();
    const totalContentH = Math.max(8, content.height || termH - 2);
    const cardH = metaCollapsed
      ? Math.min(3, Math.max(2, totalContentH - 6))
      : isNarrow
      ? Math.min(10, Math.max(4, totalContentH - 7))
      : Math.min(14, Math.max(6, totalContentH - 7));
    const showPoster = !metaCollapsed && !isNarrow && imgProto === 'sixel' && cardH >= 14;

    infoBox = blessed.box({
      parent: content,
      top: 0,
      left: isNarrow ? 0 : 2,
      width: isNarrow ? '100%' : '100%-4',
      height: cardH,
      label: metaCollapsed ? undefined : ` {${COLORS.accent}-fg}details{/} `,
      border: 'line',
      tags: true,
      style: {
        fg: COLORS.text,
        bg: COLORS.surface,
        border: { fg: COLORS.border },
      },
    });

    posterBox = showPoster
      ? blessed.box({
          parent: infoBox,
          top: 0,
          left: 1,
          width: 16,
          height: 12,
          tags: false,
          style: { bg: COLORS.surface },
        })
      : null;

    const lowerTop = cardH;
    const availLowerH = Math.max(6, totalContentH - lowerTop);

    if (isNarrow) {
      termuxTabBar = blessed.box({
        parent: content,
        top: lowerTop,
        left: 0,
        width: '100%',
        height: 1,
        tags: true,
        style: { bg: COLORS.surfaceAlt },
      });

      const paneH = Math.max(6, availLowerH - 1);
      episodesBox = blessed.box({
        parent: content,
        top: lowerTop + 1,
        left: 0,
        width: '100%',
        height: paneH,
        border: 'line',
        tags: true,
        style: { bg: COLORS.surface, border: { fg: COLORS.borderFocus } },
      });
      streamsBox = blessed.box({
        parent: content,
        top: lowerTop + 1,
        left: 0,
        width: '100%',
        height: paneH,
        border: 'line',
        tags: true,
        style: { bg: COLORS.surface, border: { fg: COLORS.border } },
      });
      if (focusedPane === 'streams') episodesBox.hide();
      else streamsBox.hide();
    } else {
      termuxTabBar = null;
      const leftW = Math.max(28, Math.floor((termW - 5) * 0.45));
      const rightW = Math.max(32, termW - 5 - leftW);

      episodesBox = blessed.box({
        parent: content,
        top: lowerTop,
        left: 2,
        width: leftW,
        height: availLowerH,
        label: ` {${COLORS.accent}-fg}episodes (${episodes.length}){/} {${COLORS.textMuted}-fg}· f jump{/} `,
        border: 'line',
        tags: true,
        style: { bg: COLORS.surface, border: { fg: COLORS.borderFocus } },
      });

      streamsBox = blessed.box({
        parent: content,
        top: lowerTop,
        left: 3 + leftW,
        width: rightW,
        height: availLowerH,
        label: ` {${COLORS.accent}-fg}streams · ep ${currentEpNum()}{/} `,
        border: 'line',
        tags: true,
        style: { bg: COLORS.surface, border: { fg: COLORS.border } },
      });
    }

    episodeList = blessed.list({
      parent: episodesBox,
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

    streamList = blessed.list({
      parent: streamsBox,
      top: 0,
      left: 0,
      width: '100%-2',
      height: '100%-5',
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

    streamFooterBox = blessed.box({
      parent: streamsBox,
      bottom: 0,
      left: 0,
      width: '100%-2',
      height: 3,
      tags: true,
      style: { bg: COLORS.surface, fg: COLORS.textDim },
    });

    // Wire episode cursor tracking (syncs right-pane streams cleanly)
    episodeList.on('keypress', () => {
      process.nextTick(() => {
        if (!alive || !episodeList) return;
        const idx = episodeList.selected || 0;
        if (idx !== selectedEpIdx && episodes[idx]) {
          selectedEpIdx = idx;
          data.episodeNumber = currentEpNum();
          setTab('detail', `${trunc(data.animeName || 'Anime', 12)} EP ${currentEpNum()}`);
          fetchStreamsForEpisode(currentEpNum(), false);
        }
      });
    });

    episodeList.on('select', (_item, idx) => {
      if (isModalBlocking() || isLaunching || !episodes.length) return;
      selectedEpIdx = idx;
      data.episodeNumber = currentEpNum();
      playEpisodeOrMirror(null);
    });

    streamList.on('select', (_item, idx) => {
      if (isModalBlocking() || isLaunching) return;
      playEpisodeOrMirror(idx);
    });

    renderInfoContent();
    refreshEpisodeListItems();
    renderStreamsListItems();
    updatePaneFocusStyles();
  }

  async function resolveStreamCandidate(preferredIdx = null) {
    const epNum = currentEpNum();
    const targetMode = currentMode;
    const useCached = streamEpNum === epNum && streamMode === targetMode && !isLoadingStreams && streams.length > 0;
    const pool = useCached
      ? streams
      : await getPlayableStreams(
          data.showId,
          epNum,
          targetMode,
          null,
          { malId: animeMeta?.malId || data.malId, includeDesidub },
          data.animeName || animeMeta?.name
        );
    streams = pool || [];
    streamEpNum = epNum;
    streamMode = targetMode;
    isLoadingStreams = false;
    if (streams.length === 0) throw new Error(`No ${targetMode.toUpperCase()} streams found for EP ${epNum}`);

    if (preferredIdx !== null && streams[preferredIdx]) {
      try {
        return await resolveStreamSource(streams[preferredIdx]);
      } catch {
        const rest = streams.filter((_, i) => i !== preferredIdx);
        return await resolveFirstPlayableStream(rest);
      }
    }
    return await resolveFirstPlayableStream(streams);
  }

  async function playEpisodeOrMirror(preferredIdx = null) {
    if (isLaunching || !alive) return;
    isLaunching = true;
    const epNum = currentEpNum();
    const spin = createLoadingSpinner(content, `Resolving EP ${epNum}...`);
    screen.render();

    try {
      const resolved = await resolveStreamCandidate(preferredIdx);
      if (!alive) return;
      spin.setContent(`  {${COLORS.accent}-fg}${BOX.play}{/} Launching ${currentPlayer.toUpperCase()}...`);
      screen.render();

      const showTitle = data.animeName || animeMeta?.name || 'Anime';
      await launchPlayer(resolved.url, `${showTitle} - EP ${epNum}`, {
        referer: resolved.referer || null,
        subtitles: resolved.subtitles || [],
        hlsProxyUrl: resolved.hlsProxyUrl || null,
        mp4ProxyUrl: resolved.mp4ProxyUrl || null,
        type: resolved.type,
        preferredPlayer: currentPlayer,
      });

      recordWatchProgress({
        showId: data.showId,
        malId: animeMeta?.malId || data.malId || null,
        animeName: showTitle,
        imageUrl: animeMeta?.thumbnail || data.imageUrl || null,
        episodeNumber: epNum,
        totalEpisodes: episodes.length || animeMeta?.totalEpisodes || null,
        mode: currentMode,
        providerName: resolved.providerName,
      });

      statusBannerText = `{${COLORS.success}-fg}${BOX.check} Playing EP ${epNum} via ${currentPlayer.toUpperCase()} (${resolved.providerName}){/}`;
      if (alive) {
        try { spin.destroy(); } catch {}
        renderInfoContent();
        refreshEpisodeListItems();
        renderStreamsListItems();
        screen.render();
      }
    } catch (err) {
      if (alive) {
        try { spin.destroy(); } catch {}
        statusBannerText = `{${COLORS.error}-fg}${BOX.cross2} Play failed: ${escapeBlessedTags(err.message)}{/}`;
        renderStreamsListItems();
        screen.render();
      }
    } finally {
      isLaunching = false;
    }
  }

  async function queueCurrentEpisodeDownload() {
    if (isLaunching || !alive || episodes.length === 0) return;
    const epNum = currentEpNum();
    const prefIdx = focusedPane === 'streams' ? (streamList?.selected || 0) : null;
    statusBannerText = `{${COLORS.info}-fg}${BOX.download} Resolving EP ${epNum} for download...{/}`;
    renderStreamsListItems();
    screen.render();

    try {
      const resolved = await resolveStreamCandidate(prefIdx);
      if (!alive) return;
      const showTitle = data.animeName || animeMeta?.name || 'Anime';
      statusBannerText = `{${COLORS.info}-fg}${BOX.download} Queued EP ${epNum} (${resolved.providerName}) — see [4 Queue]{/}`;
      renderStreamsListItems();
      screen.render();

      startDownloadJob(
        {
          showId: data.showId,
          malId: animeMeta?.malId || data.malId || null,
          animeName: showTitle,
          episodeNumber: epNum,
          mode: currentMode,
          providerName: resolved.providerName,
        },
        resolved
      ).then((job) => {
        if (!alive || currentEpNum() !== epNum) return;
        const cleanErr = String(job.error || 'Download failed').replace(/[\r\n]+/g, ' ').trim() || 'Download failed';
        statusBannerText = job.status === 'done'
          ? `{${COLORS.success}-fg}${BOX.check} Saved EP ${epNum}: ${escapeBlessedTags(trunc(job.filePath || '', 30))}{/}`
          : `{${COLORS.error}-fg}${BOX.cross2} ${escapeBlessedTags(trunc(`Download failed: ${cleanErr}`, 48))}{/}`;
        renderStreamsListItems();
        screen.render();
      });
    } catch (err) {
      if (!alive) return;
      const errMsg = String(err?.message?.trim() || err?.errors?.[0]?.message?.trim() || err?.code || 'Download failed').replace(/[\r\n]+/g, ' ').trim();
      statusBannerText = `{${COLORS.error}-fg}${BOX.cross2} ${escapeBlessedTags(trunc(errMsg, 48))}{/}`;
      renderStreamsListItems();
      screen.render();
    }
  }

  function showEpisodeJumpPrompt() {
    if (isModalBlocking() || episodes.length === 0) return;
    screen._prevFocusBeforeModal = screen.focused || null;
    const modal = blessed.box({
      parent: screen,
      top: 'center',
      left: 'center',
      width: 36,
      height: 5,
      label: ` {bold}{${COLORS.accent}-fg}[ Jump Episode (1..${episodes.length}) ]{/} `,
      border: 'line',
      tags: true,
      style: { bg: COLORS.surface, fg: COLORS.text, border: { fg: COLORS.borderFocus } },
      shadow: true,
    });
    screen._activeModal = modal;

    const inp = blessed.textbox({
      parent: modal,
      top: 1,
      left: 2,
      width: 30,
      height: 1,
      inputOnFocus: true,
      style: { fg: COLORS.textBright, bg: COLORS.highlightBg },
    });
    inp._isInput = true;

    inp.on('submit', (val) => {
      const target = parseFloat(String(val || '').trim());
      dismissActiveModal(screen);
      if (Number.isFinite(target)) {
        const idx = episodes.findIndex((e) => Number(e.number || e.episodeString) === target);
        if (idx >= 0) {
          selectedEpIdx = idx;
          data.episodeNumber = currentEpNum();
          episodeList?.select(idx);
          fetchStreamsForEpisode(currentEpNum(), true);
          screen.render();
        }
      }
    });
    inp.on('cancel', () => dismissActiveModal(screen));
    inp.focus();
    screen.render();
  }

  async function loadSeriesData() {
    rebuildPaneGeometry();
    const spin = createLoadingSpinner(content, `Loading ${currentMode.toUpperCase()} details...`);
    screen.render();

    try {
      const res = data._prefetched || await getEpisodeList(data.showId, currentMode);
      if (!alive) return;
      try { spin.destroy(); } catch {}

      episodes = res.episodes || res || [];
      animeMeta = res.meta || data;
      prewarmAnimeSources(data.showId, animeMeta);

      // Position cursor on passed episodeNumber or Continue Watching nextEpisode
      historyEntry = getAnimeHistory(data.showId);
      const targetEp = data.episodeNumber || historyEntry?.nextEpisode || historyEntry?.lastEpisode;
      if (targetEp && episodes.length > 0) {
        const idx = episodes.findIndex((e) => Number(e.number || e.episodeString) === Number(targetEp));
        selectedEpIdx = idx >= 0 ? idx : 0;
      }

      if (episodesBox && !((screen.width || 80) < 76)) {
        episodesBox.setLabel(` {${COLORS.accent}-fg}episodes (${episodes.length}){/} {${COLORS.textMuted}-fg}· f jump{/} `);
      }
      renderInfoContent();
      refreshEpisodeListItems();
      updatePaneFocusStyles();

      if (episodes.length > 0) {
        fetchStreamsForEpisode(currentEpNum(), true);
      }
      screen.render();
    } catch (err) {
      if (!alive) return;
      try { spin.destroy(); } catch {}
      createErrorBox(content, `Failed to load details: ${err.message}`);
      screen.render();
    }
  }

  // ── View Keybindings ───────────────────────────────────────────
  bindKey(['left'], () => {
    if (isModalBlocking()) return;
    focusedPane = 'episodes';
    updatePaneFocusStyles();
  });

  bindKey(['right'], () => {
    if (isModalBlocking()) return;
    focusedPane = 'streams';
    updatePaneFocusStyles();
  });

  bindKey(['n', ']'], () => {
    if (isModalBlocking() || episodes.length === 0) return;
    if (selectedEpIdx + 1 < episodes.length) {
      selectedEpIdx += 1;
      data.episodeNumber = currentEpNum();
      episodeList?.select(selectedEpIdx);
      setTab('detail', `${trunc(data.animeName || 'Anime', 12)} EP ${currentEpNum()}`);
      fetchStreamsForEpisode(currentEpNum(), true);
      screen.render();
    }
  });

  bindKey(['[', 'S-p', 'P'], () => {
    if (isModalBlocking() || episodes.length === 0) return;
    if (selectedEpIdx > 0) {
      selectedEpIdx -= 1;
      data.episodeNumber = currentEpNum();
      episodeList?.select(selectedEpIdx);
      setTab('detail', `${trunc(data.animeName || 'Anime', 12)} EP ${currentEpNum()}`);
      fetchStreamsForEpisode(currentEpNum(), true);
      screen.render();
    }
  });

  bindKey(['tab'], () => {
    if (isModalBlocking()) return;
    currentMode = currentMode === 'sub' ? 'dub' : 'sub';
    data.mode = currentMode;
    includeDesidub = false;
    renderInfoContent();
    if (episodes.length > 0) fetchStreamsForEpisode(currentEpNum(), true);
    screen.render();
  });

  bindKey(['S-d', 'D'], () => {
    if (isModalBlocking()) return;
    currentMode = 'hindi';
    data.mode = currentMode;
    includeDesidub = true;
    renderInfoContent();
    if (episodes.length > 0) fetchStreamsForEpisode(currentEpNum(), true);
    screen.render();
  });

  bindKey(['p'], () => {
    if (isModalBlocking()) return;
    const idx = availablePlayers.indexOf(currentPlayer);
    currentPlayer = availablePlayers[(idx + 1) % availablePlayers.length] || 'mpv';
    saveConfig('player', currentPlayer);
    layout.renderHeader();
    renderStreamsListItems();
    updateFooterHints();
    screen.render();
  });

  bindKey(['d'], () => {
    if (isModalBlocking()) return;
    queueCurrentEpisodeDownload();
  });

  bindKey(['i'], () => {
    if (isModalBlocking()) return;
    metaCollapsed = !metaCollapsed;
    rebuildPaneGeometry();
  });

  bindKey(['f'], () => {
    showEpisodeJumpPrompt();
  });

  bindKey(['b', 'escape', 'backspace'], () => {
    if (isModalBlocking()) return;
    layout.goBack();
  });

  bindKey(['h'], () => {
    if (isModalBlocking()) return;
    navigate('home', { fromBack: true });
  });

  bindKey(['/'], () => {
    if (isModalBlocking()) return;
    navigate('search', {});
  });

  await loadSeriesData();
}

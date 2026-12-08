// ─── Clean UI Components, Portrait Grid Metrics & Modals ──────────
// Quiet typographic hierarchy modeled after OpenCode, Gemini CLI, Hermes, and Superfile.

import blessed from 'neo-blessed';
import {
  THEMES,
  COLORS,
  BOX,
  getTheme,
  setTheme,
  escapeBlessedTags,
  trunc,
  wrapText,
  renderProgressBar,
} from './theme.js';
import { getConfig, saveConfig } from '../utils/config.js';
import { getConfiguredImageMode, hasChafa } from '../utils/image.js';
import { getAvailablePlayers, detectPlayer } from '../utils/player.js';

export {
  THEMES,
  COLORS,
  BOX,
  getTheme,
  setTheme,
  escapeBlessedTags,
  trunc,
  wrapText,
  renderProgressBar,
};

// ─── Quiet OpenCode/Gemini Key Hint Formatters ───────────────────
export function formatKeyHint(key, label) {
  return `{${COLORS.textBright}-fg}{bold}${key}{/bold}{/} {${COLORS.textDim}-fg}${label}{/}`;
}

export function formatStatusHints(hints) {
  return '  ' + hints
    .map(([key, label]) => formatKeyHint(key, label))
    .join(`   {${COLORS.textMuted}-fg}${BOX.middleDot}{/}   `);
}

export function renderStarRating(score, maxStars = 5) {
  if (!score && score !== 0) return '';
  const normalized = Math.max(0, Math.min(maxStars, Math.round((Number(score) / 100) * maxStars)));
  const filled = BOX.star.repeat(normalized);
  const empty = BOX.starEmpty.repeat(maxStars - normalized);
  return `{${COLORS.rating}-fg}${filled}{/}{${COLORS.textMuted}-fg}${empty}{/}`;
}

export function formatGenrePills(genres, maxShow = 4) {
  if (!genres || genres.length === 0) return '';
  const pills = genres.slice(0, maxShow).map((g) => `{${COLORS.accent}-fg}${escapeBlessedTags(g)}{/}`);
  const extra = genres.length > maxShow ? ` {${COLORS.textMuted}-fg}+${genres.length - maxShow}{/}` : '';
  return pills.join(` {${COLORS.textMuted}-fg}${BOX.middleDot}{/} `) + extra;
}

export function invalidateScreenRegion(screen, yStart = 1, yEnd = null) {
  if (!screen) return;
  const w = screen.width || 80;
  const h = screen.height || 24;
  const minY = Math.max(0, yStart);
  const maxY = Math.min(h, yEnd === null ? h : yEnd);
  if (screen.clearRegion) screen.clearRegion(0, w, minY, maxY);
  for (let y = minY; y < maxY; y++) {
    if (screen.lines?.[y]) screen.lines[y].dirty = true;
    const row = screen.olines?.[y];
    if (row) {
      for (let x = 0; x < row.length; x++) row[x] = [-1, '\0'];
    }
  }
}

// ─── Responsive Portrait Grid Breakpoints ────────────────────────
/**
 * Computes responsive grid dimensions enforcing true 2:3 portrait poster ratios
 * (terminal cells are ~1:2 wide:tall, so portrait requires posterH >= 0.65 * posterW).
 */
export function computeGridMetrics(termW = 80, termH = 24, imageProto = 'sixel') {
  const w = Math.max(30, termW || 80);
  const h = Math.max(8, termH || 24);
  const isTextMode = imageProto === 'off';

  const sideMargin = w >= 76 ? 4 : 2;
  const availW = Math.max(24, w - sideMargin);

  // Dynamically fit as many portrait card columns as horizontal space allows
  let cols = 1;
  if (w >= 76) {
    cols = Math.max(3, Math.floor((availW + 1) / 23));
  } else if (w >= 54) {
    cols = 2;
  }

  const gap = cols >= 4 ? 1 : cols >= 2 ? 2 : 0;
  const rawCardW = Math.floor((availW - (cols - 1) * gap) / cols);
  const cardW = cols === 1 ? availW : Math.max(16, Math.min(28, rawCardW));

  // Reserved rows: Header(1) + Filter(1) + FilterSpacer(0|1) + Keybar(1)
  const filterGap = h >= 22 ? 1 : 0;
  const availH = Math.max(4, h - (4 + filterGap));
  const metaH = 3; // Badges(1) + Title(2)
  const borderH = 2; // Card top + bottom hairline border

  if (cols === 1 || (w < 68 && isTextMode)) {
    if (isTextMode) {
      const targetH = cols === 1 ? 3 : 6;
      const cardH = Math.min(targetH, availH);
      const rowGap = cols > 1 && availH >= cardH * 2 + 1 ? 1 : 0;
      const rows = Math.max(1, Math.floor((availH + rowGap) / (cardH + rowGap)));
      return {
        cols,
        rows,
        perPage: cols * rows,
        cardW,
        cardH,
        posterW: 0,
        posterH: 0,
        gap,
        rowGap,
        filterGap,
        hasBorder: cols > 1,
        isTextList: cols === 1,
      };
    }

    // Narrow Sixel card: side-by-side miniature Details card (poster left, info right inside border)
    const targetH = availH >= 18 ? 9 : Math.min(8, availH);
    const cardH = Math.min(targetH, availH);
    const rowGap = availH >= cardH * 2 + 1 ? 1 : 0;
    const rows = Math.max(1, Math.floor((availH + rowGap) / (cardH + rowGap)));
    const posterH = Math.max(2, cardH - 3);
    const posterW = Math.min(12, Math.max(8, Math.floor((posterH + 1) / 0.68)), Math.floor(cardW * 0.38));
    return {
      cols,
      rows,
      perPage: cols * rows,
      cardW,
      cardH,
      posterW,
      posterH,
      gap,
      rowGap,
      filterGap,
      hasBorder: cardH >= 6,
      isTextList: true,
    };
  }

  if (isTextMode) {
    const cardH = Math.min(7, availH);
    const rowGap = availH >= cardH * 2 + 1 ? 1 : 0;
    const rows = Math.max(1, Math.floor((availH + rowGap) / (cardH + rowGap)));
    return {
      cols,
      rows,
      perPage: cols * rows,
      cardW,
      cardH,
      posterW: 0,
      posterH: 0,
      gap,
      rowGap,
      filterGap,
      hasBorder: true,
      isTextList: false,
    };
  }

  // Bordered Portrait Sixel Card Grid: dynamically add rows whenever availH can fit another >=14-row card
  const minMultiRowCardH = 14; // border(2) + min portrait poster(9) + meta(3)
  const rowGapCandidate = availH >= minMultiRowCardH * 2 + 1 ? 1 : 0;
  const rows = rowGapCandidate
    ? Math.max(2, Math.floor((availH + 1) / (minMultiRowCardH + 1)))
    : 1;
  const rowGap = rows >= 2 ? 1 : 0;
  const availCardH = Math.floor((availH - rowGap * (rows - 1)) / rows);

  let posterH = Math.max(5, Math.min(13, availCardH - borderH - metaH));
  const maxPortraitW = Math.max(8, Math.floor(posterH / 0.68));
  const innerCardW = Math.max(10, cardW - 4);
  const posterW = Math.min(18, innerCardW, maxPortraitW);
  posterH = Math.min(posterH, Math.max(5, Math.round(posterW * 0.72)));

  const cardH = posterH + metaH + borderH;

  return {
    cols,
    rows,
    perPage: cols * rows,
    cardW,
    cardH,
    posterW,
    posterH,
    gap,
    rowGap,
    filterGap,
    hasBorder: true,
    isTextList: false,
  };
}

// ─── Home Feed Filter Helper ─────────────────────────────────────
export function filterCatalogItems(homeData = {}, filter = 'All') {
  const latest = Array.isArray(homeData.latest) ? homeData.latest : [];
  const trending = Array.isArray(homeData.trending) ? homeData.trending : [];
  const spotlights = Array.isArray(homeData.spotlights) ? homeData.spotlights : [];

  const dedupe = (list) => {
    const seen = new Set();
    const out = [];
    for (const item of list) {
      if (!item || !item.id || seen.has(item.id)) continue;
      seen.add(item.id);
      out.push(item);
    }
    return out;
  };

  if (filter === 'Trending') {
    return trending.length > 0 ? trending : latest;
  }
  if (filter === 'Sub') {
    const subOnly = latest.filter((a) => (a.subEpisodes || a.episode || 0) > 0 || !a.dubEpisodes);
    return subOnly.length > 0 ? subOnly : latest;
  }
  if (filter === 'Dub') {
    const combined = dedupe([...latest, ...trending, ...spotlights]);
    const dubbed = combined.filter((a) => Number(a.dubEpisodes || 0) > 0);
    return dubbed.length > 0 ? dubbed : (trending.length > 0 ? trending : latest);
  }
  if (filter === 'Random') {
    const combined = dedupe([...spotlights, ...trending, ...latest]);
    const shift = combined.length > 1 ? (new Date().getMinutes() % combined.length) : 0;
    return [...combined.slice(shift), ...combined.slice(0, shift)];
  }
  return latest.length > 0 ? latest : (trending.length > 0 ? trending : spotlights);
}

// ─── Calm Typographic Card Badges (OpenCode / Hermes style) ──────
export function formatCardBadges(anime, innerW = 18) {
  const subCount = anime.subEpisodes || anime.episode;
  const dubCount = anime.dubEpisodes;
  const totalCount = anime.totalEpisodes;
  const format = escapeBlessedTags(anime.type || 'TV');

  const parts = [];
  let partsLen = 0;

  if (subCount) {
    const s = `${BOX.cc} ${subCount}`;
    const tot = totalCount && totalCount !== subCount ? `{${COLORS.textMuted}-fg}/${totalCount}{/}` : '';
    const totPlain = totalCount && totalCount !== subCount ? `/${totalCount}` : '';
    parts.push(`{${COLORS.subColor}-fg}${s}{/}${tot}`);
    partsLen += s.length + totPlain.length;
  }
  if (dubCount) {
    const d = `${BOX.musicNote} ${dubCount}`;
    parts.push(`{${COLORS.dubColor}-fg}${d}{/}`);
    partsLen += d.length;
  }
  if (!subCount && totalCount) {
    const tot = `${totalCount} ep`;
    parts.push(`{${COLORS.textMuted}-fg}${tot}{/}`);
    partsLen += tot.length;
  }
  if (parts.length === 0 && anime.score) {
    const sc = `${BOX.star} ${anime.score}%`;
    parts.push(`{${COLORS.rating}-fg}${sc}{/}`);
    partsLen += sc.length;
  }

  const sep = ` {${COLORS.textMuted}-fg}${BOX.middleDot}{/} `;
  const leftStr = parts.join(sep);
  const sepChars = Math.max(0, parts.length - 1) * 3;
  const pad = Math.max(1, innerW - (partsLen + sepChars + format.length));

  return `${leftStr}${' '.repeat(pad)}{${COLORS.textMuted}-fg}${format}{/}`;
}

// ─── Search Row & Detail Formatters ──────────────────────────────
export function formatSearchRow(anime, index, maxNameW = 42) {
  const num = String(index + 1).padStart(2, '0');
  const safeName = escapeBlessedTags(trunc(anime.name || anime.title || 'Unknown', maxNameW));
  const meta = [];
  if (anime.subEpisodes) meta.push(`{${COLORS.subColor}-fg}CC ${anime.subEpisodes}{/}`);
  if (anime.dubEpisodes) meta.push(`{${COLORS.dubColor}-fg}${BOX.musicNote} ${anime.dubEpisodes}{/}`);
  if (anime.score || anime.rating) meta.push(`{${COLORS.rating}-fg}${BOX.star}${anime.score || anime.rating}%{/}`);
  if (anime.type) meta.push(`{${COLORS.textMuted}-fg}${escapeBlessedTags(anime.type)}{/}`);

  const right = meta.length > 0 ? `   ${meta.join(` {${COLORS.textMuted}-fg}${BOX.middleDot}{/} `)}` : '';
  return `  {${COLORS.textMuted}-fg}${num}{/}  {${COLORS.textBright}-fg}${safeName}{/}${right}`;
}

export function formatEpisodeItem(epNum, index, historyEntry = null, maxTitleW = 28) {
  let num, title;
  if (typeof epNum === 'object' && epNum !== null) {
    num = epNum.episodeString || epNum.number || String(index + 1);
    title = epNum.title || '';
  } else {
    num = epNum;
    title = '';
  }

  const numericEp = parseFloat(num);
  const isLastWatched = historyEntry && Number(historyEntry.lastEpisode) === numericEp;
  const isWatched = historyEntry && Array.isArray(historyEntry.watchedEpisodes) && historyEntry.watchedEpisodes.includes(numericEp);

  const padded = String(num).padStart(3, ' ');
  const icon = isLastWatched
    ? `{${COLORS.warmAccent}-fg}${BOX.play}{/}`
    : isWatched
    ? `{${COLORS.success}-fg}${BOX.check}{/}`
    : `{${COLORS.textMuted}-fg}${BOX.middleDot}{/}`;

  const numColor = isLastWatched ? COLORS.warmAccent : isWatched ? COLORS.textDim : COLORS.textBright;
  const statusTag = isLastWatched
    ? `  {${COLORS.warmAccent}-fg}last{/}`
    : isWatched
    ? `  {${COLORS.success}-fg}watched{/}`
    : '';
  const cleanTitle = title && title !== `Episode ${num}`
    ? `  {${COLORS.textDim}-fg}${escapeBlessedTags(trunc(title, maxTitleW))}{/}`
    : '';

  return `  ${icon}  {${numColor}-fg}ep ${padded}{/}${cleanTitle}${statusTag}`;
}

export function formatStreamItem(stream, index) {
  const num = String(index + 1).padStart(2, '0');
  const quality = trunc(stream.quality || 'Auto HLS', 12).padEnd(12);
  const provider = escapeBlessedTags(trunc(stream.providerName || stream.provider || 'unknown', 22)).padEnd(22);

  let qColor = COLORS.info;
  if (stream.type === 'mp4') qColor = COLORS.success;
  else if (quality.includes('Hindi')) qColor = COLORS.hindi;

  const badge = stream.resolved
    ? `{${COLORS.success}-fg}ready{/}`
    : `{${COLORS.textMuted}-fg}live {/}`;

  const typeLabel = (stream.type || 'hls').toLowerCase();
  return `  {${COLORS.textMuted}-fg}${num}{/}  ${badge}  {${qColor}-fg}${quality}{/}  {${COLORS.accent}-fg}${provider}{/}  {${COLORS.textMuted}-fg}${typeLabel}{/}`;
}

export function renderModeToggle(mode, subCount = null, dubCount = null) {
  const subText = subCount ? `sub:${subCount}` : 'sub';
  const dubText = dubCount ? `dub:${dubCount}` : 'dub';
  const subLabel = mode === 'sub'
    ? `{${COLORS.highlightBg}-bg}{${COLORS.subColor}-fg}{bold} ${BOX.check} ${subText} {/}`
    : `{${COLORS.textMuted}-fg}  ${subText} {/}`;
  const dubLabel = mode === 'dub'
    ? `{${COLORS.highlightBg}-bg}{${COLORS.dubColor}-fg}{bold} ${BOX.check} ${dubText} {/}`
    : `{${COLORS.textMuted}-fg}  ${dubText} {/}`;
  const hindiLabel = mode === 'hindi'
    ? `  {${COLORS.highlightBg}-bg}{${COLORS.hindi}-fg}{bold} ${BOX.check} hindi {/}`
    : '';
  return `${subLabel}  ${dubLabel}${hindiLabel}`;
}

// ─── Spinner & Error Card ────────────────────────────────────────
export function createLoadingSpinner(parent, message = 'Loading...') {
  const frames = ['⣾', '⣽', '⣻', '⢿', '⡿', '⣟', '⣯', '⣷'];
  let frameIdx = 0;

  const box = blessed.box({
    parent,
    top: 'center',
    left: 'center',
    width: Math.min(60, Math.max(message.length + 12, 32)),
    height: 3,
    tags: true,
    style: {
      fg: COLORS.textBright,
      bg: COLORS.surface,
      border: { fg: COLORS.borderFocus },
    },
    border: 'line',
  });

  const render = () => {
    box.setContent(`  {${COLORS.accent}-fg}${frames[frameIdx]}{/}  {${COLORS.text}-fg}${escapeBlessedTags(message)}{/}`);
  };
  render();

  const interval = setInterval(() => {
    frameIdx = (frameIdx + 1) % frames.length;
    render();
    if (box.screen) box.screen.render();
  }, 100);

  box.on('destroy', () => clearInterval(interval));
  box._spinnerInterval = interval;
  return box;
}

export function createErrorBox(parent, message) {
  const pw = typeof parent?.width === 'number' && parent.width > 0 ? parent.width : 80;
  return blessed.box({
    parent,
    top: 'center',
    left: 'center',
    width: Math.min(68, Math.max(32, pw - 6)),
    height: 7,
    tags: true,
    style: {
      fg: COLORS.text,
      bg: COLORS.surface,
      border: { fg: COLORS.error },
    },
    border: 'line',
    content: [
      '',
      `  {${COLORS.error}-fg}{bold}${BOX.cross2} Error{/}`,
      `  {${COLORS.text}-fg}${escapeBlessedTags(message)}{/}`,
      '',
      `  {${COLORS.textDim}-fg}press {bold}b{/bold} or {bold}esc{/bold} to go back, or {bold}r{/bold} to retry{/}`,
    ].join('\n'),
  });
}

// ─── Modal Guard & Help / Settings Modals ────────────────────────
export function isModalBlocking(screen) {
  if (!screen) return false;
  if (screen._activeModal || screen._helpModal) return true;
  return Boolean(screen._modalClosedAt && Date.now() - screen._modalClosedAt < 150);
}

function wipeForModal(screen) {
  invalidateScreenRegion(screen, 1, Math.max(2, (screen.height || 24) - 1));
}

export function dismissActiveModal(screen) {
  const modal = screen?._activeModal || screen?._helpModal;
  if (!modal) return false;
  const prevFocus = screen._prevFocusBeforeModal;
  screen._activeModal = null;
  screen._helpModal = null;
  screen._prevFocusBeforeModal = null;
  screen._modalClosedAt = Date.now();
  try { modal.destroy(); } catch {}
  invalidateScreenRegion(screen, 1, Math.max(2, (screen.height || 24) - 1));
  if (screen._modalClosedHooks) {
    for (const fn of screen._modalClosedHooks) {
      try { fn(); } catch {}
    }
  }
  if (typeof screen._onModalClosed === 'function') {
    try { screen._onModalClosed(); } catch {}
  }
  if (prevFocus && prevFocus.parent && typeof prevFocus.focus === 'function') {
    try { prevFocus.focus(); } catch {}
  }
  screen.render();
  return true;
}

export function showHelpModal(screen) {
  if (screen._activeModal || screen._helpModal) {
    dismissActiveModal(screen);
    return;
  }

  screen._prevFocusBeforeModal = screen.focused || null;
  wipeForModal(screen);

  const termW = screen.width || 80;
  const termH = screen.height || 24;
  const modalW = Math.min(70, Math.max(36, termW - 4));
  const modalH = Math.min(21, Math.max(14, termH - 2));

  const modal = blessed.box({
    parent: screen,
    top: 'center',
    left: 'center',
    width: modalW,
    height: modalH,
    scrollable: true,
    alwaysScroll: true,
    keys: true,
    vi: true,
    tags: true,
    label: ` {${COLORS.accent}-fg}keybindings{/} `,
    style: {
      fg: COLORS.text,
      bg: COLORS.surface,
      border: { fg: COLORS.borderFocus },
    },
    border: 'line',
    shadow: true,
  });

  screen._activeModal = modal;
  screen._helpModal = modal;

  const lines = [
    '',
    `  {bold}{${COLORS.warmAccent}-fg}Browse & Grid{/}`,
    `  {${COLORS.accent}-fg}${BOX.arrowU}${BOX.arrowD}${BOX.arrowL}${BOX.arrowR}{/}       move selection (vim hjkl supported)`,
    `  {${COLORS.accent}-fg}enter{/}      open series details (or continue strip)`,
    `  {${COLORS.accent}-fg}tab{/}        cycle filter (all / sub / dub / trending / random)`,
    `  {${COLORS.accent}-fg}, / .{/}      previous / next page (auto-loads more at end)`,
    `  {${COLORS.accent}-fg}1..4{/}       switch home / search / details / queue`,
    '',
    `  {bold}{${COLORS.warmAccent}-fg}Details, Playback & Queue{/}`,
    `  {${COLORS.accent}-fg}n / [{/}      next / previous episode`,
    `  {${COLORS.accent}-fg}${BOX.arrowL} / ${BOX.arrowR}{/}      focus episodes vs streams`,
    `  {${COLORS.accent}-fg}d{/}          queue background episode download`,
    `  {${COLORS.accent}-fg}D{/}          load DesiDub Hindi streams`,
    `  {${COLORS.accent}-fg}p / :{/}      cycle video player  /  runtime settings`,
    '',
    `{center}{${COLORS.textMuted}-fg}esc / ? / enter to close{/}{/center}`,
  ];

  modal.setContent(lines.join('\n'));
  modal.focus();
  modal.key(['escape', '?', 'enter', 'space', 'q'], () => dismissActiveModal(screen));
  screen.render();
}

export function showSettingsModal(screen, opts = {}) {
  if (screen._activeModal || screen._helpModal) {
    dismissActiveModal(screen);
    return;
  }

  screen._prevFocusBeforeModal = screen.focused || null;
  wipeForModal(screen);

  const termW = screen.width || 80;
  const termH = screen.height || 24;
  const modalW = Math.min(62, Math.max(38, termW - 4));
  const modalH = Math.min(11, Math.max(10, termH - 2));

  const modal = blessed.box({
    parent: screen,
    top: 'center',
    left: 'center',
    width: modalW,
    height: modalH,
    keys: true,
    tags: true,
    label: ` {${COLORS.accent}-fg}settings{/} `,
    style: {
      fg: COLORS.text,
      bg: COLORS.surface,
      border: { fg: COLORS.borderFocus },
    },
    border: 'line',
    shadow: true,
  });

  screen._activeModal = modal;
  const themeIds = Object.keys(THEMES);
  const players = getAvailablePlayers();
  const audioModes = ['sub', 'dub', 'hindi'];
  const imageModes = ['sixel', 'off'];
  let cursor = 0;

  function renderOptions() {
    const curTheme = getTheme().id;
    const curImg = getConfiguredImageMode();
    const curPlayer = getConfig('player', '') || detectPlayer() || players[0] || 'mpv';
    const curAudio = getConfig('defaultAudio', 'sub') || 'sub';
    const chafaNote = hasChafa() ? '' : ` {${COLORS.warning}-fg}(chafa missing){/}`;

    const rows = [
      { label: 'theme palette', value: THEMES[curTheme]?.name || curTheme },
      { label: 'poster art', value: `${curImg === 'sixel' ? 'sixel hd (default)' : 'text only (off)'}${chafaNote}` },
      { label: 'video player', value: String(curPlayer).toLowerCase() },
      { label: 'default audio', value: String(curAudio).toLowerCase() },
    ];

    const body = [
      '',
      ...rows.map((r, i) => {
        const active = i === cursor;
        const bg = active ? `{${COLORS.highlightBg}-bg}` : '';
        const prefix = active ? `{${COLORS.accent}-fg}${BOX.bullet}{/}` : ' ';
        const lbl = r.label.padEnd(16);
        return `  ${bg} ${prefix} {${active ? COLORS.textBright : COLORS.text}-fg}${lbl}{/}  {${COLORS.warmAccent}-fg}${BOX.prev} ${r.value} ${BOX.next}{/} {/}`;
      }),
      '',
      `  {${COLORS.border}-fg}${BOX.h.repeat(Math.max(12, modalW - 6))}{/}`,
      `  {${COLORS.textDim}-fg}${BOX.arrowU}${BOX.arrowD} move   ${BOX.arrowL}${BOX.arrowR}/enter change   esc close{/}`,
    ];
    modal.setContent(body.join('\n'));
    screen.render();
  }

  function stepSetting(delta) {
    if (cursor === 0) {
      const idx = themeIds.indexOf(getTheme().id);
      const next = themeIds[(idx + delta + themeIds.length) % themeIds.length];
      setTheme(next);
    } else if (cursor === 1) {
      const idx = imageModes.indexOf(getConfiguredImageMode());
      const next = imageModes[(idx + delta + imageModes.length) % imageModes.length];
      saveConfig('imageProtocol', next);
    } else if (cursor === 2) {
      const curPlayer = getConfig('player', '') || detectPlayer() || players[0] || 'mpv';
      const idx = Math.max(0, players.indexOf(curPlayer));
      const next = players[(idx + delta + players.length) % players.length] || 'mpv';
      saveConfig('player', next);
    } else if (cursor === 3) {
      const curAudio = getConfig('defaultAudio', 'sub') || 'sub';
      const idx = Math.max(0, audioModes.indexOf(curAudio));
      const next = audioModes[(idx + delta + audioModes.length) % audioModes.length];
      saveConfig('defaultAudio', next);
    }
    if (typeof opts.onChange === 'function') opts.onChange();
    renderOptions();
  }

  modal.key(['up', 'k'], () => { cursor = (cursor + 3) % 4; renderOptions(); });
  modal.key(['down', 'j'], () => { cursor = (cursor + 1) % 4; renderOptions(); });
  modal.key(['right', 'l', 'enter', 'space'], () => stepSetting(1));
  modal.key(['left', 'h'], () => stepSetting(-1));
  modal.key(['escape', 'q', ':'], () => {
    dismissActiveModal(screen);
    if (typeof opts.onClose === 'function') opts.onClose();
  });

  modal.focus();
  renderOptions();
}

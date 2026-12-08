// ─── Calm OpenCode/Hermes-Style Layout Shell ─────────────────────
// Uses dedicated left/right header boxes (zero fragile {|} alignment tags),
// responsive resize handling, and modal-safe keybind lifecycle.

import blessed from 'neo-blessed';
import {
  COLORS,
  BOX,
  escapeBlessedTags,
  trunc,
  formatStatusHints,
  showHelpModal,
  showSettingsModal,
  dismissActiveModal,
  invalidateScreenRegion,
  isModalBlocking,
} from './components.js';
import { getConfiguredImageMode, getImageProtocol } from '../utils/image.js';
import { getConfig } from '../utils/config.js';
import { detectPlayer } from '../utils/player.js';
import { getActiveDownloadCount, subscribeQueue } from './queue.js';

export function createLayout(screenOpts = {}) {
  const fallbackTerm = process.env.TERM && process.env.TERM !== 'dumb' ? process.env.TERM : 'xterm-256color';
  const screen = blessed.screen({
    smartCSR: true,
    title: 'ani-ex',
    fullUnicode: true,
    dockBorders: false,
    resizeTimeout: 60,
    terminal: fallbackTerm,
    ...screenOpts,
  });

  const header = blessed.box({
    parent: screen,
    top: 0,
    left: 0,
    width: '100%',
    height: 1,
    style: { bg: COLORS.surface, fg: COLORS.text },
    tags: false,
  });

  const navLeft = blessed.box({
    parent: header,
    top: 0,
    left: 2,
    width: '68%',
    height: 1,
    wrap: false,
    style: { bg: COLORS.surface, fg: COLORS.text },
    tags: true,
  });

  const navRight = blessed.box({
    parent: header,
    top: 0,
    right: 2,
    width: '32%',
    height: 1,
    align: 'right',
    wrap: false,
    style: { bg: COLORS.surface, fg: COLORS.textMuted },
    tags: true,
  });

  const content = blessed.box({
    parent: screen,
    top: 1,
    left: 0,
    width: '100%',
    height: '100%-2',
    scrollable: false,
    style: { fg: COLORS.text, bg: COLORS.bg },
    tags: true,
    keys: true,
    mouse: true,
  });

  const statusBar = blessed.box({
    parent: screen,
    bottom: 0,
    left: 0,
    width: '100%',
    height: 1,
    wrap: false,
    style: { fg: COLORS.textDim, bg: COLORS.surface },
    tags: true,
    content: formatStatusHints([
      ['↑↓←→', 'move'], ['enter', 'details'], ['/', 'search'], [':', 'settings'], ['?', 'help'], ['q', 'quit'],
    ]),
  });

  let activeTab = 'home';
  let breadcrumbTitle = '';
  let activeDisposers = [];
  let onReapplyTheme = null;

  function renderHeader() {
    const w = screen.width || 80;
    const isUltraNarrow = w < 64;
    const isCompact = w < 88;
    const sidePad = isUltraNarrow ? 1 : 2;
    const dlCount = getActiveDownloadCount();
    const qSuffix = dlCount > 0 ? `${BOX.download}${dlCount}` : '';

    const imgMode = getImageProtocol();
    const imgLabel = imgMode === 'sixel' ? (isCompact ? 'sx' : 'sixel') : getConfiguredImageMode() === 'sixel' ? 'txt*' : 'txt';
    const playerName = String(getConfig('player', '') || detectPlayer() || 'mpv').toLowerCase();

    let rightPlain;
    let rightFormatted;
    if (isUltraNarrow) {
      rightPlain = '? help';
      rightFormatted = `{${COLORS.textDim}-fg}? help{/}`;
    } else if (isCompact) {
      rightPlain = `${playerName} ${BOX.middleDot} ${imgLabel}  : ?`;
      rightFormatted = `{${COLORS.textMuted}-fg}${escapeBlessedTags(playerName)} ${BOX.middleDot}{/} ${imgMode === 'sixel' ? `{${COLORS.accent}-fg}${imgLabel}{/}` : `{${COLORS.textMuted}-fg}${imgLabel}{/}`}  {${COLORS.textDim}-fg}: ?{/}`;
    } else {
      rightPlain = `${playerName} ${BOX.middleDot} ${imgLabel}   : opts  ? help`;
      rightFormatted = `{${COLORS.textMuted}-fg}${escapeBlessedTags(playerName)} ${BOX.middleDot}{/} ${imgMode === 'sixel' ? `{${COLORS.accent}-fg}${imgLabel}{/}` : `{${COLORS.textMuted}-fg}${imgLabel}{/}`}   {${COLORS.textDim}-fg}: opts  ? help{/}`;
    }

    const rightW = rightPlain.length;
    const leftW = Math.max(10, w - sidePad * 2 - rightW - 1);
    navLeft.left = sidePad;
    navLeft.width = leftW;
    navRight.right = sidePad;
    navRight.width = rightW;

    const sep = isUltraNarrow ? ' ' : isCompact ? ' ' : '  ';
    const brandText = `${BOX.diamond} ani-ex`;
    const brandSep = isUltraNarrow ? '  ' : '   ';

    const baseTabs = isUltraNarrow
      ? [
          { id: 'home', num: '1', label: 'home' },
          { id: 'search', num: '2', label: 'find' },
          { id: 'detail', num: '3', label: 'info' },
          { id: 'queue', num: '4', label: qSuffix ? `q${qSuffix}` : 'q' },
        ]
      : [
          { id: 'home', num: '1', label: 'home' },
          { id: 'search', num: '2', label: 'search' },
          { id: 'detail', num: '3', label: 'details' },
          { id: 'queue', num: '4', label: qSuffix ? `queue ${qSuffix}` : 'queue' },
        ];

    // Compute exact visible length without breadcrumb so crumb never pushes '4 queue' off-row
    const baseTabLen = baseTabs.reduce((acc, t, idx) => {
      const active = activeTab === t.id;
      const itemLen = isUltraNarrow
        ? t.num.length + t.label.length
        : (active ? 2 : 0) + t.num.length + 1 + t.label.length;
      return acc + itemLen + (idx > 0 ? sep.length : 0);
    }, brandText.length + brandSep.length);

    const crumbBudget = !isUltraNarrow && breadcrumbTitle ? Math.max(0, leftW - baseTabLen - 3) : 0;
    const cleanCrumb = crumbBudget >= 5 ? escapeBlessedTags(trunc(breadcrumbTitle, crumbBudget)) : '';

    const tabs = baseTabs.map((t) =>
      t.id === 'detail' && cleanCrumb ? { ...t, label: `details: ${cleanCrumb}` } : t
    );

    const navStr = tabs
      .map((t) => {
        const active = activeTab === t.id;
        if (active) {
          return isUltraNarrow
            ? `{${COLORS.highlightBg}-bg}{${COLORS.accent}-fg}${t.num}{bold}${t.label}{/bold}{/}`
            : `{${COLORS.highlightBg}-bg}{${COLORS.accent}-fg} ${t.num} {bold}${t.label}{/bold} {/}`;
        }
        return isUltraNarrow
          ? `{${COLORS.textMuted}-fg}${t.num}{/}{${COLORS.textDim}-fg}${t.label}{/}`
          : `{${COLORS.textMuted}-fg}${t.num}{/} {${COLORS.textDim}-fg}${t.label}{/}`;
      })
      .join(sep);

    const brand = `{bold}{${COLORS.accent}-fg}${brandText}{/}`;
    navLeft.setContent(`${brand}${brandSep}${navStr}`);
    navRight.setContent(rightFormatted);
  }

  function applyThemeToChrome() {
    if (screen.style) screen.style.bg = COLORS.bg;
    content.style.fg = COLORS.text;
    content.style.bg = COLORS.bg;
    header.style.bg = COLORS.surface;
    navLeft.style.bg = COLORS.surface;
    navRight.style.bg = COLORS.surface;
    statusBar.style.bg = COLORS.surface;
    statusBar.style.fg = COLORS.textDim;
    renderHeader();
  }

  function setTab(tab, title = '') {
    activeTab = tab;
    breadcrumbTitle = title || '';
    renderHeader();
  }

  function setBreadcrumb(parts) {
    breadcrumbTitle = Array.isArray(parts) && parts.length > 0 ? String(parts[0]) : '';
    renderHeader();
  }

  function setStatus(hints) {
    if (typeof hints === 'string') {
      statusBar.setContent(`  ${hints}`);
    } else if (Array.isArray(hints)) {
      statusBar.setContent(formatStatusHints(hints));
    }
  }

  function registerViewCleanup(fn) {
    if (typeof fn === 'function') activeDisposers.push(fn);
  }

  function bindKey(keys, handler) {
    const arr = Array.isArray(keys) ? keys : [keys];
    screen.key(arr, handler);
    activeDisposers.push(() => {
      if (typeof screen.unkey === 'function') {
        screen.unkey(arr, handler);
      } else if (screen.program) {
        arr.forEach((k) => screen.program.removeListener(`key ${k}`, handler));
      }
    });
  }

  function clearView() {
    while (activeDisposers.length > 0) {
      const fn = activeDisposers.pop();
      try { fn(); } catch {}
    }
    content.children.slice().forEach((c) => {
      try { c.destroy(); } catch {}
    });
    if (!isModalBlocking()) {
      screen.grabKeys = false;
      if (screen.focused && screen.focused !== screen && screen.focused !== content && screen.focused.detached) {
        content.focus();
      }
    }
    invalidateScreenRegion(screen, 1, Math.max(2, (screen.height || 24) - 1));
  }

  const unsubQueue = subscribeQueue(() => {
    renderHeader();
    screen.render();
  });

  screen.key(['q'], () => {
    if (dismissActiveModal(screen) || isModalBlocking(screen)) return;
    const focused = screen.focused;
    if (focused && (focused.type === 'textbox' || focused._isInput)) return;
    unsubQueue();
    clearView();
    screen.destroy();
    if (!screenOpts.noExit) process.exit(0);
  });

  screen.key(['C-c'], () => {
    unsubQueue();
    clearView();
    screen.destroy();
    if (!screenOpts.noExit) process.exit(0);
  });

  screen.key(['?'], () => {
    if (screen._modalClosedAt && Date.now() - screen._modalClosedAt < 150) return;
    const focused = screen.focused;
    if (focused && (focused.type === 'textbox' || focused._isInput)) return;
    showHelpModal(screen);
  });

  screen.key([':'], () => {
    if (screen._modalClosedAt && Date.now() - screen._modalClosedAt < 150) return;
    const focused = screen.focused;
    if (focused && (focused.type === 'textbox' || focused._isInput)) return;
    showSettingsModal(screen, {
      onChange: () => applyThemeToChrome(),
      onClose: () => {
        applyThemeToChrome();
        if (typeof onReapplyTheme === 'function') onReapplyTheme();
      },
    });
  });

  screen.key(['escape'], () => {
    if (screen._activeModal || screen._helpModal) {
      dismissActiveModal(screen);
    }
  });

  screen.on('resize', () => {
    invalidateScreenRegion(screen, 0, Math.max(2, screen.height || 24));
    renderHeader();
  });

  renderHeader();

  return {
    screen,
    header,
    content,
    statusBar,
    setTab,
    setBreadcrumb,
    setStatus,
    registerViewCleanup,
    bindKey,
    clearView,
    isModalBlocking: () => isModalBlocking(screen),
    setThemeChangeHook: (fn) => { onReapplyTheme = fn; },
    onModalClosed: (fn) => { screen._onModalClosed = fn; },
    applyThemeToChrome,
    renderHeader,
  };
}

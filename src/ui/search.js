// ─── Website Search Screen ───────────────────────────────────────
// Clean full-width catalog search (AniList + MAL) with recent pills.
// Selecting any result opens the Details & Streams screen.

import blessed from 'neo-blessed';
import {
  COLORS,
  BOX,
  escapeBlessedTags,
  formatSearchRow,
  createLoadingSpinner,
} from './components.js';
import { search, getHomeData } from '../api/provider.js';
import { getConfig, saveConfig } from '../utils/config.js';

const MAX_RECENT = 5;

export async function showSearchScreen(layout, navigate, initialData = {}) {
  const { screen, content, setTab, setStatus, registerViewCleanup, bindKey, isModalBlocking } = layout;

  setTab('search');
  let alive = true;
  let searchToken = 0;

  let currentQuery = initialData.query || '';
  const currentMode = initialData.mode || getConfig('defaultAudio', 'sub') || 'sub';
  let results = Array.isArray(initialData.cachedResults) ? initialData.cachedResults : [];
  let recentSearches = getConfig('recentSearches', []);
  let topSuggestions = ['Frieren', 'One Piece', 'Naruto', 'Dandadan', 'Solo Leveling', 'Bleach'];
  let inputFocused = false;
  let lastInputCancelAt = 0;
  let emptyNodes = [];

  const termW = screen.width || 80;
  const isNarrow = termW < 76;
  const sidePad = isNarrow ? 1 : 2;
  const boxW = isNarrow ? '100%-2' : '100%-4';

  const searchContainer = blessed.box({
    parent: content,
    top: 1,
    left: sidePad,
    width: boxW,
    height: 3,
    label: ` {${COLORS.accent}-fg}search catalog{/} `,
    tags: true,
    border: 'line',
    style: {
      bg: COLORS.surface,
      border: { fg: COLORS.borderFocus },
    },
  });

  blessed.box({
    parent: searchContainer,
    top: 0,
    left: 1,
    width: 2,
    height: 1,
    tags: true,
    style: { bg: COLORS.surface },
    content: `{${COLORS.accent}-fg}${BOX.next}{/}`,
  });

  const searchInput = blessed.textbox({
    parent: searchContainer,
    top: 0,
    left: 3,
    width: Math.max(14, termW - sidePad * 2 - 7),
    height: 1,
    inputOnFocus: true,
    style: {
      fg: COLORS.textBright,
      bg: COLORS.surfaceAlt,
      focus: { fg: COLORS.textBright, bg: COLORS.highlightBg },
    },
    value: currentQuery,
  });
  searchInput._isInput = true;

  const infoHeader = blessed.box({
    parent: content,
    top: 5,
    left: sidePad,
    width: boxW,
    height: 1,
    tags: true,
    style: { fg: COLORS.textDim, bg: COLORS.bg },
    content: '',
  });

  const resultsList = blessed.list({
    parent: content,
    top: 6,
    left: sidePad,
    width: boxW,
    height: '100%-7',
    scrollable: true,
    mouse: true,
    keys: true,
    vi: true,
    tags: true,
    scrollbar: {
      ch: BOX.scroll,
      style: { bg: COLORS.accentDim },
    },
    style: {
      fg: COLORS.text,
      bg: COLORS.bg,
      selected: {
        fg: COLORS.textBright,
        bg: COLORS.highlightBg,
        bold: true,
      },
    },
  });

  function updateHints() {
    if (inputFocused) {
      setStatus([['enter', 'search'], ['esc', 'done typing']]);
    } else {
      const hints = [['/', 'edit query'], ['↑↓', 'results'], ['enter', 'details'], ['b/esc', 'home']];
      if (recentSearches.length > 0) hints.push(['c', 'clear recent']);
      hints.push(['?', 'help']);
      setStatus(hints);
    }
  }

  function destroyEmptyNodes() {
    emptyNodes.forEach((n) => { try { n.destroy(); } catch {} });
    emptyNodes = [];
  }

  function showEmptyState() {
    destroyEmptyNodes();
    resultsList.hide();
    infoHeader.hide();

    let y = 5;
    const innerW = Math.max(24, termW - sidePad * 2 - 2);

    if (recentSearches.length > 0) {
      const recHeader = blessed.box({
        parent: content,
        top: y,
        left: sidePad + 1,
        width: innerW,
        height: 1,
        tags: true,
        style: { bg: COLORS.bg },
        content: `{bold}{${COLORS.accent}-fg}Recent Searches{/} {${COLORS.textMuted}-fg}([c] clear){/}`,
      });
      emptyNodes.push(recHeader);
      y += 1;

      const pills = recentSearches
        .map((q) => `{${COLORS.surfaceAlt}-bg}{${COLORS.textBright}-fg} ${escapeBlessedTags(q)} {/}`)
        .join('  ');
      const recBox = blessed.box({
        parent: content,
        top: y,
        left: sidePad + 1,
        width: innerW,
        height: 2,
        tags: true,
        style: { bg: COLORS.bg },
        content: `  ${pills}`,
      });
      emptyNodes.push(recBox);
      y += 2;
    }

    const sugHeader = blessed.box({
      parent: content,
      top: y,
      left: sidePad + 1,
      width: innerW,
      height: 1,
      tags: true,
      style: { bg: COLORS.bg },
      content: `{bold}{${COLORS.warmAccent}-fg}Trending Suggestions{/}`,
    });
    emptyNodes.push(sugHeader);
    y += 1;

    const tags = topSuggestions
      .map((s) => `{${COLORS.surface}-bg}{${COLORS.info}-fg} ${escapeBlessedTags(s)} {/}`)
      .join('  ');
    const sugBox = blessed.box({
      parent: content,
      top: y,
      left: sidePad + 1,
      width: innerW,
      height: 3,
      tags: true,
      style: { bg: COLORS.bg },
      content: `  ${tags}\n\n  {${COLORS.textDim}-fg}Type an English or Romanized title above and press {bold}[Enter]{/bold}.{/${COLORS.textDim}-fg}`.replace(`{/${COLORS.textDim}-fg}`, '{/}'),
    });
    emptyNodes.push(sugBox);
  }

  function addRecentSearch(q) {
    if (!q) return;
    let list = getConfig('recentSearches', []);
    list = list.filter((x) => x.toLowerCase() !== q.toLowerCase());
    list.unshift(q);
    recentSearches = list.slice(0, MAX_RECENT);
    saveConfig('recentSearches', recentSearches);
  }

  function renderResultsList() {
    destroyEmptyNodes();
    infoHeader.show();
    resultsList.show();
    resultsList.clearItems();

    if (results.length === 0) {
      infoHeader.setContent(` {${COLORS.warning}-fg}${BOX.cross2} No results found for "${escapeBlessedTags(currentQuery)}"{/}`);
      screen.render();
      return;
    }

    infoHeader.setContent(
      ` {${COLORS.success}-fg}${BOX.check}{/} {${COLORS.textBright}-fg}${results.length} matches{/} for "{${COLORS.accent}-fg}${escapeBlessedTags(currentQuery)}{/}"  {${COLORS.textMuted}-fg}${BOX.v} Press Enter on a title for full Details{/}`
    );

    const maxNameW = Math.max(16, termW - 42);
    results.forEach((anime, i) => {
      resultsList.addItem(formatSearchRow(anime, i, maxNameW));
    });
    resultsList.select(0);
    if (!isModalBlocking()) resultsList.focus();
    updateHints();
    screen.render();
  }

  async function runSearch(query) {
    currentQuery = (query || '').trim();
    initialData.query = currentQuery;
    if (!currentQuery) {
      results = [];
      initialData.cachedResults = [];
      showEmptyState();
      screen.render();
      return;
    }

    const reqId = ++searchToken;
    destroyEmptyNodes();
    infoHeader.show();
    resultsList.show();
    resultsList.clearItems();
    infoHeader.setContent(` {${COLORS.accent}-fg}${BOX.bullet}{/} Searching "${escapeBlessedTags(currentQuery)}"...`);
    const spinner = createLoadingSpinner(content, `Searching "${currentQuery}"...`);
    screen.render();

    try {
      const found = await search(currentQuery, currentMode);
      try { spinner.destroy(); } catch {}
      if (!alive || reqId !== searchToken) return;
      results = found || [];
      initialData.cachedResults = results;
      addRecentSearch(currentQuery);
      renderResultsList();
    } catch (err) {
      try { spinner.destroy(); } catch {}
      if (!alive || reqId !== searchToken) return;
      infoHeader.setContent(` {${COLORS.error}-fg}${BOX.cross2} Search error: ${escapeBlessedTags(err.message)}{/}`);
      screen.render();
    }
  }

  registerViewCleanup(() => {
    alive = false;
    try {
      if (searchInput && typeof searchInput.getValue === 'function') {
        initialData.query = searchInput.getValue() || currentQuery;
      }
      if (searchInput?._reading && typeof searchInput._done === 'function') {
        searchInput._done(null, null);
      }
      if (screen.grabKeys) screen.grabKeys = false;
      if (screen.program && screen.focused === searchInput) {
        screen.program.hideCursor();
      }
    } catch {}
  });

  searchInput.on('submit', (value) => {
    if (!alive) return;
    inputFocused = false;
    updateHints();
    runSearch(value);
  });

  searchInput.on('cancel', () => {
    if (!alive) return;
    inputFocused = false;
    lastInputCancelAt = Date.now();
    searchContainer.style.border.fg = COLORS.border;
    updateHints();
    if (!isModalBlocking() && results.length > 0 && resultsList.parent) resultsList.focus();
    screen.render();
  });

  searchInput.on('focus', () => {
    if (!alive) return;
    inputFocused = true;
    searchContainer.style.border.fg = COLORS.borderFocus;
    updateHints();
    screen.render();
  });

  searchInput.on('blur', () => {
    if (!alive) return;
    inputFocused = false;
    searchContainer.style.border.fg = COLORS.border;
    updateHints();
  });

  resultsList.on('select', (_item, idx) => {
    if (isModalBlocking() || !alive) return;
    const anime = results[idx];
    if (anime && anime.id) {
      navigate('detail', {
        showId: anime.id,
        malId: anime.malId || null,
        animeName: anime.name,
        imageUrl: anime.imageUrl || null,
        subEpisodes: anime.subEpisodes,
        dubEpisodes: anime.dubEpisodes,
        mode: currentMode,
      });
    }
  });

  bindKey(['/'], () => {
    if (isModalBlocking()) return;
    searchInput.focus();
    screen.render();
  });

  bindKey(['b', 'escape', 'backspace'], () => {
    if (inputFocused || isModalBlocking()) return;
    if (Date.now() - lastInputCancelAt < 150) return;
    layout.goBack();
  });

  bindKey(['h'], () => {
    if (inputFocused || isModalBlocking()) return;
    navigate('home', {});
  });

  bindKey(['c'], () => {
    if (inputFocused || isModalBlocking() || recentSearches.length === 0) return;
    saveConfig('recentSearches', []);
    recentSearches = [];
    updateHints();
    if (!currentQuery) showEmptyState();
    screen.render();
  });

  // Populate trending suggestions quietly from cache without blocking input
  getHomeData(false)
    .then((home) => {
      if (!alive || !home?.trending?.length) return;
      topSuggestions = home.trending.slice(0, 6).map((a) => trunc(a.name, 18));
      if (!currentQuery && emptyNodes.length > 0) {
        showEmptyState();
        screen.render();
      }
    })
    .catch(() => {});

  updateHints();
  if (results.length > 0) {
    renderResultsList();
  } else if (currentQuery) {
    runSearch(currentQuery);
  } else {
    showEmptyState();
    if (!isModalBlocking()) searchInput.focus();
    screen.render();
  }
}

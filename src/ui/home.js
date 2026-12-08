// ─── Clean Website Gallery Home Screen ───────────────────────────
// Portrait Sixel poster grid (zero flicker on cursor moves), calm OpenCode/Hermes
// layout spacing, infinite auto-load at catalog end, and resize preservation.

import blessed from 'neo-blessed';
import {
  COLORS,
  BOX,
  escapeBlessedTags,
  trunc,
  wrapText,
  renderProgressBar,
  computeGridMetrics,
  filterCatalogItems,
  formatCardBadges,
  createLoadingSpinner,
  createErrorBox,
} from './components.js';
import { createPosterPainter } from './poster.js';
import { getHomeData, fetchCatalogPage, search } from '../api/provider.js';
import { getImageProtocol } from '../utils/image.js';
import { getContinueWatching, removeWatchHistory } from '../utils/history.js';
import { getConfig } from '../utils/config.js';

const FILTERS = ['All', 'Sub', 'Dub', 'Trending', 'Random'];

let cachedViewState = null;

export async function showHomeScreen(layout, navigate, data = {}) {
  const { screen, content, setTab, setStatus, registerViewCleanup, bindKey, isModalBlocking } = layout;

  setTab('home');
  let alive = true;
  const painter = createPosterPainter(screen, content);
  registerViewCleanup(() => {
    alive = false;
    painter.dispose();
  });

  let homeData = data.fromBack && cachedViewState
    ? cachedViewState.homeData
    : { spotlights: [], trending: [], latest: [] };
  let activeFilter = data.fromBack && cachedViewState ? cachedViewState.activeFilter : 'All';
  let page = data.fromBack && cachedViewState ? cachedViewState.page : 0;
  let selectedCard = data.fromBack && cachedViewState ? cachedViewState.selectedCard : 0;
  let selectedAnimeId = data.fromBack && cachedViewState ? cachedViewState.selectedAnimeId : null;
  let cwIndex = data.fromBack && cachedViewState ? cachedViewState.cwIndex : 0;
  let apiPages = data.fromBack && cachedViewState?.apiPages
    ? { ...cachedViewState.apiPages }
    : { All: 1, Dub: 1, Trending: 1, Random: 1 };
  const exhaustedFilters = new Set();

  function pageBucketKey(f = activeFilter) {
    return f === 'Sub' ? 'All' : f;
  }

  let continueList = getContinueWatching(12);
  let focusZone = data.fromBack && cachedViewState ? cachedViewState.focusZone : 'grid';
  if (focusZone === 'continue' && continueList.length === 0) focusZone = 'grid';

  const cloneHomePayload = (d) => ({
    ...(d || {}),
    spotlights: [...(d?.spotlights || [])],
    trending: [...(d?.trending || [])],
    latest: [...(d?.latest || [])],
  });

  if (data._initialHomeData) {
    homeData = cloneHomePayload(data._initialHomeData);
  } else if (!(data.fromBack && cachedViewState && (homeData.latest?.length || homeData.trending?.length))) {
    const spinner = createLoadingSpinner(content, 'loading catalog...');
    screen.render();
    try {
      const initialHome = await getHomeData(Boolean(data.forceRefresh), (fresh) => {
        if (!alive) return;
        if (!(fresh?.latest?.length || fresh?.trending?.length || fresh?.spotlights?.length)) return;
        homeData = cloneHomePayload(fresh);
        cachedViewState = { ...(cachedViewState || {}), homeData };
        if (focusZone === 'grid' && !isModalBlocking()) renderView();
      });
      homeData = cloneHomePayload(initialHome);
    } catch {}
    if (!alive) return;
    try { spinner.destroy(); } catch {}
  }

  const hasCatalog = (homeData.latest?.length || 0) + (homeData.trending?.length || 0) + (homeData.spotlights?.length || 0) > 0;
  if (!hasCatalog && continueList.length === 0) {
    createErrorBox(content, 'Could not load catalog from AniList. Check connection or press / to search.');
    bindKey(['/'], () => { if (!isModalBlocking()) navigate('search', {}); });
    setStatus([['/', 'search'], ['r', 'retry'], [':', 'opts'], ['?', 'help'], ['q', 'quit']]);
    screen.render();
    return;
  }

  let isNavigating = false;
  let isLoadingMore = false;
  let cardViews = []; // { anime, index, cardBox, posterBox, footerBox, metrics }
  let cwRow = null;
  let cwLeft = null;
  let cwRight = null;
  let filterLeft = null;
  let filterRight = null;
  let gridHost = null;

  function getActiveCatalogList() {
    if (activeFilter === 'Dub' && Array.isArray(homeData.dubExtra) && homeData.dubExtra.length > 0) {
      return [...filterCatalogItems(homeData, 'Dub'), ...homeData.dubExtra];
    }
    if (activeFilter === 'Random' && Array.isArray(homeData.randomExtra) && homeData.randomExtra.length > 0) {
      return [...filterCatalogItems(homeData, 'Random'), ...homeData.randomExtra];
    }
    return filterCatalogItems(homeData, activeFilter);
  }

  function saveState(items = null) {
    const list = items || getActiveCatalogList();
    const globalIdx = page * currentMetrics().perPage + selectedCard;
    if (list[globalIdx]?.id) selectedAnimeId = list[globalIdx].id;
    cachedViewState = {
      activeFilter,
      page,
      selectedCard,
      selectedAnimeId,
      cwIndex,
      focusZone,
      homeData,
      apiPages: { ...apiPages },
    };
  }

  function headingForFilter(f) {
    if (f === 'Trending') return 'Trending Now';
    if (f === 'Random') return 'Discover';
    if (f === 'Dub') return 'Dubbed Releases';
    if (f === 'Sub') return 'Subbed Episodes';
    return 'Latest Episode';
  }

  function currentMetrics() {
    const hasCw = continueList.length > 0;
    const h = (screen.height || 24) - (hasCw ? 1 : 0);
    return computeGridMetrics(screen.width || 80, h, getImageProtocol());
  }

  function renderCardFooter(cv, isSel) {
    const { anime, cardBox, footerBox, metrics } = cv;
    const w = metrics.cardW;
    const innerW = Math.max(8, w - (metrics.hasBorder ? 2 : 0));
    const idleBg = metrics.hasBorder ? COLORS.surface : COLORS.bg;
    const bg = isSel ? COLORS.highlightBg : idleBg;
    if (cardBox?.style?.border) {
      cardBox.style.border.fg = isSel ? COLORS.borderFocus : COLORS.border;
    }
    footerBox.style.bg = bg;

    if (metrics.isTextList && metrics.posterH > 0) {
      // Narrow Sixel card: info sits to the right of portrait poster inside bordered card
      const fw = Math.max(10, footerBox.width || (innerW - metrics.posterW - 3));
      const ptr = isSel ? `{${COLORS.accent}-fg}${BOX.bullet} {/}` : '';
      const titleLines = wrapText(anime.name, Math.max(8, fw - (isSel ? 2 : 0))).slice(0, 2);
      const line0 = `${ptr}{${isSel ? COLORS.textBright : COLORS.text}-fg}${isSel ? '{bold}' : ''}${escapeBlessedTags(titleLines[0] || '')}${isSel ? '{/bold}' : ''}{/}`;
      const line1 = titleLines[1]
        ? `${isSel ? '  ' : ''}{${isSel ? COLORS.textBright : COLORS.textDim}-fg}${escapeBlessedTags(titleLines[1])}{/}`
        : '';
      const badges = formatCardBadges(anime, fw);
      const scoreStr = anime.score ? `{${COLORS.rating}-fg}${BOX.star} ${anime.score}%{/}` : '';
      const statusStr = anime.status ? `{${COLORS.textMuted}-fg}${escapeBlessedTags(anime.status.replace(/_/g, ' ').toLowerCase())}{/}` : '';
      const metaLine = [scoreStr, statusStr].filter(Boolean).join(` {${COLORS.textMuted}-fg}${BOX.middleDot}{/} `);
      const out = [line0, ...(line1 ? [line1] : []), '', badges, metaLine].filter((x, idx, arr) => x || idx < arr.length - 1);
      footerBox.setContent(out.join('\n'));
    } else if (metrics.posterH > 0) {
      const textW = Math.max(8, innerW - 2);
      const badgeLine = ` ${formatCardBadges(anime, textW)}`;
      const titleLines = wrapText(anime.name, isSel ? Math.max(6, textW - 2) : textW).slice(0, 2);
      const line1 = titleLines[0]
        ? ` ${isSel ? `{${COLORS.accent}-fg}${BOX.bullet} {/}` : ''}{${isSel ? COLORS.textBright : COLORS.text}-fg}${isSel ? '{bold}' : ''}${escapeBlessedTags(titleLines[0])}${isSel ? '{/bold}' : ''}{/}`
        : '';
      const line2 = titleLines[1]
        ? ` ${isSel ? '  ' : ''}{${isSel ? COLORS.textBright : COLORS.textDim}-fg}${escapeBlessedTags(titleLines[1])}{/}`
        : '';
      footerBox.setContent([badgeLine, line1, line2].join('\n'));
    } else if (metrics.isTextList) {
      const title = escapeBlessedTags(trunc(anime.name, Math.max(10, innerW - 3)));
      const ptr = isSel ? `{${COLORS.accent}-fg}${BOX.bullet}{/} ` : '  ';
      footerBox.setContent(`${ptr}{${isSel ? COLORS.textBright : COLORS.text}-fg}${title}{/}\n  ${formatCardBadges(anime, Math.max(8, innerW - 2))}`);
    } else {
      // Bordered Text-Only grid card
      const textW = Math.max(8, innerW - 2);
      const innerH = Math.max(3, metrics.cardH - (metrics.hasBorder ? 2 : 0));
      const titleLines = wrapText(anime.name, Math.max(8, textW - 2)).slice(0, 2);
      const score = anime.score ? `{${COLORS.rating}-fg}${BOX.star} ${anime.score}%{/} ` : '';
      const status = anime.status ? `{${COLORS.textMuted}-fg}${escapeBlessedTags(trunc(anime.status.replace('_', ' ').toLowerCase(), textW - 8))}{/}` : '';
      const lines = [
        ` ${score}${status}`,
        ...titleLines.map((l, li) => {
          const ptr = isSel && li === 0 ? `{${COLORS.accent}-fg}${BOX.bullet}{/} ` : '  ';
          return `${ptr}{${isSel ? COLORS.textBright : COLORS.text}-fg}${escapeBlessedTags(l)}{/}`;
        }),
      ];
      while (lines.length < innerH - 1) lines.push('');
      lines.push(` ${formatCardBadges(anime, textW)}`);
      footerBox.setContent(lines.join('\n'));
    }
  }

  function renderContinueStrip() {
    if (!cwRow || !cwLeft || !cwRight || continueList.length === 0) return;
    const termW = screen.width || 80;
    const isNarrow = termW < 76;
    const cw = continueList[cwIndex];
    const isCwFocused = focusZone === 'continue';
    const bg = isCwFocused ? COLORS.highlightBg : COLORS.surface;
    cwRow.style.bg = bg;
    cwLeft.style.bg = bg;
    cwRight.style.bg = bg;

    const maxTitleW = Math.max(8, termW - (isNarrow ? 34 : 56));
    const title = escapeBlessedTags(trunc(cw.animeName, maxTitleW));
    const epStr = `ep ${cw.nextEpisode}${cw.totalEpisodes ? '/' + cw.totalEpisodes : ''}`;
    const bar = cw.totalEpisodes ? `  ${renderProgressBar(cw.lastEpisode, cw.totalEpisodes, 8)}` : '';
    const modeTag = (cw.mode || 'sub').toLowerCase();

    cwLeft.setContent(
      `{${COLORS.warmAccent}-fg}${BOX.play} continue{/}  {${COLORS.textBright}-fg}{bold}${title}{/}  {${COLORS.accent}-fg}${epStr}{/}{${COLORS.warmAccent}-fg}${bar}{/}  {${COLORS.textMuted}-fg}${modeTag}{/}`
    );
    cwRight.setContent(
      isNarrow
        ? `{${COLORS.textDim}-fg}enter open  x del{/}`
        : `{${COLORS.textDim}-fg}${BOX.arrowL}${BOX.arrowR} ${cwIndex + 1}/${continueList.length}  enter details  x remove{/}`
    );
  }

  function updateStatusBar() {
    const w = screen.width || 80;
    const isNarrow = w < 76;
    const allItems = getActiveCatalogList();
    const m = currentMetrics();
    const totalPages = Math.max(1, Math.ceil(allItems.length / m.perPage));
    const pageHint = isLoadingMore ? 'loading more...' : `page ${page + 1}/${totalPages}`;

    setStatus(
      w < 64
        ? [['↑↓', 'nav'], ['enter', 'open'], ['tab', activeFilter.toLowerCase()], ['/', 'find']]
        : isNarrow
        ? [['↑↓←→', 'move'], ['enter', 'details'], ['tab', activeFilter.toLowerCase()], ['/', 'search']]
        : w < 114
        ? [
            ['↑↓←→', 'nav'],
            ['enter', 'open'],
            ['tab', activeFilter.toLowerCase()],
            [',/.', isLoadingMore ? 'more…' : `${page + 1}/${totalPages}`],
            ['/', 'find'],
            [':', 'opts'],
            ['?', 'help'],
          ]
        : [
            ['↑↓←→', 'move'],
            ['enter', 'details'],
            ['tab', `filter (${activeFilter.toLowerCase()})`],
            [',/.', pageHint],
            ['/', 'search'],
            [':', 'opts'],
            ['?', 'help'],
          ]
    );
  }

  /**
   * Lightweight in-place selection update: updates ONLY card footer text below posters,
   * never destroys containers and emits ZERO Sixel writes (completely flicker-free).
   */
  function updateSelectionOnly(prevCardIdx = null) {
    if (!alive) return;
    renderContinueStrip();
    cardViews.forEach((cv) => {
      const isSel = focusZone === 'grid' && cv.index === selectedCard;
      if (prevCardIdx === null || cv.index === prevCardIdx || cv.index === selectedCard) {
        renderCardFooter(cv, isSel);
      }
    });
    updateStatusBar();
    saveState();
    screen.render();
  }

  function renderFilterRow(totalPages, metricsArg = null) {
    if (!filterLeft || !filterRight) return;
    const w = screen.width || 80;
    const sidePad = w >= 76 ? 2 : 1;
    const m = metricsArg || currentMetrics();
    const gridW = m.cols * m.cardW + (m.cols - 1) * m.gap;
    const alignedPad = m.isTextList ? sidePad : Math.max(sidePad, Math.floor((w - gridW) / 2));
    const isNarrow = w < 76;
    const heading = isNarrow ? trunc(headingForFilter(activeFilter), 11) : headingForFilter(activeFilter);
    const filterList = w < 64 ? ['All', 'Sub', 'Dub'] : isNarrow ? ['All', 'Sub', 'Dub', 'Trending'] : FILTERS;

    const filterPlain = filterList.join('  ');
    const loadPlain = isLoadingMore ? 'loading…  ' : '';
    const pagerPlain = `${BOX.prev} ${page + 1}/${totalPages} ${BOX.next}`;
    const rightPlain = `${loadPlain}${filterPlain}   ${BOX.middleDot}  ${pagerPlain}`;

    const rightW = rightPlain.length;
    const leftW = Math.max(8, w - alignedPad * 2 - rightW - 1);
    filterLeft.left = alignedPad;
    filterLeft.width = leftW;
    filterRight.right = alignedPad;
    filterRight.width = rightW;

    const filterTabs = filterList.map((f) => {
      const active = f === activeFilter;
      return active
        ? `{${COLORS.accent}-fg}{bold}${f}{/bold}{/}`
        : `{${COLORS.textMuted}-fg}${f}{/}`;
    }).join('  ');

    const prevArrow = page > 0 ? `{${COLORS.textBright}-fg}${BOX.prev}{/}` : `{${COLORS.textMuted}-fg}${BOX.prev}{/}`;
    const nextArrow = page < totalPages - 1 || !exhaustedFilters.has(pageBucketKey(activeFilter))
      ? `{${COLORS.textBright}-fg}${BOX.next}{/}`
      : `{${COLORS.textMuted}-fg}${BOX.next}{/}`;
    const loadStr = isLoadingMore ? `{${COLORS.warmAccent}-fg}loading…{/}  ` : '';

    filterLeft.setContent(`{bold}{${COLORS.textBright}-fg}${heading}{/}`);
    filterRight.setContent(`${loadStr}${filterTabs}   {${COLORS.border}-fg}${BOX.middleDot}{/}  ${prevArrow} {${COLORS.textDim}-fg}${page + 1}/${totalPages}{/} ${nextArrow}`);
  }

  function renderView() {
    if (!alive) return;
    painter.clearSlots();
    content.children.slice().forEach((c) => { try { c.destroy(); } catch {} });
    cardViews = [];
    cwRow = null;
    cwLeft = null;
    cwRight = null;

    const termW = screen.width || 80;
    const termH = screen.height || 24;
    const imgProto = getImageProtocol();
    const sidePad = termW >= 76 ? 2 : 1;

    continueList = getContinueWatching(12);
    if (continueList.length === 0 && focusZone === 'continue') focusZone = 'grid';
    cwIndex = Math.min(cwIndex, Math.max(0, continueList.length - 1));

    let y = 0;

    // ── Slim Continue Watching Bar ───────────────────────────────
    if (continueList.length > 0) {
      cwRow = blessed.box({
        parent: content,
        top: y,
        left: 0,
        width: '100%',
        height: 1,
        style: { bg: COLORS.surface },
      });
      cwLeft = blessed.box({
        parent: cwRow,
        top: 0,
        left: sidePad,
        width: '62%',
        height: 1,
        tags: true,
        style: { bg: COLORS.surface, fg: COLORS.text },
      });
      cwRight = blessed.box({
        parent: cwRow,
        top: 0,
        right: sidePad,
        width: '36%',
        height: 1,
        align: 'right',
        tags: true,
        style: { bg: COLORS.surface, fg: COLORS.textDim },
      });
      renderContinueStrip();
      y += 1;
    }

    const metrics = computeGridMetrics(termW, termH - y, imgProto);
    const items = getActiveCatalogList();

    // Preserve active anime selection cleanly across window resizes
    if (selectedAnimeId) {
      const preservedIdx = items.findIndex((a) => String(a.id) === String(selectedAnimeId));
      if (preservedIdx >= 0) {
        page = Math.floor(preservedIdx / metrics.perPage);
        selectedCard = preservedIdx % metrics.perPage;
      }
    }

    const totalPages = Math.max(1, Math.ceil(items.length / metrics.perPage));
    page = Math.max(0, Math.min(page, totalPages - 1));
    const pageItems = items.slice(page * metrics.perPage, page * metrics.perPage + metrics.perPage);
    selectedCard = Math.max(0, Math.min(selectedCard, Math.max(0, pageItems.length - 1)));

    // ── Section Header + Filter Bar (Separate left/right boxes) ──
    const filterBar = blessed.box({
      parent: content,
      top: y,
      left: 0,
      width: '100%',
      height: 1,
      style: { bg: COLORS.bg },
    });
    filterLeft = blessed.box({
      parent: filterBar,
      top: 0,
      left: sidePad,
      width: 20,
      height: 1,
      wrap: false,
      tags: true,
      style: { bg: COLORS.bg },
    });
    filterRight = blessed.box({
      parent: filterBar,
      top: 0,
      right: sidePad,
      width: 30,
      height: 1,
      align: 'right',
      wrap: false,
      tags: true,
      style: { bg: COLORS.bg },
    });
    renderFilterRow(totalPages, metrics);
    y += 1 + (metrics.filterGap || 0);

    // ── Gallery Grid Host ────────────────────────────────────────
    gridHost = blessed.box({
      parent: content,
      top: y,
      left: 0,
      width: '100%',
      height: Math.max(4, (content.height || termH - 2) - y),
      style: { bg: COLORS.bg },
    });

    const autoPad = screen.autoPadding !== false;
    const rowGap = metrics.rowGap || 0;

    if (pageItems.length === 0) {
      const catalogEmpty = (homeData.latest?.length || 0) + (homeData.trending?.length || 0) + (homeData.spotlights?.length || 0) === 0;
      if (catalogEmpty && continueList.length > 0 && focusZone === 'grid') {
        focusZone = 'continue';
        renderContinueStrip();
      }
      blessed.box({
        parent: gridHost,
        top: 'center',
        left: 'center',
        width: Math.min(58, termW - 4),
        height: 6,
        tags: true,
        align: 'center',
        valign: 'middle',
        border: 'line',
        style: { fg: COLORS.textDim, bg: COLORS.surface, border: { fg: catalogEmpty ? COLORS.warning : COLORS.border } },
        content: catalogEmpty
          ? `Could not load catalog from AniList.\nPress {bold}{${COLORS.accent}-fg}r{/bold}{/} to retry or {bold}{${COLORS.accent}-fg}/{/bold}{/} to search.`
          : `no entries match ${activeFilter.toLowerCase()} — press {bold}{${COLORS.accent}-fg}tab{/bold}{/} to switch`,
      });
    } else if (metrics.isTextList) {
      pageItems.forEach((anime, i) => {
        const isSel = focusZone === 'grid' && i === selectedCard;
        const hasB = Boolean(metrics.hasBorder);
        const bInset = hasB && !autoPad ? 1 : 0;
        const innerW = Math.max(12, metrics.cardW - (hasB ? 2 : 0));
        const innerH = Math.max(2, metrics.cardH - (hasB ? 2 : 0));

        const cardBox = blessed.box({
          parent: gridHost,
          top: i * (metrics.cardH + rowGap),
          left: sidePad,
          width: metrics.cardW,
          height: metrics.cardH,
          border: hasB ? 'line' : undefined,
          style: {
            bg: hasB ? COLORS.surface : COLORS.bg,
            ...(hasB ? { border: { fg: isSel ? COLORS.borderFocus : COLORS.border } } : {}),
          },
        });

        let posterBox = null;
        if (imgProto === 'sixel' && metrics.posterH >= 2) {
          posterBox = blessed.box({
            parent: cardBox,
            top: bInset,
            left: bInset + 1,
            width: metrics.posterW,
            height: metrics.posterH,
            tags: false,
            style: { bg: COLORS.surface },
          });
          painter.attach(posterBox, anime.imageUrl, metrics.posterW, metrics.posterH);
        }

        const fLeft = posterBox ? bInset + 1 + metrics.posterW + 2 : bInset;
        const fWidth = posterBox ? Math.max(10, innerW - metrics.posterW - 3) : innerW;
        const footerBox = blessed.box({
          parent: cardBox,
          top: bInset,
          left: fLeft,
          width: fWidth,
          height: innerH,
          tags: true,
          style: { bg: isSel ? COLORS.highlightBg : (hasB ? COLORS.surface : COLORS.bg), fg: COLORS.text },
        });
        const cv = { anime, index: i, cardBox, posterBox, footerBox, metrics };
        renderCardFooter(cv, isSel);
        const onClickCard = () => {
          if (isModalBlocking() || isNavigating) return;
          focusZone = 'grid';
          if (selectedCard === i) openAnimeDetail(anime);
          else {
            const prev = selectedCard;
            selectedCard = i;
            updateSelectionOnly(prev);
          }
        };
        footerBox.on('click', onClickCard);
        if (posterBox) posterBox.on('click', onClickCard);
        cardViews.push(cv);
      });
    } else {
      const totalGridW = metrics.cols * metrics.cardW + (metrics.cols - 1) * metrics.gap;
      const marginL = Math.max(sidePad, Math.floor((termW - totalGridW) / 2));

      pageItems.forEach((anime, i) => {
        const col = i % metrics.cols;
        const row = Math.floor(i / metrics.cols);
        const left = marginL + col * (metrics.cardW + metrics.gap);
        const top = row * (metrics.cardH + rowGap);
        const isSel = focusZone === 'grid' && i === selectedCard;
        const hasB = Boolean(metrics.hasBorder);
        const bInset = hasB && !autoPad ? 1 : 0;
        const innerW = Math.max(8, metrics.cardW - (hasB ? 2 : 0));
        const innerH = Math.max(3, metrics.cardH - (hasB ? 2 : 0));

        const cardBox = blessed.box({
          parent: gridHost,
          top,
          left,
          width: metrics.cardW,
          height: metrics.cardH,
          border: hasB ? 'line' : undefined,
          style: {
            bg: hasB ? COLORS.surface : COLORS.bg,
            ...(hasB ? { border: { fg: isSel ? COLORS.borderFocus : COLORS.border } } : {}),
          },
        });

        let posterBox = null;
        if (imgProto === 'sixel' && metrics.posterH >= 2) {
          const posterLeft = bInset + Math.max(0, Math.floor((innerW - metrics.posterW) / 2));
          posterBox = blessed.box({
            parent: cardBox,
            top: bInset,
            left: posterLeft,
            width: metrics.posterW,
            height: metrics.posterH,
            tags: false,
            style: { bg: COLORS.surface },
          });
          painter.attach(posterBox, anime.imageUrl, metrics.posterW, metrics.posterH);
        }

        const footerTop = bInset + (metrics.posterH > 0 ? metrics.posterH : 0);
        const footerH = Math.max(2, bInset + innerH - footerTop);
        const footerBox = blessed.box({
          parent: cardBox,
          top: footerTop,
          left: bInset,
          width: innerW,
          height: footerH,
          tags: true,
          style: {
            fg: COLORS.text,
            bg: isSel ? COLORS.highlightBg : (hasB ? COLORS.surface : COLORS.bg),
          },
        });

        const cv = { anime, index: i, cardBox, posterBox, footerBox, metrics };
        renderCardFooter(cv, isSel);

        const onClickCard = () => {
          if (isModalBlocking() || isNavigating) return;
          focusZone = 'grid';
          if (selectedCard === i) {
            openAnimeDetail(anime);
          } else {
            const prev = selectedCard;
            selectedCard = i;
            updateSelectionOnly(prev);
          }
        };
        footerBox.on('click', onClickCard);
        if (posterBox) posterBox.on('click', onClickCard);

        cardViews.push(cv);
      });
    }

    updateStatusBar();
    saveState(items);
    screen.render();

    // Auto-fill extra columns/rows revealed when resizing window larger than loaded catalog
    const reqBucket = pageBucketKey(activeFilter);
    const neededCount = (page + 1) * metrics.perPage;
    if (
      activeFilter !== 'Random' &&
      !isLoadingMore &&
      !exhaustedFilters.has(reqBucket) &&
      items.length < neededCount &&
      (items.length >= 15 || Boolean(data.autoFillOnResize))
    ) {
      loadMoreAtEnd(false);
    }
  }

  // ── Seamless Infinite Pagination at End ────────────────────────
  async function loadMoreAtEnd(advanceAfterLoad = true) {
    const reqFilter = activeFilter;
    const reqBucket = pageBucketKey(reqFilter);
    if (isLoadingMore || exhaustedFilters.has(reqBucket) || !alive) return;
    isLoadingMore = true;
    const itemsBefore = getActiveCatalogList().length;
    const totalPagesBefore = Math.max(1, Math.ceil(itemsBefore / currentMetrics().perPage));
    renderFilterRow(totalPagesBefore);
    updateStatusBar();
    screen.render();

    const nextApiPage = (apiPages[reqBucket] || 1) + 1;
    try {
      const fetcher = data.loadMoreFn || fetchCatalogPage;
      const more = await fetcher(reqFilter, nextApiPage);
      if (!alive) return;

      if (!Array.isArray(more) || more.length === 0) {
        exhaustedFilters.add(reqBucket);
      } else {
        apiPages[reqBucket] = nextApiPage;
        const targetBucket = reqFilter === 'Trending'
          ? (homeData.trending || [])
          : reqFilter === 'Dub'
          ? [...filterCatalogItems(homeData, 'Dub'), ...(homeData.dubExtra || [])]
          : reqFilter === 'Random'
          ? [...filterCatalogItems(homeData, 'Random'), ...(homeData.randomExtra || [])]
          : (homeData.latest || []);
        const existingIds = new Set(targetBucket.map((a) => String(a.id)));
        const freshUnique = more.filter((a) => a && a.id && !existingIds.has(String(a.id)));
        if (freshUnique.length === 0) {
          exhaustedFilters.add(reqBucket);
        } else {
          if (reqFilter === 'Trending') {
            homeData.trending = [...(homeData.trending || []), ...freshUnique];
          } else if (reqFilter === 'Dub') {
            homeData.dubExtra = [...(homeData.dubExtra || []), ...freshUnique];
          } else if (reqFilter === 'Random') {
            homeData.randomExtra = [...(homeData.randomExtra || []), ...freshUnique];
          } else {
            homeData.latest = [...(homeData.latest || []), ...freshUnique];
          }
          if (advanceAfterLoad && reqFilter === activeFilter) {
            const m = currentMetrics();
            const targetIdx = itemsBefore;
            page = Math.floor(targetIdx / m.perPage);
            selectedCard = targetIdx % m.perPage;
            selectedAnimeId = freshUnique[0]?.id || null;
          }
        }
      }
    } catch {
      exhaustedFilters.add(reqBucket);
    } finally {
      isLoadingMore = false;
      if (alive) renderView();
    }
  }

  async function openAnimeDetail(anime, overrideEp = null) {
    if (!anime || isNavigating || !alive) return;
    const prefAudio = anime.mode || getConfig('defaultAudio', 'sub') || 'sub';
    if (anime.id) {
      saveState();
      navigate('detail', {
        showId: anime.id,
        malId: anime.malId || null,
        animeName: anime.name,
        imageUrl: anime.imageUrl || null,
        subEpisodes: anime.subEpisodes,
        dubEpisodes: anime.dubEpisodes,
        episodeNumber: overrideEp || undefined,
        mode: prefAudio,
      });
      return;
    }

    isNavigating = true;
    const spinner = createLoadingSpinner(content, `opening ${trunc(anime.name || 'anime', 20)}...`);
    screen.render();
    try {
      const results = await search(anime.name, prefAudio);
      if (!alive) return;
      try { spinner.destroy(); } catch {}
      if (results.length > 0) {
        const match = results[0];
        navigate('detail', {
          showId: match.id,
          malId: match.malId || null,
          animeName: match.name,
          imageUrl: match.imageUrl || null,
          subEpisodes: match.subEpisodes,
          dubEpisodes: match.dubEpisodes,
          mode: prefAudio,
        });
      } else {
        navigate('search', { query: anime.name });
      }
    } catch {
      if (!alive) return;
      try { spinner.destroy(); } catch {}
      navigate('search', { query: anime.name });
    } finally {
      isNavigating = false;
    }
  }

  // ── Keyboard Bindings ──────────────────────────────────────────
  function currentPageSlice() {
    const m = currentMetrics();
    const all = getActiveCatalogList();
    return { items: all.slice(page * m.perPage, page * m.perPage + m.perPage), all, m };
  }

  bindKey(['right', 'l'], () => {
    if (isModalBlocking() || isNavigating) return;
    if (focusZone === 'continue') {
      cwIndex = (cwIndex + 1) % Math.max(1, continueList.length);
      updateSelectionOnly(selectedCard);
      return;
    }
    const { items, all, m } = currentPageSlice();
    if (selectedCard + 1 < items.length) {
      const prev = selectedCard;
      selectedCard += 1;
      updateSelectionOnly(prev);
      return;
    }
    const totalPages = Math.max(1, Math.ceil(all.length / m.perPage));
    if (page + 1 < totalPages) {
      page += 1;
      selectedCard = 0;
      selectedAnimeId = null;
      renderView();
    } else {
      loadMoreAtEnd(true);
    }
  });

  bindKey(['left', 'h'], () => {
    if (isModalBlocking() || isNavigating) return;
    if (focusZone === 'continue') {
      cwIndex = (cwIndex - 1 + Math.max(1, continueList.length)) % Math.max(1, continueList.length);
      updateSelectionOnly(selectedCard);
      return;
    }
    if (selectedCard > 0) {
      const prev = selectedCard;
      selectedCard -= 1;
      updateSelectionOnly(prev);
    } else if (page > 0) {
      page -= 1;
      selectedCard = currentMetrics().perPage - 1;
      selectedAnimeId = null;
      renderView();
    }
  });

  bindKey(['down', 'j'], () => {
    if (isModalBlocking() || isNavigating) return;
    if (focusZone === 'continue') {
      focusZone = 'grid';
      updateSelectionOnly(null);
      return;
    }
    const { items, all, m } = currentPageSlice();
    if (selectedCard + m.cols < items.length) {
      const prev = selectedCard;
      selectedCard += m.cols;
      updateSelectionOnly(prev);
      return;
    }
    const totalPages = Math.max(1, Math.ceil(all.length / m.perPage));
    if (page + 1 < totalPages) {
      page += 1;
      selectedCard = 0;
      selectedAnimeId = null;
      renderView();
    } else {
      loadMoreAtEnd(true);
    }
  });

  bindKey(['up', 'k'], () => {
    if (isModalBlocking() || isNavigating) return;
    if (focusZone === 'continue') return;
    const { m } = currentPageSlice();
    if (selectedCard - m.cols >= 0) {
      const prev = selectedCard;
      selectedCard -= m.cols;
      updateSelectionOnly(prev);
    } else if (page > 0) {
      page -= 1;
      selectedCard = Math.max(0, m.perPage - m.cols + (selectedCard % m.cols));
      selectedAnimeId = null;
      renderView();
    } else if (continueList.length > 0) {
      focusZone = 'continue';
      updateSelectionOnly(null);
    }
  });

  bindKey(['tab'], () => {
    if (isModalBlocking() || isNavigating) return;
    const isNarrow = (screen.width || 80) < 76;
    const list = isNarrow ? ['All', 'Sub', 'Dub', 'Trending'] : FILTERS;
    const idx = list.indexOf(activeFilter);
    activeFilter = list[(idx + 1) % list.length];
    page = 0;
    selectedCard = 0;
    selectedAnimeId = null;
    focusZone = 'grid';
    renderView();
  });

  bindKey([',', '['], () => {
    if (isModalBlocking() || isNavigating) return;
    if (page > 0) {
      page -= 1;
      selectedCard = 0;
      selectedAnimeId = null;
      renderView();
    }
  });

  bindKey(['.', ']'], () => {
    if (isModalBlocking() || isNavigating) return;
    const { all, m } = currentPageSlice();
    const totalPages = Math.max(1, Math.ceil(all.length / m.perPage));
    if (page + 1 < totalPages) {
      page += 1;
      selectedCard = 0;
      selectedAnimeId = null;
      renderView();
    } else {
      loadMoreAtEnd(true);
    }
  });

  bindKey(['g'], () => {
    if (isModalBlocking() || isNavigating) return;
    const prev = selectedCard;
    selectedCard = 0;
    focusZone = continueList.length > 0 ? 'continue' : 'grid';
    updateSelectionOnly(prev);
  });

  bindKey(['S-g', 'G'], () => {
    if (isModalBlocking() || isNavigating) return;
    const { items } = currentPageSlice();
    const prev = selectedCard;
    focusZone = 'grid';
    selectedCard = Math.max(0, items.length - 1);
    updateSelectionOnly(prev);
  });

  bindKey(['x'], () => {
    if (isModalBlocking() || focusZone !== 'continue') return;
    const item = continueList[cwIndex];
    if (!item) return;
    continueList = removeWatchHistory(item.showId);
    cwIndex = Math.min(cwIndex, Math.max(0, continueList.length - 1));
    if (continueList.length === 0) focusZone = 'grid';
    renderView();
  });

  bindKey(['enter', 'i', 'w'], () => {
    if (isModalBlocking() || isNavigating) return;
    if (focusZone === 'continue') {
      const cw = continueList[cwIndex];
      if (!cw) return;
      saveState();
      navigate('detail', {
        showId: cw.showId,
        malId: cw.malId,
        animeName: cw.animeName,
        imageUrl: cw.imageUrl,
        totalEpisodes: cw.totalEpisodes,
        episodeNumber: String(cw.nextEpisode || cw.lastEpisode || 1),
        mode: cw.mode || 'sub',
      });
      return;
    }
    const { items } = currentPageSlice();
    const anime = items[selectedCard];
    if (anime) openAnimeDetail(anime);
  });

  bindKey(['/'], () => {
    if (isModalBlocking() || isNavigating) return;
    saveState();
    navigate('search', {});
  });

  renderView();
}

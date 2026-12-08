#!/usr/bin/env node
// ─── ANI-EX ──────────────────────────────────────────────────────
// Website-style anime streaming TUI & headless CLI
// Views: Home Grid -> Search -> Details (+ Episodes/Streams) -> Queue

import { createLayout } from './ui/layout.js';
import { showHomeScreen } from './ui/home.js';
import { showSearchScreen } from './ui/search.js';
import { showDetailScreen } from './ui/detail.js';
import { showQueueScreen } from './ui/queueView.js';
import { stopProxy } from './utils/proxy.js';

// Parse CLI arguments before initializing blessed so headless mode stays clean
const rawArgs = process.argv.slice(2);
const CLI_COMMANDS = new Set(['search', 'info', 'dl', 'download', 'watch', 'history', 'config', 'help']);

const tuiArgs = [];
let hasCliAction = false;
for (let i = 0; i < rawArgs.length; i++) {
  const a = rawArgs[i];
  if (a === '--no-images') {
    process.env.ANIEX_NO_IMAGES = '1';
  } else if (a === '--no-anim') {
    process.env.ANIEX_NO_ANIM = '1';
  } else if (a === '--api' && i + 1 < rawArgs.length) {
    process.env.ANIVAULT_API_URL = rawArgs[++i];
  } else if (a.startsWith('--api=')) {
    process.env.ANIVAULT_API_URL = a.slice(6);
  } else {
    tuiArgs.push(a);
    if (i === 0 && (CLI_COMMANDS.has(a) || a === '-h' || a === '--help' || a === '-v' || a === '--version')) {
      hasCliAction = true;
    }
  }
}

if (hasCliAction || tuiArgs.length > 0) {
  const { runCli } = await import('./cli.js');
  const code = await runCli(tuiArgs);
  process.exit(code);
}

// Enable truecolor & xterm-256color capability even on Windows consoles where TERM=dumb
process.env.COLORTERM = 'truecolor';
if (!process.env.TERM || process.env.TERM === 'dumb') {
  process.env.TERM = 'xterm-256color';
}

const history = [];
let currentScreen = null;
let currentData = null;
let lastDetailData = null;

const layout = createLayout();

function mountView(screenName, data = {}) {
  currentScreen = screenName;
  currentData = data;
  if (screenName === 'detail' && data?.showId) {
    lastDetailData = data;
  }

  layout.clearView();

  switch (screenName) {
    case 'home':
      showHomeScreen(layout, navigate, data);
      break;
    case 'search':
      showSearchScreen(layout, navigate, data);
      break;
    case 'detail':
      showDetailScreen(layout, navigate, data);
      break;
    case 'queue':
      showQueueScreen(layout, navigate, data);
      break;
    default:
      showHomeScreen(layout, navigate, {});
  }
}

function navigate(screenName, data = {}) {
  if (currentScreen && screenName !== currentScreen) {
    history.push({ screen: currentScreen, data: currentData });
  }
  if (screenName === 'home') {
    history.length = 0;
  }
  mountView(screenName, data);
}

function goBack() {
  if (history.length > 0) {
    const prev = history.pop();
    const nextData = prev.screen === 'home' ? { ...prev.data, fromBack: true } : prev.data;
    mountView(prev.screen, nextData);
  } else {
    mountView('home', { fromBack: true });
  }
}

layout.goBack = goBack;
layout.setThemeChangeHook(() => {
  if (currentScreen) mountView(currentScreen, currentScreen === 'home' ? { ...currentData, fromBack: true } : currentData);
});

process.on('exit', stopProxy);

function isInputFocused() {
  const focused = layout.screen.focused;
  return Boolean(focused && (focused.type === 'textbox' || focused._isInput));
}

layout.screen.key(['1'], () => {
  if (layout.isModalBlocking() || isInputFocused()) return;
  if (currentScreen !== 'home') navigate('home', { fromBack: true });
});

layout.screen.key(['2'], () => {
  if (layout.isModalBlocking() || isInputFocused()) return;
  if (currentScreen !== 'search') navigate('search', {});
});

layout.screen.key(['3'], () => {
  if (layout.isModalBlocking() || isInputFocused()) return;
  if (currentScreen !== 'detail' && lastDetailData) navigate('detail', lastDetailData);
});

layout.screen.key(['4'], () => {
  if (layout.isModalBlocking() || isInputFocused()) return;
  if (currentScreen !== 'queue') navigate('queue', {});
});

layout.screen.key(['r'], () => {
  if (layout.isModalBlocking() || isInputFocused()) return;
  if (currentScreen === 'home') mountView('home', { forceRefresh: true });
  else mountView(currentScreen, currentData);
});

let resizeTimer = null;
let pendingResizeRemount = false;

layout.onModalClosed(() => {
  if (!pendingResizeRemount || !currentScreen) return;
  pendingResizeRemount = false;
  const resizeData = currentScreen === 'home' ? { ...currentData, fromBack: true } : currentData;
  mountView(currentScreen, resizeData);
});

layout.screen.on('resize', () => {
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (!currentScreen) return;
    if (layout.screen._activeModal || layout.screen._helpModal) {
      pendingResizeRemount = true;
      return;
    }
    const resizeData = currentScreen === 'home' ? { ...currentData, fromBack: true } : currentData;
    mountView(currentScreen, resizeData);
  }, 80);
});

navigate('home', {});

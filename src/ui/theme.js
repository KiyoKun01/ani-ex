// ─── Clean CLI/TUI Design System & Theme Presets ───────────────
// Palette hierarchy inspired by OpenCode, Hermes, Superfile, and Gemini CLI:
// calm low-contrast slate layers, hairline borders, and restrained semantic accents.

import { getConfig, saveConfig } from '../utils/config.js';

export const THEMES = {
  tokyo: {
    id: 'tokyo',
    name: 'Tokyo Slate',
    bg: '#0d1017',
    surface: '#141822',
    surfaceAlt: '#1a202e',
    card: '#141822',
    cardHover: '#1f2738',
    highlightBg: '#1f2738',
    border: '#323a52',
    borderDim: '#1e2433',
    borderFocus: '#7aa2f7',
    accent: '#7aa2f7',
    accentDim: '#5a80d8',
    accentDeep: '#293552',
    accentGlow: '#89b4fa',
    subColor: '#7dcfff',
    dubColor: '#e06c75',
    subPillBg: '#1c3442',
    subPillFg: '#7dcfff',
    dubPillBg: '#36212c',
    dubPillFg: '#f48fb1',
    totalPillBg: '#1f2533',
    totalPillFg: '#9aa4b8',
    warmAccent: '#e5c07b',
    rating: '#e5c07b',
    success: '#73c991',
    warning: '#e5c07b',
    error: '#e06c75',
    info: '#7dcfff',
    hindi: '#d19a66',
    textBright: '#eef2f6',
    text: '#c4cad6',
    textDim: '#7f8799',
    textMuted: '#525a6b',
  },
  mono: {
    id: 'mono',
    name: 'Hermes Mono',
    bg: '#0a0a0c',
    surface: '#121316',
    surfaceAlt: '#191b20',
    card: '#121316',
    cardHover: '#22252d',
    highlightBg: '#22252d',
    border: '#343744',
    borderDim: '#1d1f26',
    borderFocus: '#ededed',
    accent: '#f59e0b',
    accentDim: '#d97706',
    accentDeep: '#452b09',
    accentGlow: '#fbbf24',
    subColor: '#d4d4d8',
    dubColor: '#f59e0b',
    subPillBg: '#27272a',
    subPillFg: '#e4e4e7',
    dubPillBg: '#3b2b10',
    dubPillFg: '#fbbf24',
    totalPillBg: '#1f1f23',
    totalPillFg: '#a1a1aa',
    warmAccent: '#f59e0b',
    rating: '#f59e0b',
    success: '#10b981',
    warning: '#f59e0b',
    error: '#ef4444',
    info: '#d4d4d8',
    hindi: '#fb923c',
    textBright: '#ededed',
    text: '#c7c7cf',
    textDim: '#888888',
    textMuted: '#555555',
  },
  velvet: {
    id: 'velvet',
    name: 'Catppuccin Velvet',
    bg: '#11111b',
    surface: '#181825',
    surfaceAlt: '#1e1e2e',
    card: '#181825',
    cardHover: '#2a273f',
    highlightBg: '#2a273f',
    border: '#3d4057',
    borderDim: '#242535',
    borderFocus: '#b4befe',
    accent: '#cba6f7',
    accentDim: '#9d7cd8',
    accentDeep: '#3d345c',
    accentGlow: '#b4befe',
    subColor: '#94e2d5',
    dubColor: '#f38ba8',
    subPillBg: '#1e3537',
    subPillFg: '#94e2d5',
    dubPillBg: '#3a222d',
    dubPillFg: '#f38ba8',
    totalPillBg: '#262738',
    totalPillFg: '#bac2de',
    warmAccent: '#f9e2af',
    rating: '#f9e2af',
    success: '#a6e3a1',
    warning: '#f9e2af',
    error: '#f38ba8',
    info: '#89dceb',
    hindi: '#fab387',
    textBright: '#cdd6f4',
    text: '#bac2de',
    textDim: '#7f849c',
    textMuted: '#585b70',
  },
};

export const COLORS = { ...THEMES.tokyo };

export function getTheme(id = null) {
  const target = id || getConfig('theme', 'tokyo') || 'tokyo';
  return THEMES[target] || THEMES.tokyo;
}

export function setTheme(id) {
  const next = THEMES[id] || THEMES.tokyo;
  Object.assign(COLORS, next);
  saveConfig('theme', next.id);
  return next;
}

Object.assign(COLORS, getTheme());

// Strictly monochrome Unicode glyphs (no color emojis)
export const BOX = {
  tl: '╭', tr: '╮', bl: '╰', br: '╯',
  h: '─', bh: '━', v: '│',
  tee: '├', rtee: '┤', cross: '┼',
  bullet: '▸', dot: '•', middleDot: '·',
  star: '◆', starEmpty: '◇', diamond: '◆',
  activeDot: '●', emptyDot: '○', target: '◉',
  arrowR: '→', arrowL: '←', arrowU: '↑', arrowD: '↓',
  prev: '‹', next: '›',
  play: '▶', check: '✓', cross2: '×', download: '↓',
  musicNote: '♫', cc: 'CC',
  block: '█', lightBlock: '░', scroll: '▐', ellipsis: '…',
};

/**
 * Strip ANSI/OSC control characters and escape neo-blessed curly-brace tags.
 */
export function escapeBlessedTags(str) {
  if (str === null || str === undefined) return '';
  return String(str)
    .replace(/\x1b\][^\x07\x1b]*(?:\x07|\x1b\\)/g, '')
    .replace(/\x1b\[[0-9;?]*[ -/]*[@-~]/g, '')
    .replace(/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/g, '')
    .replace(/[{}]/g, (ch) => (ch === '{' ? '{open}' : '{close}'));
}

export function trunc(str, maxLen) {
  const s = String(str || '');
  if (maxLen <= 0) return '';
  const chars = [...s];
  if (chars.length <= maxLen) return s;
  if (maxLen === 1) return chars[0];
  return chars.slice(0, maxLen - 1).join('') + BOX.ellipsis;
}

export function wrapText(text, maxWidth) {
  if (!text || maxWidth <= 1) return [];
  const rawLines = String(text).replace(/<br\s*\/?>/gi, '\n').split('\n');
  const lines = [];

  for (const rawLine of rawLines) {
    const words = rawLine.trim().split(/\s+/);
    let current = '';
    for (const word of words) {
      if (!word) continue;
      if (current.length + word.length + (current ? 1 : 0) > maxWidth) {
        if (current) lines.push(current);
        current = word.length > maxWidth ? trunc(word, maxWidth) : word;
      } else {
        current = current ? `${current} ${word}` : word;
      }
    }
    if (current) lines.push(current);
    else if (lines.length > 0) lines.push('');
  }
  return lines;
}

export function renderProgressBar(current, total, width = 10) {
  const safeTotal = Math.max(1, Number(total) || 1);
  const ratio = Math.max(0, Math.min(1, (Number(current) || 0) / safeTotal));
  const filled = Math.round(ratio * width);
  return BOX.block.repeat(filled) + BOX.lightBlock.repeat(Math.max(0, width - filled));
}

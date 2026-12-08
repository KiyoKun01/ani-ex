// ─── Flicker-Free Coordinated Sixel Poster Presenter ───────────────
// Only writes Sixel pixels for UNPAINTED slots; selection cursor moves on the
// same page never touch poster rows or emit Sixel bytes.

import { renderImage, getImageProtocol } from '../utils/image.js';
import { invalidateScreenRegion } from './components.js';

export function createPosterPainter(screen, contentBox) {
  const slots = new Map(); // box -> { box, art, w, h, token, painted }
  let paintTimer = null;
  let seq = 0;
  let disposed = false;

  function isHierarchyVisible(el) {
    let cur = el;
    while (cur && cur !== screen) {
      if (cur.hidden) return false;
      cur = cur.parent;
    }
    return Boolean(el.parent);
  }

  function hasUnpainted() {
    for (const slot of slots.values()) {
      if (slot.art && !slot.painted) return true;
    }
    return false;
  }

  function paintUnpaintedNow() {
    if (disposed || !screen || screen._activeModal || screen._helpModal || getImageProtocol() !== 'sixel') return;
    const prog = screen.program;
    if (!prog) return;

    const minY = contentBox?.lpos ? contentBox.lpos.yi : 1;
    const maxY = contentBox?.lpos ? contentBox.lpos.yl : (screen.height || 24) - 1;
    const minX = contentBox?.lpos ? contentBox.lpos.xi : 0;
    const maxX = contentBox?.lpos ? contentBox.lpos.xl : (screen.width || 80);

    for (const slot of slots.values()) {
      if (slot.painted || !slot.art || !isHierarchyVisible(slot.box)) continue;
      const lpos = slot.box.lpos;
      if (!lpos) continue;

      if (lpos.yi < minY || lpos.yi + slot.h > maxY) continue;
      if (lpos.xi < minX || lpos.xl > maxX) continue;

      let centerColOffset = 0;
      let renderRows = slot.h;
      const rasterMatch = slot.art.match(/"\d+;\d+;(\d+);(\d+)/);
      if (rasterMatch) {
        const pxW = parseInt(rasterMatch[1], 10);
        const pxH = parseInt(rasterMatch[2], 10);
        const imgCols = Math.ceil(pxW / 10);
        const imgRows = Math.ceil(pxH / 20);
        if (imgRows > 0) renderRows = Math.max(slot.h, imgRows);
        if (imgCols > 0 && imgCols < slot.w) {
          centerColOffset = Math.floor((slot.w - imgCols) / 2);
        }
      }
      if (lpos.yi + renderRows > maxY) continue;

      const vtRow = lpos.yi + 1;
      const vtCol = lpos.xi + 1 + centerColOffset;
      prog._write('\x1b7\x1b[0m' + `\x1b[${vtRow};${vtCol}H` + slot.art + '\x1b8');
      prog.x = -1;
      prog.y = -1;
      slot.painted = true;
    }
  }

  function schedulePaint() {
    if (disposed || getImageProtocol() !== 'sixel' || !hasUnpainted()) return;
    clearTimeout(paintTimer);
    paintTimer = setTimeout(paintUnpaintedNow, 15);
  }

  function onRender() {
    if (hasUnpainted()) schedulePaint();
  }

  function markAllUnpainted() {
    for (const slot of slots.values()) {
      slot.painted = false;
    }
  }

  screen.on('render', onRender);
  if (!screen._modalClosedHooks) screen._modalClosedHooks = new Set();
  screen._modalClosedHooks.add(markAllUnpainted);

  function wipeCanvas() {
    if (disposed || !screen) return;
    clearTimeout(paintTimer);
    markAllUnpainted();
    invalidateScreenRegion(screen, 1, Math.max(2, (screen.height || 24) - 1));
  }

  function attach(box, url, width, height) {
    if (disposed || !box || !url || getImageProtocol() !== 'sixel') return;
    const token = ++seq;
    slots.set(box, { box, art: null, w: width, h: height, token, painted: false });

    renderImage(url, { width, height: Math.max(3, height - 1), emptyOnOff: true })
      .then((art) => {
        if (disposed || !art) return;
        const current = slots.get(box);
        if (!current || current.token !== token || !box.parent) return;
        current.art = art;
        current.painted = false;
        schedulePaint();
      })
      .catch(() => {});
  }

  function setSlotForTest(box, art, width, height) {
    const token = ++seq;
    slots.set(box, { box, art, w: width, h: height, token, painted: false });
    schedulePaint();
  }

  function clearSlots() {
    slots.clear();
    wipeCanvas();
  }

  function dispose() {
    if (disposed) return;
    disposed = true;
    clearTimeout(paintTimer);
    slots.clear();
    screen.removeListener('render', onRender);
    if (screen._modalClosedHooks) screen._modalClosedHooks.delete(markAllUnpainted);
  }

  return {
    attach,
    clearSlots,
    wipeCanvas,
    markAllUnpainted,
    schedulePaint,
    setSlotForTest,
    dispose,
  };
}

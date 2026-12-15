// Recorte do spritesheet. Usado pelo main (Node), pelo renderer e pelo viewer.
// Grade (já organizada pelo preprocess): quadros 124x93, 27 colunas x 34 linhas,
// esquerda->direita, cima->baixo. Mesma ordem da folha organizada (estilo ClippyJS).
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.Spritesheet = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';
  const FRAME_W = 124;
  const FRAME_H = 93;
  const COLS = 27;
  const ROWS = 34;
  const FRAME_COUNT = COLS * ROWS;
  const DEFAULT_DURATION = 100;

  function frameRect(index) {
    return { x: (index % COLS) * FRAME_W, y: Math.floor(index / COLS) * FRAME_H, w: FRAME_W, h: FRAME_H };
  }

  // Normaliza uma animação do animations.json:
  // frames: [[indice, duracaoMs], ...] | [indice, ...] | [{i, d}, ...]
  function normalizeAnimation(name, def, defaultDuration, emptyFrames) {
    const dd = def.duration || defaultDuration || DEFAULT_DURATION;
    const empty = new Set(emptyFrames || []);
    const frames = [];
    for (const f of def.frames || []) {
      let i, d;
      if (Array.isArray(f)) { i = f[0]; d = f[1]; }
      else if (typeof f === 'object') { i = f.i; d = f.d; }
      else i = f;
      if (!Number.isInteger(i) || i < 0 || i >= FRAME_COUNT) throw new Error(`animação "${name}": quadro inválido ${JSON.stringify(f)}`);
      if (empty.has(i)) continue; // quadros vazios são ignorados
      frames.push({ i, d: d || dd });
    }
    if (!frames.length) throw new Error(`animação "${name}" sem quadros`);
    const anim = { name, frames, tags: def.tags || [] };
    if (def.loop) anim.loop = { start: def.loop[0], end: def.loop[1] };
    if (Number.isInteger(def.hold)) anim.hold = def.hold;
    return anim;
  }

  function loadAnimations(json, emptyFrames) {
    const out = {};
    for (const [name, def] of Object.entries(json.animations || {})) {
      if (name.startsWith('_')) continue;
      out[name] = normalizeAnimation(name, def, json.defaultDuration, emptyFrames);
    }
    return out;
  }

  // Gera retângulos (em px do quadro, escala 1) cobrindo os pixels opacos,
  // em blocos de `cell` px. Usado como "shape" da janela, para que cliques
  // nas áreas transparentes passem para a janela de trás.
  function opaqueRects(rgba, sheetWidth, index, cell, alphaMin) {
    cell = cell || 3; alphaMin = alphaMin || 40;
    const { x: fx, y: fy } = frameRect(index);
    const cw = Math.ceil(FRAME_W / cell), ch = Math.ceil(FRAME_H / cell);
    const grid = new Uint8Array(cw * ch);
    for (let y = 0; y < FRAME_H; y++) {
      const row = ((fy + y) * sheetWidth + fx) * 4;
      for (let x = 0; x < FRAME_W; x++) {
        if (rgba[row + x * 4 + 3] >= alphaMin) grid[Math.floor(y / cell) * cw + Math.floor(x / cell)] = 1;
      }
    }
    // runs horizontais, depois junta runs idênticas em linhas consecutivas
    const rects = [];
    let open = new Map(); // "x0,x1" -> rect
    for (let gy = 0; gy < ch; gy++) {
      const next = new Map();
      let gx = 0;
      while (gx < cw) {
        if (!grid[gy * cw + gx]) { gx++; continue; }
        const x0 = gx;
        while (gx < cw && grid[gy * cw + gx]) gx++;
        const k = x0 + ',' + gx;
        const r = open.get(k);
        if (r) { r.h += cell; next.set(k, r); }
        else { const nr = { x: x0 * cell, y: gy * cell, w: (gx - x0) * cell, h: cell }; rects.push(nr); next.set(k, nr); }
      }
      open = next;
    }
    for (const r of rects) { r.w = Math.min(r.w, FRAME_W - r.x); r.h = Math.min(r.h, FRAME_H - r.y); }
    return rects;
  }

  return { FRAME_W, FRAME_H, COLS, ROWS, FRAME_COUNT, DEFAULT_DURATION, frameRect, normalizeAnimation, loadAnimations, opaqueRects };
});

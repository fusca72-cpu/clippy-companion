#!/usr/bin/env node
// Pré-processamento do spritesheet (roda UMA vez, não a cada frame).
//  - Fundo magenta (#FF00FF) -> transparente.
//  - Bordas "rosadas" (pixels de borda misturados com magenta pelo antialiasing)
//    são "desmisturadas": estimamos o quanto de magenta há na cor e
//    recuperamos a cor original com alfa parcial.
//  - Detecta quadros vazios e calcula a caixa delimitadora de cada quadro.
// Saída: assets/clippy-sheet.png (RGBA) e assets/sheet-meta.json
'use strict';
const fs = require('fs');
const path = require('path');
const { PNG } = require('pngjs');
const { FRAME_W, FRAME_H, COLS, ROWS } = require('../src/spritesheet');

// Folha de ENTRADA: a original em alta resolução, fundo magenta, 22x41.
// Ela é reordenada para a grade organizada (27x34) com assets/source/reorder-map.json,
// que foi gerado comparando cada célula da prévia organizada com os quadros originais.
const SRC_COLS = 22, SRC_ROWS = 41;

const ROOT = path.join(__dirname, '..');
const SRC = process.argv[2] || path.join(ROOT, 'assets/source/clippy-spritesheet.png');
const MAP = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets/source/reorder-map.json'), 'utf8')).map;
if (MAP.length !== COLS * ROWS) { console.error(`reorder-map tem ${MAP.length} células, esperado ${COLS * ROWS}`); process.exit(1); }
const OUT = path.join(ROOT, 'assets/clippy-sheet.png');
const META = path.join(ROOT, 'assets/sheet-meta.json');
const ICON = path.join(ROOT, 'assets/icon.png');

const png = PNG.sync.read(fs.readFileSync(SRC));
const { width: W, height: H, data } = png;
if (W < FRAME_W * SRC_COLS || H < FRAME_H * SRC_ROWS) {
  console.error(`Spritesheet ${W}x${H} menor que a grade ${FRAME_W * SRC_COLS}x${FRAME_H * SRC_ROWS}`);
  process.exit(1);
}

const isKey = (r, g, b) => r >= 235 && b >= 235 && g <= 30;
const key = new Uint8Array(W * H);
for (let p = 0; p < W * H; p++) {
  const o = p * 4;
  if (data[o + 3] === 0 || isKey(data[o], data[o + 1], data[o + 2])) key[p] = 1;
}

// Distância (em px, até 2) para o fundo: só mexemos nas bordas, nunca no miolo
// (o tornado é lilás e não pode virar transparente).
const near = new Uint8Array(W * H);
for (let y = 0; y < H; y++) {
  for (let x = 0; x < W; x++) {
    const p = y * W + x;
    if (key[p]) continue;
    let hit = 0;
    for (let dy = -2; dy <= 2 && !hit; dy++) {
      for (let dx = -2; dx <= 2; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx < 0 || yy < 0 || xx >= W || yy >= H) continue;
        // não atravessa a fronteira entre quadros
        if (Math.floor(xx / FRAME_W) !== Math.floor(x / FRAME_W) || Math.floor(yy / FRAME_H) !== Math.floor(y / FRAME_H)) continue;
        if (key[yy * W + xx]) { hit = 1; break; }
      }
    }
    near[p] = hit;
  }
}

let defringed = 0;
for (let p = 0; p < W * H; p++) {
  const o = p * 4;
  if (key[p]) { data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 0; continue; }
  data[o + 3] = 255;
  if (!near[p]) continue;
  const r = data[o], g = data[o + 1], b = data[o + 2];
  // "Excesso de magenta": quanto R e B estão acima de G.
  const spill = Math.min(r, b) - g;
  if (spill <= 12) continue;
  // c = a*F + (1-a)*M, M=(255,0,255). Supondo F ~ neutro, (1-a) ~ spill/255.
  const a = Math.max(0, Math.min(1, 1 - spill / 255));
  if (a < 0.2) { data[o] = data[o + 1] = data[o + 2] = data[o + 3] = 0; defringed++; continue; }
  const un = (c, m) => Math.max(0, Math.min(255, Math.round((c - (1 - a) * m) / a)));
  data[o] = un(r, 255); data[o + 1] = un(g, 0); data[o + 2] = un(b, 255);
  data[o + 3] = Math.round(a * 255);
  defringed++;
}

// Reordena para a grade organizada (27x34)
const out = new PNG({ width: FRAME_W * COLS, height: FRAME_H * ROWS });
const OW = out.width;
for (let k = 0; k < COLS * ROWS; k++) {
  const o = MAP[k];
  if (o == null || o < 0) continue; // célula vazia
  const sx = (o % SRC_COLS) * FRAME_W, sy = Math.floor(o / SRC_COLS) * FRAME_H;
  const dx = (k % COLS) * FRAME_W, dy = Math.floor(k / COLS) * FRAME_H;
  for (let y = 0; y < FRAME_H; y++) {
    data.copy(out.data, ((dy + y) * OW + dx) * 4, ((sy + y) * W + sx) * 4, ((sy + y) * W + sx + FRAME_W) * 4);
  }
}
fs.writeFileSync(OUT, PNG.sync.write(out));
const od = out.data;

// Metadados por quadro (na grade organizada)
const frames = [];
const empty = [];
for (let i = 0; i < COLS * ROWS; i++) {
  const fx = (i % COLS) * FRAME_W, fy = Math.floor(i / COLS) * FRAME_H;
  let minX = FRAME_W, minY = FRAME_H, maxX = -1, maxY = -1, count = 0;
  for (let y = 0; y < FRAME_H; y++) {
    for (let x = 0; x < FRAME_W; x++) {
      if (od[((fy + y) * OW + fx + x) * 4 + 3] > 24) {
        count++;
        if (x < minX) minX = x; if (x > maxX) maxX = x;
        if (y < minY) minY = y; if (y > maxY) maxY = y;
      }
    }
  }
  if (count === 0) { empty.push(i); frames.push(null); }
  else frames.push([minX, minY, maxX - minX + 1, maxY - minY + 1, count]);
}

// Formas (retângulos opacos) de cada quadro, para o click-through por "shape" da janela.
const { opaqueRects } = require('../src/spritesheet');
const shapes = [];
for (let i = 0; i < COLS * ROWS; i++) {
  shapes.push(opaqueRects(od, OW, i, 3, 40).map((r) => [r.x, r.y, r.w, r.h]));
}
fs.writeFileSync(META, JSON.stringify({
  frameWidth: FRAME_W, frameHeight: FRAME_H, columns: COLS, rows: ROWS,
  frameCount: COLS * ROWS, emptyFrames: empty,
  bbox: frames,   // [x, y, w, h, pixelsOpacos] ou null
  shapes,         // por quadro: [[x, y, w, h], ...] em px do quadro (escala 1)
}));

// Ícones: quadro 0 recortado e centralizado num quadrado (96 px para a bandeja/Linux, 256 px para o Windows)
function makeIcon(size, file) {
  const icon = new PNG({ width: size, height: size });
  const [bx, by, bw, bh] = frames[0];
  const s = Math.min(size / bw, size / bh) * 0.96;
  const ox = Math.floor((size - bw * s) / 2), oy = Math.floor((size - bh * s) / 2);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const sx = Math.floor((x - ox) / s), sy = Math.floor((y - oy) / s);
      if (x < ox || y < oy || sx < 0 || sy < 0 || sx >= bw || sy >= bh) continue;
      const so = ((by + sy) * OW + bx + sx) * 4;
      od.copy(icon.data, (y * size + x) * 4, so, so + 4);
    }
  }
  fs.writeFileSync(file, PNG.sync.write(icon));
}
makeIcon(96, ICON);
makeIcon(256, path.join(ROOT, 'assets/icon-256.png'));

console.log(`OK: ${COLS * ROWS} células (${COLS}x${ROWS}), ${empty.length} vazias${empty.length ? ' (' + empty.join(',') + ')' : ''}, ${defringed} pixels de borda corrigidos.`);
console.log(`-> ${path.relative(ROOT, OUT)}, ${path.relative(ROOT, META)}, ${path.relative(ROOT, ICON)}`);

// Viewer de debug: grade numerada de todos os quadros, tocador de animações/sequências
// e os sinais do context-watcher em tempo real.
(async function () {
  'use strict';
  const api = window.clippy;
  const S = window.Spritesheet;
  const $ = (id) => document.getElementById(id);
  let init = await api.init();
  const meta = init.meta;
  const empty = new Set(meta.emptyFrames || []);
  let anims = S.loadAnimations(init.animations, meta.emptyFrames);
  const img = new Image();
  img.src = init.sheetUrl;
  await img.decode();

  // ---------- grade ----------
  const grid = $('grid');
  const cells = [];
  function buildGrid() {
    const z = Number($('gridZoom').value);
    const w = Math.round(S.FRAME_W * z), h = Math.round(S.FRAME_H * z);
    grid.innerHTML = '';
    grid.style.gridTemplateColumns = `repeat(${S.COLS}, ${w + 2}px)`; // mesmas linhas da folha
    cells.length = 0;
    for (let i = 0; i < S.FRAME_COUNT; i++) {
      const d = document.createElement('div');
      d.className = 'cell bg-' + $('bg').value + (empty.has(i) ? ' empty' : '');
      d.title = `quadro ${i} — linha ${Math.floor(i / S.COLS) + 1}, coluna ${(i % S.COLS) + 1}`;
      const c = document.createElement('canvas');
      c.width = w; c.height = h;
      const cx = c.getContext('2d'); cx.imageSmoothingEnabled = false;
      const r = S.frameRect(i);
      cx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, w, h);
      const s = document.createElement('span');
      s.textContent = i;
      d.append(c, s);
      d.addEventListener('click', () => { addToSeq(i); show(i); });
      grid.append(d);
      cells.push(d);
    }
  }

  // ---------- preview ----------
  const pv = $('preview');
  const pctx = pv.getContext('2d');
  pctx.imageSmoothingEnabled = false;
  let curCell = -1;
  function show(i) {
    const r = S.frameRect(i);
    pctx.clearRect(0, 0, pv.width, pv.height);
    pctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, pv.width, pv.height);
    $('frameInfo').textContent = `quadro ${i}  (linha ${Math.floor(i / S.COLS) + 1}, coluna ${(i % S.COLS) + 1})`;
    if (curCell >= 0 && cells[curCell]) cells[curCell].classList.remove('current');
    curCell = i;
    if (cells[i]) cells[i].classList.add('current');
  }
  let player = new window.Player(anims, show);

  // ---------- lista de animações ----------
  function fillList() {
    const sel = $('animList');
    const prev = sel.value;
    sel.innerHTML = '';
    for (const [name, a] of Object.entries(anims)) {
      const o = document.createElement('option');
      o.value = name;
      o.textContent = `${name}  [${a.tags.join(', ')}]  ${a.frames.length}q`;
      sel.append(o);
    }
    if (prev && anims[prev]) sel.value = prev;
  }
  function highlight(name) {
    cells.forEach((c) => c.classList.remove('in-anim'));
    const a = anims[name];
    if (!a) return;
    a.frames.forEach((f) => cells[f.i] && cells[f.i].classList.add('in-anim'));
    const fr = a.frames.map((f) => f.i);
    $('animInfo').textContent = `quadros: ${fr.join(',')}` + (a.loop ? `\nloop: posições ${a.loop.start}–${a.loop.end}` : '') + (a.hold != null ? `\nhold: posição ${a.hold}` : '');
    if (cells[fr[0]]) cells[fr[0]].scrollIntoView({ block: 'center', behavior: 'smooth' });
  }
  $('animList').addEventListener('change', (e) => highlight(e.target.value));
  $('animList').addEventListener('dblclick', () => $('playAnim').click());
  $('playAnim').addEventListener('click', () => {
    const name = $('animList').value;
    if (!name) return;
    const sus = $('sustain').checked;
    player.play(name, { sustain: sus, hold: sus, keepLast: true });
  });
  $('release').addEventListener('click', () => player.release());
  $('stop').addEventListener('click', () => player.stop());

  // ---------- sequência livre ----------
  function parseSeq(text) {
    const out = [];
    for (const part of text.split(/[\s,;]+/).filter(Boolean)) {
      const m = part.match(/^(\d+)(?:-(\d+))?(?::(\d+))?$/);
      if (!m) throw new Error('trecho inválido: ' + part);
      const a = +m[1], b = m[2] != null ? +m[2] : a, d = m[3] != null ? +m[3] : 100;
      const step = a <= b ? 1 : -1;
      for (let i = a; step > 0 ? i <= b : i >= b; i += step) out.push([i, d]);
    }
    return out;
  }
  function addToSeq(i) { $('seq').value = ($('seq').value.trim() ? $('seq').value.trim() + ', ' : '') + i; updateJson(); }
  function updateJson() {
    try { $('jsonOut').value = JSON.stringify({ frames: parseSeq($('seq').value) }); }
    catch (e) { $('jsonOut').value = e.message; }
  }
  $('seq').addEventListener('input', updateJson);
  $('clearSeq').addEventListener('click', () => { $('seq').value = ''; updateJson(); });
  $('copyJson').addEventListener('click', () => { $('jsonOut').select(); document.execCommand('copy'); status('JSON copiado'); });
  $('playSeq').addEventListener('click', () => {
    let frames;
    try { frames = parseSeq($('seq').value); } catch (e) { status(e.message); return; }
    if (!frames.length) return;
    const tmp = Object.assign({}, anims, { __seq: S.normalizeAnimation('__seq', { frames }, 100, []) });
    player.stop();
    player = new window.Player(tmp, show);
    const loop = () => player.play('__seq', { keepLast: true, onEnd: () => { if ($('seqLoop').checked) loop(); } });
    loop();
  });

  // ---------- controles gerais ----------
  function status(t) { $('status').textContent = t; setTimeout(() => { if ($('status').textContent === t) $('status').textContent = ''; }, 3000); }
  $('gridZoom').addEventListener('change', buildGrid);
  $('bg').addEventListener('change', () => {
    const v = $('bg').value;
    cells.forEach((c) => { c.className = c.className.replace(/bg-\w+/, 'bg-' + v); });
    pv.className = 'bg-' + v;
  });
  $('reload').addEventListener('click', async () => {
    try {
      init = await api.init();
      anims = S.loadAnimations(init.animations, meta.emptyFrames);
      player.stop();
      player = new window.Player(anims, show);
      fillList();
      status(`animations.json recarregado (${Object.keys(anims).length} animações)`);
    } catch (e) { status('erro: ' + e.message); }
  });

  // ---------- sinais ao vivo ----------
  const fmtMs = (ms) => (ms == null ? '—' : ms < 1000 ? `${ms} ms` : `${Math.round(ms / 1000)} s`);
  api.on('signals', (s) => {
    const w = s.window;
    const rows = [
      ['Atividade', `${s.label} (${s.activity || '—'})${s.pending ? `  → pendente: ${s.pending}` : ''}`],
      ['Janela ativa', w ? `${w.cls}${w.fs ? '  [TELA CHEIA]' : ''}\n${w.title}` : '—'],
      ['Fonte da janela', s.windowSource || '—'],
      ['Música', s.media && s.media.player ? `${s.media.status} — ${s.media.artist || '?'} — ${s.media.title || '?'} (${s.media.player})` : '—'],
      ['Teclas/min', s.inputd ? s.kpm : 'daemon ausente (modo dedução)'],
      ['Mouse/min', s.inputd ? s.mouse : '—'],
      ['Ocioso', `${fmtMs(s.idleMs)} (${s.idleSource || '—'})`],
      ['CPU', s.cpu == null ? '—' : s.cpu + ' %'],
      ['Jogo', s.game ? `gamescope: ${s.game.gamescope ? 'sim' : 'não'}, janela é jogo: ${s.game.activeIsGame ? 'sim' : 'não'}` : '—'],
      ['Digitando rápido', s.typingFast ? 'sim (balões bloqueados)' : 'não'],
      ['Humor', s.mood || '—'],
      ['Amizade', s.friendship || '—'],
      ['Onde fica', { corner: 'canto fixo', perch: 'sentado na janela ativa', roam: 'passeando' }[s.placement] || '—'],
      ['Pomodoro', s.pomodoro || '—'],
      ['Lembretes ativos', s.reminders != null ? String(s.reminders) : '—'],
      ['Bateria', s.battery ? `${s.battery.percent}%${s.battery.charging ? ' (carregando)' : ''}` : 'sem bateria / não lida'],
      ['Rede', s.online === true ? 'conectado' : s.online === false ? 'SEM INTERNET' : '—'],
      ['Eventos recentes (sem conteúdo)', (s.events || []).join('\n') || '—'],
      ['Detectores', (s.detectors || []).join(', ')],
    ];
    const t = $('signals');
    t.innerHTML = '';
    for (const [k, v] of rows) {
      const tr = document.createElement('tr');
      const a = document.createElement('td'); a.textContent = k;
      const b = document.createElement('td'); b.textContent = v; b.style.whiteSpace = 'pre-wrap';
      tr.append(a, b); t.append(tr);
    }
  });

  buildGrid();
  fillList();
  pv.className = 'bg-checker';
  show(0);
})();

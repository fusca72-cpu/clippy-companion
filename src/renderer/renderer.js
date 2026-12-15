// Renderer do Clippy: canvas, comportamento, balão (com botões e streaming), arrasto/arremesso,
// pulos entre janelas, olhar e forma da janela (click-through).
(async function () {
  'use strict';
  const api = window.clippy;
  const S = window.Spritesheet;
  const init = await api.init();
  const meta = init.meta;
  const anims = S.loadAnimations(init.animations, meta.emptyFrames);
  let L = init.layout;

  const canvas = document.getElementById('sprite');
  const ctx = canvas.getContext('2d');
  const balloon = document.getElementById('balloon');
  const balloonText = document.getElementById('balloon-text');
  const balloonChoices = document.getElementById('balloon-choices');
  const img = new Image();
  img.src = init.sheetUrl;
  await img.decode();

  // ---------- desenho ----------
  let shownFrame = -1;
  function sizeCanvas() {
    const dpr = window.devicePixelRatio || 1;
    canvas.style.left = L.spriteX + 'px';
    canvas.style.top = L.spriteY + 'px';
    canvas.style.width = L.sw + 'px';
    canvas.style.height = L.sh + 'px';
    canvas.width = Math.round(L.sw * dpr);
    canvas.height = Math.round(L.sh * dpr);
    ctx.imageSmoothingEnabled = false; // pixel art sem borrar
  }
  function draw(i) {
    if (i === shownFrame) return; // só redesenha quando o quadro muda
    shownFrame = i;
    const r = S.frameRect(i);
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, r.x, r.y, r.w, r.h, 0, 0, canvas.width, canvas.height);
    sendShape();
  }
  function redraw() { const f = shownFrame; shownFrame = -1; draw(f < 0 ? 0 : f); }

  // ---------- forma da janela (cliques nas áreas transparentes passam adiante) ----------
  let lastShape = '';
  let hiddenSprite = false;
  function sendShape() {
    const rects = [];
    if (!hiddenSprite && shownFrame >= 0) {
      const k = L.sw / S.FRAME_W;
      for (const [x, y, w, h] of meta.shapes[shownFrame] || []) {
        rects.push([Math.floor(L.spriteX + x * k), Math.floor(L.spriteY + y * k), Math.ceil(w * k), Math.ceil(h * k)]);
      }
    }
    if (!balloon.classList.contains('hidden')) {
      const b = balloon.getBoundingClientRect();
      rects.push([Math.floor(b.left), Math.floor(b.top), Math.ceil(b.width), Math.ceil(b.height + 12)]);
    }
    const key = JSON.stringify(rects);
    if (key !== lastShape) { lastShape = key; api.send('shape', rects); }
  }

  const player = new window.Player(anims, draw);
  if (init.mood) player.weights = init.mood.tagWeights || {};

  // ---------- estado de comportamento ----------
  // mode: starting | normal | sustain | hiddenActivity | hiddenTemp | exiting | returning | flying | hopping
  const st = {
    mode: 'starting',
    reaction: init.activity.reaction || {},
    activityId: init.activity.id,
    hiddenReaction: null,
    dragging: false,
    look: null,
    lookAnim: null,
    idleTimer: null,
  };
  const busyMode = () => ['hiddenTemp', 'hiddenActivity', 'exiting', 'flying', 'hopping', 'starting', 'returning'].includes(st.mode);

  function scheduleIdle() {
    clearTimeout(st.idleTimer);
    st.idleTimer = setTimeout(idleTick, 10000 + Math.random() * 20000); // 10–30 s
  }
  function idleTick() {
    scheduleIdle();
    if (st.mode !== 'normal' || st.dragging || player.busy) return;
    let list = st.reaction.random;
    if (!list || !list.length) list = ['#idle'];
    const name = player.pickFrom(list);
    if (name) playOnce(name);
  }

  function playOnce(name, after) {
    st.lookAnim = null;
    player.play(name, { onEnd: () => { if (after) after(); else maybeLook(); } });
  }

  function applyReaction() {
    const r = st.reaction || {};
    clearTimeout(st.idleTimer);
    if (r.hideWindow) {
      st.mode = 'hiddenActivity';
      st.hiddenReaction = r;
      hideBalloon();
      player.play(r.exitAnimation || player.pickFrom(['hide', 'hideZoom']), {
        keepLast: true,
        onEnd: () => { hiddenSprite = true; sendShape(); api.send('renderer-event', { type: 'hide-window' }); },
      });
      return;
    }
    const sus = Array.isArray(r.sustain) ? player.pickFrom(r.sustain) : (r.sustain && anims[r.sustain] ? r.sustain : null);
    if (sus) {
      st.mode = 'sustain';
      st.lookAnim = null;
      player.play(sus, { sustain: true, onEnd: () => { if (st.mode === 'sustain') applyReaction(); } });
    } else {
      st.mode = 'normal';
      scheduleIdle();
      maybeLook();
    }
  }

  function onActivity(a) {
    st.activityId = a.id;
    st.reaction = a.reaction || {};
    if (['starting', 'hiddenTemp', 'exiting', 'flying', 'hopping', 'returning'].includes(st.mode)) return; // aplica depois
    if (st.mode === 'hiddenActivity') {
      if (st.reaction.hideWindow) return;
      const back = (st.hiddenReaction && st.hiddenReaction.returnAnimation) || player.pickFrom(['#entrada']);
      st.hiddenReaction = null;
      hiddenSprite = false;
      st.mode = 'returning';
      player.play(back, { onEnd: applyReaction });
      return;
    }
    if (player.busy) player.release(() => applyReaction());
    else applyReaction();
  }

  // ---------- olhar para o cursor ----------
  const LOOK_FALLBACK = {
    left: ['lookLeft'], right: ['lookRight'], up: ['lookUp'], down: ['lookDown'],
    upLeft: ['lookUpLeft', 'lookUp', 'lookLeft'], upRight: ['lookUpRight', 'lookUp', 'lookRight'],
    downLeft: ['lookDownLeft', 'lookDown', 'lookLeft'], downRight: ['lookDownRight', 'lookDown', 'lookRight'],
  };
  function lookAnimFor(dir) { return (LOOK_FALLBACK[dir] || []).find((n) => anims[n]) || null; }

  function maybeLook() {
    if (st.mode !== 'normal' || st.dragging) return;
    const want = st.look ? lookAnimFor(st.look) : null;
    if (player.busy) {
      if (st.lookAnim && st.lookAnim !== want) player.release();
      return;
    }
    st.lookAnim = null;
    if (want) {
      st.lookAnim = want;
      player.play(want, { hold: true, onEnd: () => { st.lookAnim = null; maybeLook(); } });
    }
  }

  // ---------- balão ----------
  let balloonTimer = null;
  let balloonId = null;
  function layoutBalloon() {
    balloon.style.left = '0px'; balloon.style.top = '0px'; // mede com a largura toda disponível
    const bw = balloon.offsetWidth, bh = balloon.offsetHeight;
    const left = Math.max(2, L.w - 4 - bw);
    const top = Math.max(2, L.spriteY + Math.round(L.sh * 0.08) - bh - 12);
    balloon.style.left = left + 'px';
    balloon.style.top = top + 'px';
    const tail = balloon.querySelector('.tail');
    const target = L.spriteX + L.sw * 0.4 - left;
    tail.style.left = Math.max(10, Math.min(bw - 22, target)) + 'px';
    sendShape();
  }
  function showBalloon(text, ms, choices = [], id = null) {
    balloonId = id;
    balloonText.textContent = text;
    balloonChoices.innerHTML = '';
    for (const c of choices || []) {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = c.label;
      b.addEventListener('mousedown', (e) => e.stopPropagation());
      b.addEventListener('click', (e) => { e.stopPropagation(); hideBalloon(); api.send('choice', c.action); });
      balloonChoices.append(b);
    }
    balloonChoices.classList.toggle('hidden', !(choices && choices.length));
    balloon.classList.remove('hidden', 'fading');
    balloon.style.maxWidth = (L.w - 10) + 'px';
    balloonText.style.maxHeight = Math.max(60, L.spriteY - 40 - (choices && choices.length ? 34 : 0)) + 'px';
    layoutBalloon();
    clearTimeout(balloonTimer);
    balloonTimer = setTimeout(hideBalloon, ms || Math.max(6000, 3000 + text.length * 60));
  }
  function updateBalloon(id, text, done, ms) {
    if (id !== balloonId) return;
    if (!text && done) { hideBalloon(); return; }
    balloonText.textContent = text;
    balloonText.scrollTop = balloonText.scrollHeight;
    layoutBalloon();
    if (done) { clearTimeout(balloonTimer); balloonTimer = setTimeout(hideBalloon, ms || 9000); stopThinking(); }
  }
  function hideBalloon() {
    clearTimeout(balloonTimer);
    balloonId = null;
    if (balloon.classList.contains('hidden')) return;
    balloon.classList.add('fading');
    setTimeout(() => { balloon.classList.add('hidden'); sendShape(); }, 180);
  }
  balloon.addEventListener('mousedown', (e) => {
    if (e.target.closest('button')) return;
    e.stopPropagation(); hideBalloon();
  });

  // "pensando" enquanto a IA responde
  let thinking = false;
  function startThinking(name) {
    if (st.mode !== 'normal' || st.dragging) return;
    const anim = anims[name] ? name : player.pickFrom(['#pensar']);
    if (!anim) return;
    thinking = true; st.lookAnim = null;
    player.play(anim, { sustain: true, onEnd: () => { thinking = false; maybeLook(); } });
  }
  function stopThinking() { if (thinking) { thinking = false; player.release(); } }

  // ---------- mouse: arrastar, clique, duplo clique, menu ----------
  let down = null;
  let clickTimer = null;
  let lastDragEnd = 0;
  let dropTimer = null;
  canvas.addEventListener('pointerdown', (e) => {
    if (e.button !== 0 || st.mode === 'flying') return;
    canvas.setPointerCapture(e.pointerId);
    down = { x: e.screenX, y: e.screenY, moved: false };
  });
  canvas.addEventListener('pointermove', (e) => {
    if (!down) return;
    if (!down.moved && Math.hypot(e.screenX - down.x, e.screenY - down.y) > 4) {
      down.moved = true;
      st.dragging = true;
      hideBalloon();
      api.send('drag', { phase: 'start', x: down.x, y: down.y });
      if (st.mode === 'normal' || st.mode === 'sustain') {
        st.lookAnim = null; thinking = false;
        player.play('surprised', { sustain: true }); // olhos arregalados durante o arrasto
      }
    }
    if (down.moved) api.send('drag', { phase: 'move', x: e.screenX, y: e.screenY });
  });
  canvas.addEventListener('pointerup', (e) => {
    if (!down) return;
    const wasDrag = down.moved;
    down = null;
    try { canvas.releasePointerCapture(e.pointerId); } catch { /* ignore */ }
    if (!wasDrag) return;
    api.send('drag', { phase: 'end' });
    st.dragging = false;
    lastDragEnd = performance.now();
    // o main responde com 'drop' (arremessado ou não); se não responder, segue a vida
    clearTimeout(dropTimer);
    dropTimer = setTimeout(() => onDrop({ thrown: false }), 400);
  });
  canvas.addEventListener('click', (e) => {
    if (st.dragging || e.button !== 0) return;
    if (performance.now() - lastDragEnd < 300) return; // fim de arrasto não é clique
    if (e.detail === 1) {
      clearTimeout(clickTimer);
      const sleeping = player.name === 'sleep';
      clickTimer = setTimeout(() => api.send('clicked', { sleeping }), 260);
    }
  });

  // ---------- carinho (mouse parado em cima) e cócegas (mouse balançando em cima) ----------
  // Só recebemos movimento do mouse quando ele está sobre o desenho do Clippy (forma da janela).
  let reactions = init.reactions || {};
  api.on('reactions', (r) => { reactions = r || {}; });
  const hover = { pts: [], still: null, lastPet: -Infinity, lastTickle: -Infinity, x: 0, y: 0 };
  const canReact = () => (st.mode === 'normal' || st.mode === 'sustain') && !st.dragging && !down;
  function petTimer() {
    clearTimeout(hover.still);
    if (!reactions.pet) return;
    hover.still = setTimeout(() => {
      const now = performance.now();
      if (!canReact() || now - hover.lastPet < (reactions.pet.cooldownMs || 20000)) return;
      hover.lastPet = now;
      api.send('renderer-event', { type: 'pet' });
    }, reactions.pet.holdMs || 1600);
  }
  function isTickle(pts, now) { // muitas inversões de direção horizontal em ~1,2 s
    const recent = pts.filter((p) => now - p.t <= 1200);
    let flips = 0, dir = 0, anchor = recent.length ? recent[0].x : 0;
    for (let i = 1; i < recent.length; i++) {
      const dx = recent[i].x - anchor;
      if (Math.abs(dx) < 6) continue;
      const sg = Math.sign(dx);
      if (dir && sg !== dir) flips++;
      dir = sg; anchor = recent[i].x;
    }
    return flips >= 5;
  }
  canvas.addEventListener('pointerenter', (e) => { hover.pts = []; hover.x = e.screenX; hover.y = e.screenY; petTimer(); });
  canvas.addEventListener('pointerleave', () => { clearTimeout(hover.still); hover.pts = []; });
  canvas.addEventListener('pointermove', (e) => {
    if (down) return;
    const now = performance.now();
    if (Math.hypot(e.screenX - hover.x, e.screenY - hover.y) > 5) { hover.x = e.screenX; hover.y = e.screenY; petTimer(); } // mexeu: recomeça a contar
    if (!reactions.tickle) return;
    hover.pts.push({ x: e.screenX, t: now });
    if (hover.pts.length > 60) hover.pts.shift();
    if (canReact() && now - hover.lastTickle > (reactions.tickle.cooldownMs || 8000) && isTickle(hover.pts, now)) {
      hover.lastTickle = now; hover.pts = []; hover.lastPet = now; // cócegas não viram carinho
      api.send('renderer-event', { type: 'tickle' });
    }
  });
  canvas.addEventListener('dblclick', () => {
    clearTimeout(clickTimer);
    if (st.mode !== 'normal' && st.mode !== 'sustain') return;
    api.send('dblclicked');
    randomAnimation();
  });
  window.addEventListener('contextmenu', (e) => { e.preventDefault(); api.send('menu'); });

  function randomAnimation() {
    const name = player.pickFrom(['#random']);
    if (!name) return;
    const back = st.mode === 'sustain';
    st.mode = 'normal';
    playOnce(name, () => { if (back) applyReaction(); else maybeLook(); });
  }

  // ---------- truques ----------
  const TRICKS = {
    dance: ['sideToSide', 'headphones', 'artsy', 'congratulate'],
    random: () => [player.pickFrom(['#random'])],
    bike: ['bicycle'], atom: ['atom'], read: ['reading'], telescope: ['telescope'], art: ['artsy'],
    jump: ['alert', 'surprised', 'congratulate'],
  };
  function playSeq(list, done) {
    const next = list.shift();
    if (!next || !anims[next]) { if (list.length) return playSeq(list, done); return done(); }
    player.play(next, { onEnd: () => playSeq(list, done) });
  }
  function doTrick(name) {
    if (st.mode !== 'normal' && st.mode !== 'sustain') return;
    const back = st.mode === 'sustain';
    clearTimeout(st.idleTimer);
    st.lookAnim = null;
    if (name === 'sleep' || name === 'hide') {
      const anim = name === 'sleep' ? 'sleep' : 'hidePaper';
      st.mode = 'normal';
      player.play(anim, { sustain: true, onEnd: () => { applyReaction(); } });
      setTimeout(() => { if (player.name === anim) player.release(); }, name === 'sleep' ? 25000 : 8000);
      return;
    }
    const t = TRICKS[name] || TRICKS.random;
    const list = (typeof t === 'function' ? t() : t).slice();
    st.mode = 'normal';
    playSeq(list, () => { if (back) applyReaction(); else { scheduleIdle(); maybeLook(); } });
  }

  // ---------- soltar / voar / pousar ----------
  function onDrop(m) {
    clearTimeout(dropTimer);
    if (m.thrown) { st.mode = 'flying'; return; } // continua de olhos arregalados até pousar
    if (st.mode !== 'normal' && st.mode !== 'sustain') return;
    if (m.dizzy && anims.dizzy) { player.play('dizzy', { onEnd: applyReaction }); api.send('renderer-event', { type: 'dizzy' }); return; }
    player.release(() => applyReaction());
  }
  function onLand(m) {
    st.mode = 'normal';
    const next = m.dizzy && anims.dizzy ? 'dizzy' : (anims.landed ? 'landed' : null);
    api.send('renderer-event', { type: 'landed', dizzy: !!m.dizzy });
    if (next) player.play(next, { onEnd: applyReaction });
    else applyReaction();
  }

  // ---------- pular para outro lugar (sentar em outra janela, passear) ----------
  function hopOut(style) {
    const prev = st.mode;
    if (prev === 'hiddenTemp' || prev === 'hiddenActivity' || prev === 'exiting') { api.send('renderer-event', { type: 'hop-out-done' }); return; }
    st.mode = 'hopping';
    clearTimeout(st.idleTimer);
    hideBalloon();
    const out = style === 'travel' ? player.pickFrom(['#sair']) : (anims.hideZoom ? 'hideZoom' : 'hide');
    player.play(out, { keepLast: true, onEnd: () => { hiddenSprite = true; sendShape(); api.send('renderer-event', { type: 'hop-out-done' }); } });
  }
  function hopIn(style) {
    hiddenSprite = false;
    const inn = style === 'travel' ? player.pickFrom(['#entrada']) : (anims.showZoom ? 'showZoom' : 'show');
    st.mode = 'returning';
    player.play(inn, { onEnd: applyReaction });
  }

  // ---------- mensagens do main ----------
  api.on('activity', onActivity);
  api.on('look', (m) => { st.look = m.dir; maybeLook(); });
  api.on('mood', (p) => { player.weights = (p && p.tagWeights) || {}; });
  api.on('react', (m) => {
    if (st.mode === 'normal' && !st.dragging && anims[m.animation]) {
      const go = () => playOnce(m.animation);
      if (player.busy) player.release(go); else go();
    }
  });
  api.on('say', (m) => {
    if (st.mode === 'hiddenTemp' || st.mode === 'hiddenActivity' || st.mode === 'exiting') return;
    if (!m.stream) stopThinking(); // uma resposta nova (ex.: "Abrindo…" pedido pela IA) encerra o "pensando"
    showBalloon(m.text, m.ms, m.choices, m.id || null);
    if (m.stream) { startThinking(m.animation); return; }
    // clique/menu: além do balão, uma animação de reação variada
    const anim = m.animation && anims[m.animation] ? m.animation : (m.manual ? player.pickFrom(['#clique']) : null);
    if (anim && st.mode === 'normal' && !st.dragging) {
      const go = () => playOnce(anim);
      if (player.busy) player.release(go); else go();
    }
  });
  api.on('say-update', (m) => updateBalloon(m.id, m.text, m.done, m.ms));
  api.on('layout', (nl) => { L = nl; sizeCanvas(); redraw(); if (!balloon.classList.contains('hidden')) layoutBalloon(); });
  api.on('cmd', (m) => {
    switch (m.cmd) {
      case 'animate':
        if (st.mode === 'normal' || st.mode === 'sustain') randomAnimation();
        break;
      case 'hide':
        st.mode = 'hiddenTemp';
        clearTimeout(st.idleTimer);
        hideBalloon();
        player.play(m.animation && anims[m.animation] ? m.animation : player.pickFrom(['hide', 'hideZoom']), {
          keepLast: true,
          onEnd: () => { hiddenSprite = true; sendShape(); api.send('renderer-event', { type: 'hidden-temp' }); },
        });
        break;
      case 'show':
        hiddenSprite = false;
        st.mode = 'returning';
        player.play(player.pickFrom(['#entrada']), { onEnd: applyReaction });
        break;
      case 'exit':
        st.mode = 'exiting';
        clearTimeout(st.idleTimer);
        hideBalloon();
        player.play(m.animation || player.pickFrom(['#sair']) || 'goodbyeTornado', { keepLast: true, onEnd: () => api.send('renderer-event', { type: 'exit-done' }) });
        break;
      case 'trick': doTrick(m.name); break;
      case 'drop': onDrop(m); break;
      case 'land': onLand(m); break;
      case 'hopOut': hopOut(m.style); break;
      case 'hopIn': hopIn(m.style); break;
    }
  });

  // ---------- início: animação de entrada ----------
  sizeCanvas();
  draw(823); // papel ainda minúsculo, antes da animação de entrada
  setTimeout(() => {
    player.play(player.pickFrom(['#entrada']) || 'show', { onEnd: () => { st.mode = 'normal'; applyReaction(); } });
  }, 250);
})();

// Onde o Clippy fica: canto fixo, sentado na janela ativa ou passeando; e o arremesso com física.
// Trabalha em DIP (coordenadas do Electron). A posição é a da JANELA; o sprite fica no canto
// inferior direito dela (ver layout() no main).
'use strict';
const { EventEmitter } = require('events');
const phys = require('./physics');

const MODES = ['corner', 'perch', 'roam'];

class Placement extends EventEmitter {
  constructor({ screen, getWin, layout, send, settings, cfg = {}, log = console, canMove = () => true }) {
    super();
    Object.assign(this, { screen, getWin, layout, send, settings, cfg, log, canMove });
    this.mode = MODES.includes(settings.get('placement')) ? settings.get('placement') : 'corner';
    this.samples = [];
    this.dragging = false;
    this.flight = null;
    this.perchedId = null;
    this.perchSuspended = false;
    this.lastGeom = null;
    this.hopping = null;
    this.hopTimer = null;
    this.roamTimer = null;
    this.fpsLog = [];
    this._scheduleRoam();
  }

  L() { return this.layout(this.settings.get('scale')); }
  pos() { const w = this.getWin(); const [x, y] = w ? w.getPosition() : [0, 0]; return { x, y }; }
  spriteRect(p = this.pos()) { const L = this.L(); return { x: p.x + L.spriteX, y: p.y + L.spriteY, w: L.sw, h: L.sh }; }
  workAreaAt(x, y) { return this.screen.getDisplayNearestPoint({ x: Math.round(x), y: Math.round(y) }).workArea; }
  moveTo(x, y) {
    const w = this.getWin();
    if (!w || w.isDestroyed()) return;
    if (!Number.isFinite(x) || !Number.isFinite(y)) { this.log.warn(`[posição] ignorando posição inválida ${x},${y}`); return; }
    w.setPosition(Math.round(x), Math.round(y));
  }

  setMode(mode) {
    if (!MODES.includes(mode)) return;
    this.mode = mode;
    this.settings.set('placement', mode);
    this.perchSuspended = false;
    if (mode === 'corner') this.goCorner(true);
    if (mode === 'perch' && this.lastGeom) this.onGeom(this.lastGeom, { force: true });
    this._scheduleRoam();
  }

  cornerPos() {
    const L = this.L();
    const wa = this.screen.getPrimaryDisplay().workArea;
    return { x: wa.x + wa.width - L.w - 12, y: wa.y + wa.height - L.h - 4 };
  }
  goCorner(animated) { const c = this.cornerPos(); if (animated) this.hop(c, 'jump'); else this.moveTo(c.x, c.y); this.perchedId = null; }

  // ---------- arrasto e arremesso ----------
  dragStart(x, y) {
    this.stopFlight();
    this.cancelHop();
    this.dragging = true;
    this.samples = [{ x, y, t: Date.now() }];
  }
  dragMove(x, y) {
    this.samples.push({ x, y, t: Date.now() });
    if (this.samples.length > 60) this.samples.shift();
  }
  dragEnd() {
    this.dragging = false;
    const v = phys.releaseVelocity(this.samples);
    const shake = phys.isShake(this.samples);
    const speed = Math.hypot(v.vx, v.vy);
    if (this.mode === 'perch') { this.perchSuspended = true; this.perchedId = null; } // até trocar de janela
    if (speed >= (this.cfg.throwMinSpeed || phys.DEFAULTS.throwMinSpeed)) {
      this.send('cmd', { cmd: 'drop', thrown: true });
      this.emit('thrown', { speed, shake });
      this.startFlight(v.vx, v.vy, shake);
    } else {
      this.send('cmd', { cmd: 'drop', thrown: false, dizzy: shake });
      if (shake) this.emit('shaken');
    }
    this.samples = [];
  }

  startFlight(vx, vy, dizzy = false) {
    this.stopFlight();
    const L = this.L();
    const s = this.spriteRect();
    const wa = this.workAreaAt(s.x + s.w / 2, s.y + s.h / 2);
    const bounds = { left: wa.x, top: wa.y, right: wa.x + wa.width, bottom: wa.y + wa.height };
    const st = { x: s.x, y: s.y, vx, vy };
    this.log.info(`[física] início: sprite ${JSON.stringify(s)} área ${JSON.stringify(bounds)} v=${Math.round(vx)},${Math.round(vy)}`);
    const t0 = Date.now();
    let last = t0, frames = 0;
    this.flight = { timer: null, dizzy };
    const tick = () => {
      const now = Date.now();
      const dt = Math.min(0.05, (now - last) / 1000);
      last = now;
      const r = phys.step(st, { w: s.w, h: s.h }, bounds, dt);
      Object.assign(st, r);
      this.moveTo(st.x - L.spriteX, st.y - L.spriteY);
      frames++;
      if (r.resting || now - t0 > 8000) {
        const ms = now - t0;
        this.log.info(`[física] voo: ${frames} quadros em ${ms} ms (${Math.round((frames * 1000) / Math.max(1, ms))} fps)`);
        this.stopFlight();
        this.send('cmd', { cmd: 'land', dizzy });
        this.emit('landed', { dizzy });
      }
    };
    this.flight.timer = setInterval(tick, 16);
  }
  stopFlight() { if (this.flight) { clearInterval(this.flight.timer); this.flight = null; } }
  get flying() { return !!this.flight; }

  // Cai a partir de onde está (ex.: a janela em que ele estava sentado fechou)
  fall() { if (!this.dragging && !this.flying) { this.send('cmd', { cmd: 'drop', thrown: true }); this.startFlight(0, 0); } }

  // ---------- pulo (sai com uma animação, aparece em outro lugar com outra) ----------
  hop(target, style = 'jump') {
    if (!this.canMove() || this.dragging) return;
    this.cancelHop();
    this.hopping = target;
    this.send('cmd', { cmd: 'hopOut', style });
    // segurança: se o renderer não responder, move mesmo assim
    this.hopTimer = setTimeout(() => this.hopOutDone(), 6000);
  }
  hopOutDone() {
    clearTimeout(this.hopTimer);
    if (!this.hopping) return;
    const t = this.hopping;
    this.hopping = null;
    this.moveTo(t.x, t.y);
    this.send('cmd', { cmd: 'hopIn', style: t.style || 'jump' });
  }
  cancelHop() { clearTimeout(this.hopTimer); if (this.hopping) { this.hopping = null; this.send('cmd', { cmd: 'hopIn', style: 'jump' }); } }

  // ---------- sentar na janela ativa ----------
  // g em DIP: { id, x, y, w, h, ok, fs } ou null (sem janela ativa)
  perchPos(g) {
    const L = this.L();
    const wa = this.workAreaAt(g.x + g.w / 2, g.y + 10);
    let spriteRight = g.x + g.w - (this.cfg.perchRightMargin || 150);  // à esquerda dos botões da barra de título
    let spriteLeft = Math.max(g.x + 10, spriteRight - L.sw);
    let spriteTop = g.y + (this.cfg.perchSink || 12) - L.sh;             // "sentado" afundando um pouco na barra
    if (spriteTop < wa.y) spriteTop = wa.y;                               // janela maximizada: fica no alto, por cima da barra
    spriteLeft = Math.min(Math.max(spriteLeft, wa.x), wa.x + wa.width - L.sw);
    return { x: spriteLeft - L.spriteX, y: spriteTop - L.spriteY };
  }

  onGeom(g, { force = false } = {}) {
    const prevId = this.lastGeom && this.lastGeom.id;
    this.lastGeom = g;
    if (g && g.id !== prevId) this.perchSuspended = false; // trocou de janela: volta a sentar
    if (this.mode !== 'perch' || this.perchSuspended || this.dragging || this.flying || !this.canMove()) return;
    clearTimeout(this.geomDebounce);
    if (!g || !g.ok) {
      // tela cheia / janela pequena / área de trabalho: volta pro canto (a tela cheia é tratada pela atividade)
      if (this.perchedId) { this.perchedId = null; if (!g || !g.fs) this.goCorner(true); }
      return;
    }
    const target = this.perchPos(g);
    if (this.perchedId === g.id && !force && !this.hopping) { this.moveTo(target.x, target.y); return; } // acompanha a janela
    // outra janela: espera um pouquinho (alt-tab rápido) e pula
    this.geomDebounce = setTimeout(() => {
      this.perchedId = g.id;
      if (this.hopping) { this.hopping = { ...this.perchPos(this.lastGeom || g), style: 'jump' }; return; }
      this.hop({ ...target, style: 'jump' }, 'jump');
      this.emit('perched');
    }, force ? 0 : 350);
  }

  onClosed(id) {
    if (this.mode === 'perch' && this.perchedId && this.perchedId === id) { this.perchedId = null; this.fall(); }
  }

  // ---------- passear ----------
  _scheduleRoam() {
    clearTimeout(this.roamTimer);
    if (this.mode !== 'roam') return;
    const r = this.cfg.roam || {};
    const min = r.minMs || 240000, max = r.maxMs || 600000;
    this.roamTimer = setTimeout(() => { this.roamNow(); this._scheduleRoam(); }, min + Math.random() * (max - min));
    if (this.roamTimer.unref) this.roamTimer.unref();
  }
  roamNow() {
    if (this.dragging || this.flying || !this.canMove()) return;
    const L = this.L();
    const ds = this.screen.getAllDisplays();
    const d = ds[Math.floor(Math.random() * ds.length)];
    const wa = d.workArea;
    const x = wa.x + Math.random() * Math.max(1, wa.width - L.w);
    const y = wa.y + Math.random() * Math.max(1, wa.height - L.h);
    this.emit('roam');
    this.hop({ x, y, style: 'travel' }, 'travel');
  }

  dispose() { this.stopFlight(); clearTimeout(this.roamTimer); clearTimeout(this.hopTimer); clearTimeout(this.geomDebounce); }
}

module.exports = { Placement, MODES };

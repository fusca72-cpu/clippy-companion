// Pomodoro: foco (25 min) → pausa (5 min), pausa longa a cada 4 ciclos.
// Nas transições ele pergunta no balão (botões) e, se ninguém responder, segue sozinho.
'use strict';
const { EventEmitter } = require('events');

class Pomodoro extends EventEmitter {
  constructor(cfg = {}) {
    super();
    this.cfg = Object.assign({ focusMin: 25, breakMin: 5, longBreakMin: 15, longEvery: 4, autoContinueMs: 120000 }, cfg);
    this.state = 'off';   // off | focus | awaitBreak | break | awaitFocus
    this.cycles = 0;
    this.endsAt = 0;
    this.timer = null;
  }
  get active() { return this.state !== 'off'; }
  remainingMs(now = Date.now()) { return this.endsAt ? Math.max(0, this.endsAt - now) : 0; }
  label(now = Date.now()) {
    const ms = this.remainingMs(now);
    const mm = String(Math.floor(ms / 60000)).padStart(2, '0'), ss = String(Math.floor((ms % 60000) / 1000)).padStart(2, '0');
    switch (this.state) {
      case 'focus': return `foco ${mm}:${ss}`;
      case 'break': return `pausa ${mm}:${ss}`;
      case 'awaitBreak': return 'hora da pausa';
      case 'awaitFocus': return 'pausa acabou';
      default: return 'desligado';
    }
  }
  _arm(ms, fn) { clearTimeout(this.timer); this.endsAt = Date.now() + ms; this.timer = setTimeout(fn, ms); }
  _set(state) { this.state = state; this.emit('state', state); }

  start() { this.cycles = 0; this.focus(); }
  focus() {
    this._arm(this.cfg.focusMin * 60000, () => this._focusEnd());
    this._set('focus');
    this.emit('focusStart', { min: this.cfg.focusMin });
  }
  _focusEnd() {
    this.cycles++;
    const long = this.cycles % this.cfg.longEvery === 0;
    this.pendingLong = long;
    this._set('awaitBreak');
    this.emit('focusEnd', { long, cycles: this.cycles });
    this._arm(this.cfg.autoContinueMs, () => this.startBreak()); // ninguém respondeu: pausa começa sozinha
  }
  startBreak() {
    const min = this.pendingLong ? this.cfg.longBreakMin : this.cfg.breakMin;
    this._arm(min * 60000, () => this._breakEnd());
    this._set('break');
    this.emit('breakStart', { min, long: this.pendingLong });
  }
  _breakEnd() {
    this._set('awaitFocus');
    this.emit('breakEnd');
    this.endsAt = 0;
    clearTimeout(this.timer); // espera o usuário voltar
  }
  extend(min = 5) { this._arm(min * 60000, () => this._breakEnd()); this._set('break'); }
  skip() { if (this.state === 'awaitBreak' || this.state === 'break') this.focus(); else if (this.state === 'focus') this._focusEnd(); }
  stop() { clearTimeout(this.timer); this.endsAt = 0; this._set('off'); this.emit('stopped', { cycles: this.cycles }); }
}

module.exports = { Pomodoro };

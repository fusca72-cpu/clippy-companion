// Tocador de animações. Só redesenha quando o quadro muda; parado = nenhum timer.
// - sustain: repete o trecho "loop" até release(); faz pausas para economizar CPU
// - hold: para no quadro "hold" (olhar) até release()
(function () {
  'use strict';
  class Player {
    constructor(anims, draw) {
      this.anims = anims;
      this.draw = draw;
      this.cur = null;
    }
    has(name) { return !!this.anims[name]; }
    get busy() { return !!this.cur; }
    get name() { return this.cur ? this.cur.anim.name : null; }

    play(name, opts = {}) {
      const anim = this.anims[name];
      if (!anim) { console.warn('animação inexistente:', name); return false; }
      this.stop();
      this.cur = {
        anim, pos: 0, sustain: !!opts.sustain, hold: !!opts.hold, released: false,
        waiting: false, onEnd: opts.onEnd || null, keepLast: !!opts.keepLast || anim.tags.includes('saida'),
        loopStartedAt: 0, timer: null,
      };
      this._step();
      return true;
    }

    // Sai do loop/hold e deixa a animação terminar naturalmente
    release(onEnd) {
      const c = this.cur;
      if (!c) { if (onEnd) onEnd(); return; }
      if (onEnd) c.onEnd = onEnd;
      c.released = true;
      if (c.waiting) { c.waiting = false; clearTimeout(c.timer); this._advance(true); }
    }

    // Interrompe sem callback
    stop() {
      if (this.cur) clearTimeout(this.cur.timer);
      this.cur = null;
    }

    _step() {
      const c = this.cur;
      const f = c.anim.frames[c.pos];
      this.draw(f.i);
      c.timer = setTimeout(() => this._advance(false), f.d);
    }

    _advance() {
      const c = this.cur;
      if (!c) return;
      const a = c.anim;
      if (c.hold && !c.released && a.hold != null && c.pos === a.hold) { c.waiting = true; return; }
      if (c.sustain && !c.released && a.loop && c.pos === a.loop.end) {
        const now = performance.now();
        if (!c.loopStartedAt) c.loopStartedAt = now;
        // depois de ~6 s animando, pausa 8–20 s num quadro (CPU quase zero)
        if (now - c.loopStartedAt > 6000) {
          c.waiting = true;
          c.timer = setTimeout(() => { c.waiting = false; c.loopStartedAt = performance.now(); c.pos = a.loop.start; this._step(); }, 8000 + Math.random() * 12000);
          return;
        }
        c.pos = a.loop.start;
        this._step();
        return;
      }
      c.pos++;
      if (c.pos >= a.frames.length) {
        this.cur = null;
        if (!c.keepLast) this.draw(0);
        if (c.onEnd) c.onEnd();
        return;
      }
      this._step();
    }

    // nomes de uma lista que pode conter "#tag"
    expand(list) {
      const out = [];
      for (const n of list || []) {
        if (n.startsWith('#')) {
          const t = n.slice(1);
          for (const [k, a] of Object.entries(this.anims)) if (a.tags.includes(t)) out.push(k);
        } else if (this.anims[n]) out.push(n);
      }
      return out;
    }
    // Sorteia evitando repetir as últimas animações (mais variedade).
    // Nomes repetidos na lista contam como peso maior; o humor multiplica o peso por tag (this.weights).
    pickFrom(list) {
      const names = this.expand(list);
      if (!names.length) return null;
      this.recent = this.recent || [];
      const distinct = new Set(names).size;
      const avoid = this.recent.slice(-Math.min(4, distinct - 1));
      let pool = names.filter((n) => !avoid.includes(n));
      if (!pool.length) pool = names;
      const w = this.weights || {};
      const weightOf = (n) => (this.anims[n].tags || []).reduce((acc, t) => acc * (w[t] != null ? w[t] : 1), 1);
      const ws = pool.map(weightOf);
      const total = ws.reduce((a, b) => a + b, 0);
      let r = Math.random() * total, pick = pool[pool.length - 1];
      for (let i = 0; i < pool.length; i++) { r -= ws[i]; if (r <= 0) { pick = pool[i]; break; } }
      this.recent.push(pick);
      if (this.recent.length > 8) this.recent.shift();
      return pick;
    }
  }
  window.Player = Player;
})();

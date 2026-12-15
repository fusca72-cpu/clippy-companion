// context-watcher: a cada ~2 s junta os sinais dos detectores e decide a "atividade atual".
// Detectores são plugáveis (um por arquivo em ./detectors). Para outro compositor,
// crie um detector que preencha `signals.window` e adicione-o em DETECTORS.
// Tudo fica em memória: nada de títulos/músicas/teclas é gravado em disco.
'use strict';
const { EventEmitter } = require('events');
const { classify, isTypingFast, isEditingNow } = require('./classifier');
const { KWinBridge } = require('./kwin-bridge');

// Ordem importa: janela antes de jogos; inputd antes de ocioso.
// Cada sinal (provides) vem de um único detector: o primeiro suportado na lista.
const DETECTORS = [
  require('./detectors/win-foreground'),   // Windows: janela, ocioso, digitação estimada, mídia, jogos
  require('./detectors/kde-window'),
  require('./detectors/hyprland-window'),
  require('./detectors/inputd'),
  require('./detectors/idle-screensaver'),
  require('./detectors/mpris'),
  require('./detectors/cpu'),
  require('./detectors/games'),
  // eventos (não são atividades): disparam ctx.event(nome, dados)
  require('./detectors/notifications'),
  require('./detectors/downloads'),
  require('./detectors/screenshots'),
  require('./detectors/battery'),
  require('./detectors/network'),
  require('./detectors/clipboard'),
];

class ContextWatcher extends EventEmitter {
  constructor({ config, bus, kwin, win = null, log = console, eventEnabled }) {
    super();
    this.config = config;
    this.recentEvents = [];
    this.ctx = {
      config, bus, kwin, win, log, isKDE: KWinBridge.isKDE(),
      // eventos: o main decide se cada um está ligado (contexts.json + escolhas do menu)
      eventEnabled: eventEnabled || ((name) => !!(config.events && config.events[name] && config.events[name].enabled)),
      event: (name, data = {}) => {
        this.recentEvents.unshift({ name, at: Date.now() });
        this.recentEvents.length = Math.min(this.recentEvents.length, 8);
        this.emit('event', { name, data });
      },
    };
    this.log = log;
    this.detectors = [];
    this.signals = {};
    this.current = null;
    this.pending = null;
    this.pendingSince = 0;
    this.timer = null;
    this.running = false;
    // controle de "muito tempo trabalhando" e "madrugada"
    this.activeSince = Date.now();
    this.lastNudge = {};
    this.lastTrack = '';
  }

  async start() {
    if (this.running) return;
    this.running = true;
    const taken = new Set();
    for (const d of DETECTORS) {
      try {
        if (!d.supported(this.ctx)) continue;
        // só um detector por "provides" (ex.: um único detector de janela)
        if (d.provides.some((p) => taken.has(p))) continue;
        const inst = d.create(this.ctx);
        await inst.start();
        d.provides.forEach((p) => taken.add(p));
        this.detectors.push({ name: d.name, inst });
      } catch (e) {
        this.log.warn(`[watcher] detector ${d.name} desativado: ${e.message}`);
      }
    }
    this.log.info('[watcher] detectores ativos: ' + this.detectors.map((d) => d.name).join(', '));
    const tick = async () => {
      if (!this.running) return;
      try { await this.tick(); } catch (e) { this.log.warn('[watcher] tick:', e.message); }
      if (this.running) this.timer = setTimeout(tick, this.config.tickMs || 2000);
    };
    tick();
  }

  stop() {
    this.running = false;
    clearTimeout(this.timer);
    for (const d of this.detectors) { try { d.inst.stop(); } catch { /* ignore */ } }
    this.detectors = [];
    this.current = null;
    this.signals = {};
  }

  async tick(now = Date.now()) {
    const s = { ts: now };
    for (const d of this.detectors) {
      try { await d.inst.sample(s, now); } catch (e) { s[`${d.name}Error`] = e.message; }
    }
    // sem o daemon: várias amostras seguidas com input recente num editor = digitando
    this.typingStreak = isEditingNow(s, this.config) ? (this.typingStreak || 0) + 1 : 0;
    s.typingStreak = this.typingStreak;
    this.signals = s;

    // --- histerese: só troca se o novo estado durar mais que hysteresisMs
    const cand = classify(s, this.config, now);
    const acts = this.config.activities || {};
    if (this.current === null) { this._switch(cand, now); }
    else if (cand !== this.current) {
      if (cand !== this.pending) { this.pending = cand; this.pendingSince = now; }
      const need = (acts[cand] && acts[cand].hysteresisMs) != null ? acts[cand].hysteresisMs : (this.config.hysteresisMs || 5000);
      if (now - this.pendingSince >= need) this._switch(cand, now);
    } else { this.pending = null; }

    // --- música nova
    if (s.media && s.media.playing && s.media.trackKey && s.media.trackKey !== this.lastTrack) {
      const first = !this.lastTrack;
      this.lastTrack = s.media.trackKey;
      if (!first) this.emit('song', { title: s.media.title, artist: s.media.artist });
    }

    this._nudges(s, now);
    this.emit('signals', this.publicSignals());
  }

  _switch(id, now) {
    const prev = this.current;
    this.current = id;
    this.pending = null;
    const def = (this.config.activities || {})[id] || {};
    this.emit('activity', { id, prev, label: def.label || id, reaction: def.reaction || {}, at: now });
  }

  _nudges(s, now) {
    const n = this.config.nudges || {};
    const idle = s.idleMs != null ? s.idleMs : 0;
    const lw = n.longWork;
    if (lw) {
      if (idle >= (lw.breakResetMs || 300000)) this.activeSince = now; // fez uma pausa
      else if (now - this.activeSince >= lw.activeMs && now - (this.lastNudge.longWork || 0) >= (lw.repeatMs || lw.activeMs)) {
        this.lastNudge.longWork = now;
        this.emit('nudge', { kind: 'longWork', ...lw });
      }
    }
    const ln = n.lateNight;
    if (ln && idle < 60000) {
      const h = new Date(now).getHours();
      const inside = ln.fromHour <= ln.toHour ? (h >= ln.fromHour && h < ln.toHour) : (h >= ln.fromHour || h < ln.toHour);
      if (inside && now - (this.lastNudge.lateNight || 0) >= (ln.repeatMs || 2700000)) {
        this.lastNudge.lateNight = now;
        this.emit('nudge', { kind: 'lateNight', ...ln });
      }
    }
  }

  typingFast() { return isTypingFast(this.signals, this.config); }

  activityLabel() {
    const a = this.current && (this.config.activities || {})[this.current];
    return a ? a.label : '…';
  }

  // Versão para o viewer (mostrada só na tela, nunca gravada)
  publicSignals() {
    const s = this.signals;
    return {
      activity: this.current, label: this.activityLabel(), pending: this.pending,
      window: s.window || null, windowSource: s.windowSource,
      media: s.media || null,
      kpm: s.input && s.input.available ? s.input.kpm : null,
      mouse: s.input && s.input.available ? s.input.mouse : null,
      inputd: !!(s.input && s.input.available),
      idleMs: s.idleMs, idleSource: s.idleSource,
      cpu: s.cpu ? s.cpu.percent : null,
      game: s.game || null,
      battery: s.battery || null,
      online: s.online,
      events: this.recentEvents.map((e) => `${new Date(e.at).toLocaleTimeString('pt-BR')} ${e.name}`),
      typingFast: this.typingFast(),
      detectors: this.detectors.map((d) => d.name),
    };
  }
}

module.exports = { ContextWatcher };

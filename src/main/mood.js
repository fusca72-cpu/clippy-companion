// Personalidade: humor (muda com interação, tempo ignorado, hora e atividade), amizade e cliques em excesso.
// Só contadores e nível de amizade são gravados; nada sobre o que o usuário fez.
'use strict';

const MOODS = ['feliz', 'curioso', 'entediado', 'sonolento', 'irritado'];

class Mood {
  constructor(cfg, now = Date.now()) {
    this.cfg = cfg;
    this.scores = Object.fromEntries(MOODS.map((m) => [m, 0]));
    this.lastInteraction = now;
    this.lastTick = now;
  }

  add(deltas, mult = 1) {
    for (const [m, v] of Object.entries(deltas || {})) {
      if (m in this.scores) this.scores[m] = Math.max(0, Math.min(100, this.scores[m] + v * mult));
    }
  }

  // eventos: click, dblclick, chat, choiceYes, pet, ignored... (ver personality.json → moodEvents)
  bump(event, now = Date.now()) {
    const d = (this.cfg.moodEvents || {})[event];
    if (d) this.add(d);
    if (['click', 'dblclick', 'chat', 'choice', 'drag', 'pet', 'tickle', 'joke', 'wonGame', 'lostGame', 'wake', 'trick'].includes(event)) this.lastInteraction = now;
  }

  // chamado a cada ~30 s
  tick({ now = Date.now(), activity = 'default', hour = new Date(now).getHours(), special = null } = {}) {
    const min = Math.max(0, (now - this.lastTick) / 60000);
    this.lastTick = now;
    const c = this.cfg;
    // decaimento para o neutro
    for (const m of MOODS) this.scores[m] = Math.max(0, this.scores[m] - (c.decayPerMin || 4) * min);
    // ignorado há muito tempo → entediado
    if (now - this.lastInteraction > (c.ignoredAfterMs || 1200000)) this.add({ entediado: (c.ignoredPerMin || 3) }, min);
    // horário
    for (const h of c.hours || []) {
      const inside = h.from <= h.to ? (hour >= h.from && hour < h.to) : (hour >= h.from || hour < h.to);
      if (inside) this.add(h.perMin, min);
    }
    // atividade atual
    const a = (c.activities || {})[activity];
    if (a) this.add(a, min);
    // dia especial (feriado, aniversário, sexta à tarde...)
    if (special && special.mood) this.add({ [special.mood]: 2 }, min);
  }

  current() {
    let best = 'neutro', bestV = this.cfg.threshold || 30;
    for (const m of MOODS) if (this.scores[m] >= bestV) { best = m; bestV = this.scores[m]; }
    return best;
  }

  // pesos para o sorteio de animações (tag → multiplicador) e categorias de frases extras
  profile() {
    const m = this.current();
    const p = (this.cfg.profiles || {})[m] || {};
    return { mood: m, label: p.label || m, tagWeights: p.tagWeights || {}, phraseCategories: p.phraseCategories || [], speechMult: p.speechMult || 1 };
  }
}

class Friendship {
  // state vem de settings.json: { xp, level, days, lastDay, today, todayXp }
  constructor(state, cfg) {
    this.cfg = cfg;
    this.s = Object.assign({ xp: 0, level: 0, days: 0, lastDay: '', todayXp: 0 }, state || {});
  }
  static day(now) { const d = new Date(now); return `${d.getFullYear()}-${d.getMonth() + 1}-${d.getDate()}`; }
  levelFor(xp) {
    const t = this.cfg.levels || [0, 50, 150, 350, 700, 1200];
    let lv = 0;
    for (let i = 0; i < t.length; i++) if (xp >= t[i]) lv = i;
    return lv;
  }
  // retorna { levelUp, firstToday }
  add(kind, now = Date.now()) {
    const today = Friendship.day(now);
    let firstToday = false;
    if (this.s.lastDay !== today) {
      firstToday = true;
      this.s.lastDay = today;
      this.s.days++;
      this.s.todayXp = 0;
      this.s.xp += (this.cfg.xp && this.cfg.xp.day) || 5;
    }
    const gain = (this.cfg.xp && this.cfg.xp[kind]) || 0;
    const cap = this.cfg.dailyCap || 60;
    const g = Math.max(0, Math.min(gain, cap - this.s.todayXp));
    this.s.xp += g; this.s.todayXp += g;
    const lv = this.levelFor(this.s.xp);
    const levelUp = lv > this.s.level;
    this.s.level = lv;
    return { levelUp, firstToday, level: lv };
  }
  get level() { return this.s.level; }
  state() { return { ...this.s }; }
}

// Cliques em excesso: 3 em 5 s reclama, 6 vai embora
class ClickSpam {
  constructor(cfg) { this.cfg = Object.assign({ windowMs: 5000, complainAt: 3, leaveAt: 6 }, cfg || {}); this.t = []; this.complained = false; }
  record(now = Date.now()) {
    this.t = this.t.filter((x) => now - x <= this.cfg.windowMs);
    this.t.push(now);
    if (this.t.length >= this.cfg.leaveAt) { this.t = []; this.complained = false; return 'leave'; }
    if (this.t.length >= this.cfg.complainAt && !this.complained) { this.complained = true; return 'complain'; }
    if (this.t.length === 1) this.complained = false;
    return 'ok';
  }
}

module.exports = { Mood, Friendship, ClickSpam, MOODS };

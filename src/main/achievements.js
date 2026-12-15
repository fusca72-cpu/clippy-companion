// Estatísticas (só contadores) e conquistas.
// Grava apenas números e ids de conquistas em settings.json; nunca o que foi digitado, títulos ou músicas.
'use strict';

class Achievements {
  // defs = config/achievements.json; state = { stats: {}, unlocked: { id: 'AAAA-MM-DD' } }
  constructor(defs, state, onUnlock = () => {}) {
    this.defs = (defs && defs.list) || [];
    this.stats = Object.assign({}, state && state.stats);
    this.unlocked = Object.assign({}, state && state.unlocked);
    this.onUnlock = onUnlock;
  }

  // incrementa um contador e verifica conquistas; devolve as conquistas novas
  add(stat, n = 1, now = new Date()) {
    this.stats[stat] = (this.stats[stat] || 0) + n;
    return this.check(now);
  }
  // define o máximo (ex.: maior sequência de dias)
  max(stat, v, now = new Date()) {
    if (v > (this.stats[stat] || 0)) this.stats[stat] = v;
    return this.check(now);
  }
  // conquista especial, disparada diretamente (ex.: "madrugador")
  trigger(id, now = new Date()) {
    const d = this.defs.find((x) => x.id === id);
    if (!d || this.unlocked[id]) return [];
    return this._unlock([d], now);
  }

  check(now = new Date()) {
    const fresh = this.defs.filter((d) => d.stat && !this.unlocked[d.id] && (this.stats[d.stat] || 0) >= d.min);
    return this._unlock(fresh, now);
  }

  _unlock(list, now) {
    const day = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
    for (const d of list) { this.unlocked[d.id] = day; this.onUnlock(d); }
    return list;
  }

  get count() { return Object.keys(this.unlocked).length; }
  get total() { return this.defs.length; }
  // lista para o menu: desbloqueadas com nome; as outras como "???" (ou com dica, se 'hint')
  listing() {
    return this.defs.map((d) => ({ id: d.id, done: !!this.unlocked[d.id], name: d.name, desc: d.desc, hint: d.hint, when: this.unlocked[d.id] }));
  }
  state() { return { stats: { ...this.stats }, unlocked: { ...this.unlocked } }; }
}

// Sequência de dias seguidos (para a conquista de "fiel escudeiro")
function updateStreak(st, today, yesterday) {
  const s = Object.assign({ last: '', streak: 0 }, st);
  if (s.last === today) return s;
  s.streak = s.last === yesterday ? s.streak + 1 : 1;
  s.last = today;
  return s;
}

module.exports = { Achievements, updateStreak };

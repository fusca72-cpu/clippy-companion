// Diretor: decide QUANDO e O QUE o Clippy fala.
//  - no máximo 1 balão automático a cada speech.minIntervalMs (5 min); eventos "urgent" passam
//  - nunca enquanto o usuário digita rápido, nem durante o foco do pomodoro
//  - modo silencioso bloqueia falas automáticas (clique/menu/caixa de pergunta ainda falam)
//  - respeita "Não mostrar de novo" (categorias silenciadas), humor e nível de amizade
'use strict';

class Director {
  constructor({ phrases, contexts, watcher, send, settings, log = console, getMood = () => null, getFriendship = () => 0 }) {
    Object.assign(this, { phrases, contexts, watcher, send, settings, log, getMood, getFriendship });
    this.lastSpeech = 0;
    this.lastByCat = {};
    this.lastEventAt = {};
    this.tipIndex = {};
    this.quiet = false; // pomodoro em foco
    this.activity = { id: 'default', reaction: (contexts.activities.default || {}).reaction || {} };
    const every = (contexts.speech && contexts.speech.checkEveryMs) || 60000;
    this.timer = setInterval(() => this._periodic(), every);
  }

  dispose() { clearInterval(this.timer); }

  muted() { return new Set(this.settings.get('muted') || []); }
  isMuted(cat) { return this.muted().has(cat); }
  mute(cat) { const m = this.muted(); m.add(cat); this.settings.set('muted', [...m]); }
  unmuteAll() { this.settings.set('muted', []); }

  // Escolhe uma frase (texto ou objeto) da categoria, respeitando amizade e humor
  pickEntry(cat) {
    const list = this.phrases[cat];
    if (!Array.isArray(list) || !list.length) return null;
    const level = this.getFriendship();
    const mood = this.getMood();
    const pool = list
      .map((e, i) => ({ e: typeof e === 'string' ? { text: e } : e, i }))
      .filter(({ e }) => (e.minFriendship || 0) <= level && (!e.mood || e.mood === mood));
    if (!pool.length) return null;
    let k = Math.floor(Math.random() * pool.length);
    if (pool.length > 1 && pool[k].i === this.lastByCat[cat]) k = (k + 1) % pool.length;
    this.lastByCat[cat] = pool[k].i;
    return pool[k].e;
  }

  fill(text, vars = {}) { return String(text).replace(/\{(\w+)\}/g, (_, k) => (vars[k] != null && vars[k] !== '' ? vars[k] : '…')); }

  canAutoSpeak({ urgent = false } = {}) {
    if (this.settings.get('silent')) return false;
    if (urgent) return true;
    if (this.quiet) return false;
    const min = (this.contexts.speech && this.contexts.speech.minIntervalMs) || 300000;
    if (Date.now() - this.lastSpeech < min) return false;
    if (this.watcher && this.watcher.running && this.watcher.typingFast()) return false;
    return true;
  }

  // Fala. manual = o usuário pediu (clique, menu, caixa de pergunta): sem limites.
  say(cat, { vars, manual = false, urgent = false, animation, choices, ms } = {}) {
    if (!manual && this.isMuted(cat)) return false;
    if (!manual && !this.canAutoSpeak({ urgent })) return false;
    const entry = this.pickEntry(cat);
    if (!entry) return false;
    this.lastSpeech = Date.now();
    this.sayText(this.fill(entry.text, vars), {
      animation, manual: manual || urgent,
      choices: choices || (entry.choices || []).map((c) => ({ label: c.label, action: this.fill(c.action, vars) })),
      ms,
    });
    return true;
  }

  // Texto pronto (respostas do chat, resultados de ferramentas)
  sayText(text, { animation, manual = true, choices = [], ms, stream = false, id } = {}) {
    const base = (this.contexts.speech && this.contexts.speech.balloonMs) || 9000;
    this.send('say', { text, animation, manual, choices, stream, id, ms: ms || (choices.length ? Math.max(base * 2, 20000) : base) });
  }

  tip(theme) {
    const cat = `tips_${theme}`;
    const list = this.phrases[cat] || this.phrases.tips_default || [];
    if (!list.length) return;
    const i = (this.tipIndex[theme] || 0) % list.length;
    this.tipIndex[theme] = i + 1;
    const t = typeof list[i] === 'string' ? list[i] : list[i].text;
    this.sayText(t, { choices: [{ label: 'Próxima dica', action: `tips:${theme}` }, { label: 'Fechar', action: 'dismiss' }] });
  }

  onActivity(a, contextual) {
    this.activity = a;
    if (!contextual) return;
    const prevDef = a.prev && this.contexts.activities[a.prev];
    if (prevDef && prevDef.onLeave) {
      setTimeout(() => this.say(prevDef.onLeave.phrases, { animation: prevDef.onLeave.animation }), 1200);
    }
  }

  onSong(song, contextual) {
    if (!contextual || this.activity.id !== 'music') return;
    const ch = this.activity.reaction.songPhraseChance || 0;
    if (Math.random() < ch) this.say('song', { vars: song });
  }

  onNudge(n, contextual) {
    if (!contextual) return;
    this.say(n.phrases || n.kind, { animation: n.animation });
  }

  // Eventos (notificação, download, bateria...). Devolve true se reagiu.
  onEvent(name, data = {}, { assistantOn = false } = {}) {
    const evs = this.contexts.events || {};
    const key = evs[name] ? name : 'custom';
    const cfg = evs[key];
    if (!cfg) return false; // (ligado/desligado é decidido antes, pelo main/detectores)
    const now = Date.now();
    if (now - (this.lastEventAt[name] || 0) < (cfg && cfg.cooldownMs || 60000)) return false;
    this.lastEventAt[name] = now;
    let cat = cfg.phrases;
    if (name === 'clipboardError' && !assistantOn) cat = 'ev_clipboardError_nochat';
    const vars = { name: data.text || data.event || data.app || name };
    const spoke = Math.random() < (cfg.chance != null ? cfg.chance : 0.5)
      && this.say(cat, { vars, urgent: !!cfg.urgent, animation: cfg.animation });
    if (!spoke && cfg.animation && !this.quiet) this.send('react', { animation: cfg.animation }); // reage sem falar
    return true;
  }

  _periodic() {
    const r = (this.activity && this.activity.reaction) || {};
    const prof = this.getMoodProfile ? this.getMoodProfile() : null;
    const mult = (prof && prof.speechMult) || 1;
    const chance = Math.min(1, (r.phraseChance || 0) * mult);
    if (!(Math.random() < chance)) return;
    // às vezes fala algo do humor em vez da atividade
    const moodCats = (prof && prof.phraseCategories) || [];
    const cat = moodCats.length && Math.random() < 0.3 ? moodCats[Math.floor(Math.random() * moodCats.length)] : r.phrases;
    if (cat) this.say(cat);
  }
}

module.exports = { Director };

// Classificador puro: (sinais, config) -> id da atividade candidata.
// Sem efeitos colaterais, fácil de testar (npm test).
'use strict';

function lower(s) { return (s || '').toString().toLowerCase(); }

// Uma janela bate com um grupo de apps se resourceClass/resourceName contém
// algum item de "classes", ou o título contém alguma "titleKeywords".
function windowMatches(win, group) {
  if (!win || !group) return false;
  const id = `${lower(win.cls)} ${lower(win.name)}`;
  if ((group.classes || []).some((c) => c && id.includes(lower(c)))) return true;
  const title = lower(win.title);
  if (title && (group.titleKeywords || []).some((k) => k && title.includes(lower(k)))) return true;
  return false;
}

function appMatches(spec, signals, cfg) {
  const names = Array.isArray(spec) ? spec : [spec];
  return names.some((n) => {
    const group = typeof n === 'string' ? (cfg.apps || {})[n] : n;
    return windowMatches(signals.window, group);
  });
}

function isGame(signals, cfg) {
  if (signals.game && (signals.game.activeIsGame || signals.game.gamescope)) return true;
  return appMatches('games', signals, cfg);
}

// Avalia um bloco de condições "when" (todas precisam ser verdadeiras).
function evalWhen(when, signals, cfg, now) {
  if (!when) return true;
  for (const [k, v] of Object.entries(when)) {
    switch (k) {
      case 'app': if (!appMatches(v, signals, cfg)) return false; break;
      case 'notApp': if (appMatches(v, signals, cfg)) return false; break;
      case 'fullscreen': if (!!(signals.window && signals.window.fs) !== !!v) return false; break;
      case 'mediaPlaying': if (!!(signals.media && signals.media.playing) !== !!v) return false; break;
      case 'game': if (isGame(signals, cfg) !== !!v) return false; break;
      case 'idleMinMs': if (!(signals.idleMs != null && signals.idleMs >= v)) return false; break;
      case 'idleMaxMs': if (!(signals.idleMs == null || signals.idleMs <= v)) return false; break;
      case 'cpuMinPercent': {
        const need = when.cpuSustainMs || 0;
        if (!(signals.cpu && signals.cpu.percent >= v)) return false;
        if (need && !(signals.cpu.highSince && now - signals.cpu.highSince >= need)) return false;
        // highSince é calculado pelo detector com o limiar do config
        break;
      }
      case 'cpuSustainMs': break; // usado junto com cpuMinPercent
      case 'minKpm': {
        if (signals.input && signals.input.available) { if (signals.input.kpm < v) return false; }
        else if (when.fallbackActiveMs != null) {
          // Sem o daemon: dedução "editor em foco + não ocioso"
          if (!(signals.idleMs != null && signals.idleMs <= when.fallbackActiveMs)) return false;
        }
        break;
      }
      case 'maxKpm': if (signals.input && signals.input.available && signals.input.kpm > v) return false; break;
      case 'fallbackActiveMs': break;
      case 'hours': {
        const h = new Date(now).getHours();
        const [from, to] = v;
        const inside = from <= to ? (h >= from && h < to) : (h >= from || h < to);
        if (!inside) return false;
        break;
      }
      case 'anyOf': if (!v.some((sub) => evalWhen(sub, signals, cfg, now))) return false; break;
      default:
        if (!k.startsWith('_')) throw new Error(`condição desconhecida em contexts.json: ${k}`);
    }
  }
  return true;
}

function classify(signals, cfg, now = Date.now()) {
  const acts = cfg.activities || {};
  const order = cfg.priority || Object.keys(acts);
  for (const id of order) {
    const a = acts[id];
    if (a && evalWhen(a.when, signals, cfg, now)) return id;
  }
  return 'default';
}

// Está digitando rápido? (bloqueia balões automáticos)
function isTypingFast(signals, cfg) {
  const limit = (cfg.speech && cfg.speech.fastTypingKpm) || 150;
  if (signals.input && signals.input.available) return signals.input.kpm >= limit;
  // Sem daemon: editor em foco e input contínuo (ver typingStreak no watcher)
  return isEditingNow(signals, cfg) && (signals.typingStreak || 0) >= 3;
}

// Editor em foco e houve input há menos de 1,5 s
function isEditingNow(signals, cfg) {
  return appMatches(['writing', 'coding'], signals, cfg) && signals.idleMs != null && signals.idleMs < 1500;
}

module.exports = { classify, evalWhen, windowMatches, appMatches, isGame, isTypingFast, isEditingNow };

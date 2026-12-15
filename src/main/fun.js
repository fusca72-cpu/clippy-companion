// Diversão sem IA e sem rede: dado, moeda, sorteios, escolhas, senha, pedra-papel-tesoura,
// jogo de adivinhar o número, contagens regressivas e transformações de texto.
// Tudo puro (recebe rand/now) para ser testável.
'use strict';
const crypto = require('crypto');
const { easter } = require('./calendar');

const rnd = (rand, min, max) => min + Math.floor(rand() * (max - min + 1)); // inteiro em [min, max]
const norm = (s) => String(s || '').toLowerCase().normalize('NFD').replace(/[̀-ͯ]/g, '').trim();

const NUM_WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, quatro: 4, cinco: 5, seis: 6, sete: 7, oito: 8, nove: 9, dez: 10 };
const toInt = (w) => (w == null ? null : /^\d+$/.test(w) ? parseInt(w, 10) : NUM_WORDS[norm(w)] || null);

// ---------- moeda ----------
function coin(rand = Math.random) { return rand() < 0.5 ? 'cara' : 'coroa'; }
const isCoin = (t) => /^((joga|jogar|lanca|lancar|tira|tirar)\s+(uma\s+)?moeda|cara\s+ou\s+coroa|moeda)\s*[?!.]*$/.test(norm(t));

// ---------- dados: "rola um dado", "d20", "2d6+3", "rola 3 dados", "dado de 12 lados" ----------
function parseDice(text) {
  const t = norm(text);
  let m = t.match(/^(?:(?:rola(?:r)?|joga(?:r)?|lanca(?:r)?)\s+(?:um\s+|uma\s+|o\s+)?)?(\d+)?\s*d\s*(\d+)\s*(?:([+-])\s*(\d+))?$/);
  if (m) {
    const n = m[1] ? parseInt(m[1], 10) : 1, sides = parseInt(m[2], 10);
    const mod = m[3] ? (m[3] === '-' ? -1 : 1) * parseInt(m[4], 10) : 0;
    return valid({ n, sides, mod });
  }
  m = t.match(/^(?:rola(?:r)?|joga(?:r)?|lanca(?:r)?)\s+(?:o\s+|um\s+|uns\s+)?(\w+)?\s*dados?(?:\s+de\s+(\d+)(?:\s+lados|\s+faces)?)?$/);
  if (m) {
    const n = m[1] ? toInt(m[1]) : 1;
    if (m[1] && n == null) return null;
    return valid({ n: n || 1, sides: m[2] ? parseInt(m[2], 10) : 6, mod: 0 });
  }
  if (/^dados?(\s+de\s+(\d+)\s+(lados|faces))?$/.test(t)) {
    const s = t.match(/de\s+(\d+)/);
    return valid({ n: 1, sides: s ? parseInt(s[1], 10) : 6, mod: 0 });
  }
  return null;
  function valid(d) { return d.n >= 1 && d.n <= 20 && d.sides >= 2 && d.sides <= 1000 ? d : null; }
}
function rollDice({ n, sides, mod = 0 }, rand = Math.random) {
  const rolls = Array.from({ length: n }, () => rnd(rand, 1, sides));
  return { rolls, total: rolls.reduce((a, b) => a + b, 0) + mod, mod, sides, n };
}
function describeRoll(r) {
  const name = `${r.n > 1 ? r.n : ''}d${r.sides}${r.mod ? (r.mod > 0 ? '+' : '') + r.mod : ''}`;
  if (r.n === 1 && !r.mod) return `🎲 ${name}: ${r.total}`;
  return `🎲 ${name}: ${r.rolls.join(' + ')}${r.mod ? ` ${r.mod > 0 ? '+' : '−'} ${Math.abs(r.mod)}` : ''} = ${r.total}`;
}

// ---------- escolher: "escolhe entre pizza, sushi ou hambúrguer" ----------
function parseChoose(text) {
  const m = String(text).trim().match(/^(?:me\s+)?(?:escolh[ea]|escolher|decid[ea]|decidir|sorteia|sortear)\s*(?:pra\s+mim|para\s+mim|por\s+mim)?\s*(?:entre|:)?\s+(.+?)[.?!]*$/i);
  if (!m) return null;
  const opts = m[1].split(/\s*,\s*|\s+ou\s+|\s+e\s+(?=[^,]+$)/i).map((s) => s.replace(/^(o|a|os|as)\s+/i, '').trim()).filter(Boolean);
  return opts.length >= 2 && opts.length <= 20 ? opts : null;
}
const choose = (opts, rand = Math.random) => opts[Math.floor(rand() * opts.length)];

// ---------- número aleatório: "sorteia um número de 1 a 60", "número aleatório" ----------
function parseRandomNumber(text) {
  const t = norm(text);
  if (!/^(sorteia(r)?|gera(r)?|escolhe(r)?|me\s+da|me\s+de)?\s*(um\s+)?numero(\s+aleatorio)?\b/.test(t) && !/^numero aleatorio/.test(t)) return null;
  const m = t.match(/(?:de|entre)\s+(-?\d+)\s+(?:a|e|ate)\s+(-?\d+)/);
  let min = 1, max = 100;
  if (m) { min = parseInt(m[1], 10); max = parseInt(m[2], 10); if (min > max) [min, max] = [max, min]; }
  else if (!/^(sorteia|gera|escolhe|me da|me de|numero aleatorio|um numero aleatorio)/.test(t)) return null;
  return { min, max };
}

// ---------- senha forte (crypto, nunca Math.random) ----------
function password(len = 16) {
  const sets = ['ABCDEFGHJKLMNPQRSTUVWXYZ', 'abcdefghijkmnpqrstuvwxyz', '23456789', '!@#$%&*-_=+?'];
  const all = sets.join('');
  len = Math.max(8, Math.min(64, len | 0));
  const out = sets.map((s) => s[crypto.randomInt(s.length)]); // pelo menos um de cada
  while (out.length < len) out.push(all[crypto.randomInt(all.length)]);
  for (let i = out.length - 1; i > 0; i--) { const j = crypto.randomInt(i + 1); [out[i], out[j]] = [out[j], out[i]]; }
  return out.join('');
}
function parsePassword(text) {
  const t = norm(text);
  if (!/^(gera(r)?|cria(r)?|me\s+da|inventa(r)?)?\s*(uma\s+)?senha\b/.test(t)) return null;
  const m = t.match(/(\d+)\s*(caracteres|letras|digitos)?/);
  return { len: m ? parseInt(m[1], 10) : 16 };
}

// ---------- pedra, papel, tesoura ----------
const RPS = ['pedra', 'papel', 'tesoura'];
const RPS_EMOJI = { pedra: '✊', papel: '✋', tesoura: '✌️' };
function rps(user, rand = Math.random) {
  const u = norm(user);
  if (!RPS.includes(u)) return null;
  const me = RPS[Math.floor(rand() * 3)];
  const beats = { pedra: 'tesoura', papel: 'pedra', tesoura: 'papel' };
  const result = u === me ? 'draw' : beats[u] === me ? 'win' : 'lose'; // do ponto de vista do usuário
  return { user: u, me, result };
}

// ---------- adivinhar o número (estado só em memória) ----------
class GuessGame {
  constructor(min = 1, max = 100, rand = Math.random) { this.min = min; this.max = max; this.secret = rnd(rand, min, max); this.tries = 0; this.active = true; }
  guess(n) {
    if (!this.active) return null;
    this.tries++;
    if (n === this.secret) { this.active = false; return { res: 'correct', tries: this.tries }; }
    return { res: n < this.secret ? 'higher' : 'lower', tries: this.tries, warm: Math.abs(n - this.secret) <= Math.max(3, Math.round((this.max - this.min) * 0.05)) };
  }
}

// ---------- contagens regressivas ----------
const DAY = 86400000;
function nextDate(month, day, now) { // próxima ocorrência (hoje conta como 0 dias)
  const y = now.getFullYear();
  let d = new Date(y, month - 1, day);
  const today = new Date(y, now.getMonth(), now.getDate());
  if (d < today) d = new Date(y + 1, month - 1, day);
  return d;
}
function countdownTarget(key, now = new Date(), birthday = null) {
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  switch (key) {
    case 'natal': return { label: 'o Natal', date: nextDate(12, 25, now) };
    case 'anoNovo': return { label: 'o Ano Novo', date: new Date(now.getFullYear() + 1, 0, 1) };
    case 'fimDeSemana': {
      const wd = now.getDay();
      if (wd === 6 || wd === 0) return { label: 'o fim de semana', date: today, already: true };
      return { label: 'o fim de semana', date: new Date(today.getTime() + (6 - wd) * DAY) };
    }
    case 'sexta': {
      const wd = now.getDay();
      return { label: 'sexta-feira', date: new Date(today.getTime() + ((5 - wd + 7) % 7) * DAY) };
    }
    case 'aniversario': {
      if (!birthday) return { label: 'o seu aniversário', unknown: true };
      const [mm, dd] = birthday.split('-').map(Number);
      return { label: 'o seu aniversário', date: nextDate(mm, dd, now) };
    }
    case 'carnaval': case 'pascoa': {
      const off = key === 'carnaval' ? -47 : 0;
      let e = easter(now.getFullYear()); let d = new Date(e.getFullYear(), e.getMonth(), e.getDate() + off);
      if (d < today) { e = easter(now.getFullYear() + 1); d = new Date(e.getFullYear(), e.getMonth(), e.getDate() + off); }
      return { label: key === 'carnaval' ? 'o Carnaval' : 'a Páscoa', date: d };
    }
    case 'ferias': return null;
    default: return null;
  }
}
function parseCountdown(text) {
  const t = norm(text);
  if (!/(quanto(s\s+dias)?\s+(tempo\s+)?falta|quantos\s+dias\s+(pro|para|ate)|falta\s+muito\s+(pro|para|pra))/.test(t)) return null;
  if (/natal/.test(t)) return 'natal';
  if (/ano\s+novo|reveillon/.test(t)) return 'anoNovo';
  if (/fim\s+de\s+semana|fds|final\s+de\s+semana/.test(t)) return 'fimDeSemana';
  if (/sexta/.test(t)) return 'sexta';
  if (/aniversario|niver/.test(t)) return 'aniversario';
  if (/carnaval/.test(t)) return 'carnaval';
  if (/pascoa/.test(t)) return 'pascoa';
  return 'desconhecido';
}
function describeCountdown(tg, now = new Date()) {
  if (!tg) return null;
  if (tg.unknown) return null;
  if (tg.already) return `Já é ${tg.label.replace(/^o /, '')}! Aproveita!`;
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  const days = Math.round((tg.date - today) / DAY);
  if (days === 0) return `É hoje! Hoje é ${tg.label.replace(/^(o|a) /, '')}!`;
  if (days === 1) return `Falta só 1 dia para ${tg.label}! Amanhã!`;
  const weeks = days >= 14 ? ` (umas ${Math.round(days / 7)} semanas)` : '';
  return `Faltam ${days} dias para ${tg.label}${weeks}.`;
}

// ---------- texto da área de transferência (só lido quando pedido; nada é guardado) ----------
function textStats(s) {
  const str = String(s || '');
  const words = (str.match(/[\p{L}\p{N}][\p{L}\p{N}'’-]*/gu) || []).length;
  const lines = str ? str.split(/\r?\n/).length : 0;
  const readMin = Math.max(1, Math.round(words / 200));
  return { chars: [...str].length, words, lines, readMin };
}
function transformText(s, mode) {
  const str = String(s || '');
  switch (mode) {
    case 'maiusculas': return str.toLocaleUpperCase('pt-BR');
    case 'minusculas': return str.toLocaleLowerCase('pt-BR');
    case 'titulo': return str.toLocaleLowerCase('pt-BR').replace(/(^|[\s(\["'“-])(\p{L})/gu, (_, a, b) => a + b.toLocaleUpperCase('pt-BR'));
    case 'semAcentos': return str.normalize('NFD').replace(/[̀-ͯ]/g, '');
    case 'inverter': return [...str].reverse().join('');
    case 'espacos': return str.replace(/[ \t]+/g, ' ').replace(/ *\n */g, '\n').trim();
    default: return null;
  }
}
function parseTransform(text) {
  const t = norm(text);
  if (!/(area de transferencia|copiado|clipboard|texto)/.test(t) && !/^(maiusculas|minusculas|sem acentos|inverter texto|tirar acentos)$/.test(t)) return null;
  if (/maiuscul/.test(t)) return 'maiusculas';
  if (/minuscul/.test(t)) return 'minusculas';
  if (/titulo|capitaliz/.test(t)) return 'titulo';
  if (/acento/.test(t)) return 'semAcentos';
  if (/invert|ao contrario/.test(t)) return 'inverter';
  if (/espaco/.test(t)) return 'espacos';
  return null;
}

module.exports = {
  norm, coin, isCoin, parseDice, rollDice, describeRoll, parseChoose, choose, parseRandomNumber, rnd,
  password, parsePassword, rps, RPS, RPS_EMOJI, GuessGame, countdownTarget, parseCountdown, describeCountdown,
  textStats, transformText, parseTransform,
};

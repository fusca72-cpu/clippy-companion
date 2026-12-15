// Ferramentas rápidas: calculadora (parser próprio, sem eval), conversor de unidades e JSON.
'use strict';

// ---------- calculadora: descida recursiva ----------
// Suporta + - * / ^ %, parênteses, decimais com vírgula ou ponto, "x" como vezes,
// funções sqrt/raiz, sin, cos, tan, log, ln, abs, round, e constantes pi, e.
const FUNCS = {
  sqrt: Math.sqrt, raiz: Math.sqrt, sin: Math.sin, sen: Math.sin, cos: Math.cos, tan: Math.tan, tg: Math.tan,
  log: Math.log10, ln: Math.log, abs: Math.abs, round: Math.round, arred: Math.round, floor: Math.floor, ceil: Math.ceil,
};
const CONSTS = { pi: Math.PI, 'π': Math.PI, e: Math.E };

function tokenize(src) {
  const s = src.replace(/×|x(?=\s*[\d(])/gi, '*').replace(/÷/g, '/').replace(/\*\*/g, '^');
  const out = [];
  let i = 0;
  while (i < s.length) {
    const c = s[i];
    if (/\s/.test(c)) { i++; continue; }
    if (/[\d.,]/.test(c)) {
      let j = i; while (j < s.length && /[\d.,]/.test(s[j])) j++;
      let num = s.slice(i, j);
      // "1.234,5" (pt-BR) ou "1,5" ou "1.5"
      if (num.includes(',') && num.includes('.')) num = num.replace(/\./g, '').replace(',', '.');
      else num = num.replace(',', '.');
      if (!/^\d*\.?\d+$|^\d+\.$/.test(num)) throw new Error(`número inválido: ${s.slice(i, j)}`);
      out.push({ t: 'num', v: parseFloat(num) }); i = j; continue;
    }
    if (/[\p{L}π]/u.test(c)) {
      let j = i; while (j < s.length && /[\p{L}\d_π]/u.test(s[j])) j++;
      const w = s.slice(i, j).toLowerCase();
      if (w in FUNCS) out.push({ t: 'fn', v: w });
      else if (w in CONSTS) out.push({ t: 'num', v: CONSTS[w] });
      else throw new Error(`não conheço "${w}"`);
      i = j; continue;
    }
    if ('+-*/^%()'.includes(c)) { out.push({ t: 'op', v: c }); i++; continue; }
    throw new Error(`caractere inesperado: ${c}`);
  }
  return out;
}

function calc(src) {
  const tk = tokenize(src);
  let p = 0;
  const peek = () => tk[p], next = () => tk[p++];
  const expect = (v) => { const t = next(); if (!t || t.v !== v) throw new Error(`esperava "${v}"`); };
  function expr() { let v = term(); while (peek() && (peek().v === '+' || peek().v === '-')) { const o = next().v; const r = term(); v = o === '+' ? v + r : v - r; } return v; }
  function term() {
    let v = unary();
    while (peek() && (peek().v === '*' || peek().v === '/' || peek().v === '%' || peek().t === 'num' || peek().v === '(' || peek().t === 'fn')) {
      const t = peek();
      if (t.t === 'num' || t.v === '(' || t.t === 'fn') { v *= unary(); continue; } // multiplicação implícita: 2(3), 2pi
      const o = next().v; const r = unary();
      if (o === '*') v *= r;
      else if (o === '/') { if (r === 0) throw new Error('divisão por zero'); v /= r; }
      else v %= r;
    }
    return v;
  }
  // -2^2 = -(2^2), como na matemática
  function unary() { if (peek() && (peek().v === '-' || peek().v === '+')) { const o = next().v; const v = unary(); return o === '-' ? -v : v; } return power(); }
  function power() { const b = postfix(); if (peek() && peek().v === '^') { next(); return Math.pow(b, unary()); } return b; }
  function postfix() { let v = primary(); while (peek() && peek().v === '%' && (!tk[p + 1] || tk[p + 1].t === 'op' && tk[p + 1].v !== '(')) { next(); v /= 100; } return v; }
  function primary() {
    const t = next();
    if (!t) throw new Error('expressão incompleta');
    if (t.t === 'num') return t.v;
    if (t.t === 'fn') { const a = primary(); return FUNCS[t.v](a); }
    if (t.v === '(') { const v = expr(); expect(')'); return v; }
    throw new Error(`inesperado: ${t.v}`);
  }
  const v = expr();
  if (p < tk.length) throw new Error(`sobrou: ${tk[p].v}`);
  if (!Number.isFinite(v)) throw new Error('resultado inválido');
  return v;
}

function fmt(n) {
  if (Math.abs(n) >= 1e15 || (Math.abs(n) < 1e-6 && n !== 0)) return n.toExponential(6).replace('.', ',');
  return (Math.round(n * 1e10) / 1e10).toLocaleString('pt-BR', { maximumFractionDigits: 8 });
}

// Parece uma conta? (para a caixa de pergunta)
function looksLikeMath(s) {
  const t = s.trim().replace(/^(calc(ular|ule)?|quanto\s+[ée]|conta)\s*:?\s*/i, '').replace(/[=?]\s*$/, '');
  return /\d/.test(t) && /^[\d\s.,+\-*/^%()×÷xπ]*$|^(?:[\d\s.,+\-*/^%()×÷π]|sqrt|raiz|sin|sen|cos|tan|tg|log|ln|abs|pi)+$/i.test(t) && /[+\-*/^%×÷(]|sqrt|raiz|sin|sen|cos|tan|log|ln/i.test(t) ? t : null;
}

// ---------- unidades ----------
const UNITS = {
  // comprimento (metro)
  mm: ['len', 0.001], cm: ['len', 0.01], m: ['len', 1], km: ['len', 1000], pol: ['len', 0.0254], polegada: ['len', 0.0254], polegadas: ['len', 0.0254], in: ['len', 0.0254],
  'pé': ['len', 0.3048], 'pés': ['len', 0.3048], ft: ['len', 0.3048], jarda: ['len', 0.9144], jardas: ['len', 0.9144], yd: ['len', 0.9144], milha: ['len', 1609.344], milhas: ['len', 1609.344], mi: ['len', 1609.344],
  metro: ['len', 1], metros: ['len', 1], quilometro: ['len', 1000], 'quilômetro': ['len', 1000], 'quilômetros': ['len', 1000], quilometros: ['len', 1000], centimetros: ['len', 0.01], 'centímetros': ['len', 0.01],
  // massa (kg)
  mg: ['mass', 1e-6], g: ['mass', 0.001], grama: ['mass', 0.001], gramas: ['mass', 0.001], kg: ['mass', 1], quilo: ['mass', 1], quilos: ['mass', 1], t: ['mass', 1000], tonelada: ['mass', 1000], toneladas: ['mass', 1000],
  lb: ['mass', 0.45359237], libra: ['mass', 0.45359237], libras: ['mass', 0.45359237], oz: ['mass', 0.028349523125], 'onça': ['mass', 0.028349523125], 'onças': ['mass', 0.028349523125],
  // dados (byte)
  b: ['data', 1], byte: ['data', 1], bytes: ['data', 1], kb: ['data', 1e3], mb: ['data', 1e6], gb: ['data', 1e9], tb: ['data', 1e12],
  kib: ['data', 1024], mib: ['data', 1024 ** 2], gib: ['data', 1024 ** 3], tib: ['data', 1024 ** 4], bit: ['data', 1 / 8], bits: ['data', 1 / 8],
  // temperatura (especial)
  c: ['temp', 'C'], '°c': ['temp', 'C'], celsius: ['temp', 'C'], f: ['temp', 'F'], '°f': ['temp', 'F'], fahrenheit: ['temp', 'F'], k: ['temp', 'K'], kelvin: ['temp', 'K'],
};
const toC = { C: (v) => v, F: (v) => (v - 32) * 5 / 9, K: (v) => v - 273.15 };
const fromC = { C: (v) => v, F: (v) => v * 9 / 5 + 32, K: (v) => v + 273.15 };

// "10 km em milhas", "converter 30 c para f", "5gb em mb"
function convert(q) {
  const m = q.trim().toLowerCase().replace(/^(converter|converta|converte|quanto\s+[ée])\s+/, '')
    .match(/^(-?[\d.,]+)\s*([\p{L}°]+)\s+(?:em|para|pra|to|in)\s+([\p{L}°]+)\s*\??$/u);
  if (!m) return null;
  const v = parseFloat(m[1].replace(/\.(?=\d{3}(\D|$))/g, '').replace(',', '.'));
  const a = UNITS[m[2]], b = UNITS[m[3]];
  if (!a || !b || a[0] !== b[0] || Number.isNaN(v)) return null;
  const out = a[0] === 'temp' ? fromC[b[1]](toC[a[1]](v)) : (v * a[1]) / b[1];
  return { value: out, text: `${fmt(v)} ${m[2]} = ${fmt(out)} ${m[3]}` };
}

// ---------- JSON ----------
function formatJson(text) {
  try {
    const obj = JSON.parse(text);
    return { ok: true, text: JSON.stringify(obj, null, 2) };
  } catch (e) {
    const pos = /position (\d+)/.exec(e.message);
    let where = '';
    if (pos) {
      const i = +pos[1];
      const line = text.slice(0, i).split('\n').length;
      where = ` (linha ${line})`;
    }
    return { ok: false, error: `JSON inválido${where}: ${e.message.replace(/^.*?:\s*/, '')}` };
  }
}

module.exports = { calc, fmt, looksLikeMath, convert, formatJson, tokenize };

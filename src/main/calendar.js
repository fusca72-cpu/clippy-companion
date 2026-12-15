// Calendário: feriados nacionais do Brasil (fixos e móveis), dia da semana e datas especiais.
'use strict';

// Domingo de Páscoa (algoritmo de Meeus/Jones/Butcher, calendário gregoriano)
function easter(year) {
  const a = year % 19, b = Math.floor(year / 100), c = year % 100;
  const d = Math.floor(b / 4), e = b % 4, f = Math.floor((b + 8) / 25), g = Math.floor((b - f + 1) / 3);
  const h = (19 * a + b - d - g + 15) % 30, i = Math.floor(c / 4), k = c % 4;
  const l = (32 + 2 * e + 2 * i - h - k) % 7, m = Math.floor((a + 11 * h + 22 * l) / 451);
  const month = Math.floor((h + l - 7 * m + 114) / 31), day = ((h + l - 7 * m + 114) % 31) + 1;
  return new Date(year, month - 1, day);
}

const pad = (n) => String(n).padStart(2, '0');
const mmdd = (d) => `${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const ymd = (d) => `${d.getFullYear()}-${mmdd(d)}`;
const addDays = (d, n) => new Date(d.getFullYear(), d.getMonth(), d.getDate() + n);

// cfg = config/calendar.json
function holidaysOf(year, cfg) {
  const out = [];
  for (const h of cfg.fixed || []) out.push({ ...h, date: `${year}-${h.date}` });
  const e = easter(year);
  for (const h of cfg.easterBased || []) out.push({ ...h, date: ymd(addDays(e, h.offset)) });
  return out;
}

function holidayOn(date, cfg) {
  const key = ymd(date);
  return holidaysOf(date.getFullYear(), cfg).find((h) => h.date === key) || null;
}

// Momento especial agora (feriado, aniversário, dia da semana)
function specialNow(date, cfg, birthday) {
  const hol = holidayOn(date, cfg);
  if (hol) return { kind: 'holiday', id: hol.id, name: hol.name, phrases: hol.phrases || 'holiday', mood: hol.mood };
  if (birthday && mmdd(date) === birthday) return { kind: 'birthday', id: 'birthday', phrases: 'birthday', mood: 'feliz' };
  const h = date.getHours(), wd = date.getDay();
  for (const w of cfg.weekday || []) {
    if (w.day === wd && h >= w.fromHour && h < w.toHour) return { kind: 'weekday', id: w.id, phrases: w.phrases, mood: w.mood };
  }
  return null;
}

function partOfDay(date) {
  const h = date.getHours();
  if (h < 5) return 'madrugada';
  if (h < 12) return 'manha';
  if (h < 18) return 'tarde';
  return 'noite';
}

module.exports = { easter, holidaysOf, holidayOn, specialNow, partOfDay, ymd, mmdd };

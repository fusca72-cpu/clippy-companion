// Lembretes em português ("me lembra em 20 min de tirar o bolo", "amanhã às 9h ligar pro João").
// Parser local, sem IA. O texto do lembrete é gravado (porque o usuário pediu) em settings.json.
'use strict';

const UNIT = (u) => {
  u = u.toLowerCase();
  if (/^(s|seg|segs|segundos?)$/.test(u)) return 1000;
  if (/^(m|min|mins|minutos?)$/.test(u)) return 60000;
  if (/^(h|hr|hrs|horas?)$/.test(u)) return 3600000;
  return 0;
};
const NUM_WORDS = { um: 1, uma: 1, dois: 2, duas: 2, tres: 3, 'três': 3, quatro: 4, cinco: 5, dez: 10, quinze: 15, vinte: 20, trinta: 30, quarenta: 40 };

function cleanText(t) {
  return t.replace(/\s+/g, ' ').trim()
    .replace(/^[,.:;-]+\s*/, '')
    .replace(/^(de|da|do|das|dos|para|pra|pro|que|sobre)\s+/i, '')
    .replace(/[,.;:\s]+$/, '')
    .trim();
}

// Limites de palavra que entendem acentos (o \b do JS só conhece ASCII)
const B = '(?<![\\p{L}\\p{N}])', E = '(?![\\p{L}\\p{N}])';
const re = (src, flags = 'iu') => new RegExp(src.replace(/<B>/g, B).replace(/<E>/g, E), flags);

const RX = {
  prefix: re('^\\s*(?:me\\s+)?(?:lembr(?:a|e|ar|ete)(?:-me)?|avis(?:a|e)(?:-me)?)<E>\\s*(?:que\\s+)?'),
  halfHour: re('<B>(?:em|daqui\\s+a|daqui|dentro\\s+de)\\s+meia\\s+hora<E>'),
  rel: re('<B>(?:(em|daqui\\s+a|daqui|dentro\\s+de)\\s+)?(\\d+(?:[.,]\\d+)?|um|uma|dois|duas|tr[eê]s|quatro|cinco|dez|quinze|vinte|trinta|quarenta)\\s*(segundos?|segs?|s|minutos?|mins?|m|horas?|hrs?|h)<E>'),
  dayAfter: re('<B>depois\\s+de\\s+amanh[ãa]<E>'),
  tomorrow: re('<B>amanh[ãa]<E>'),
  today: re('<B>hoje<E>'),
  noon: re('<B>(?:ao\\s+)?meio[\\s-]dia<E>'),
  // "às 15h", "as 9:30", "pras 8", "às 7 da noite"
  timeAt: re('<B>(?:[àa]s?|para\\s+as|pras|l[áa]\\s+pelas)\\s+(\\d{1,2})(?:[:h](\\d{2}))?\\s*(?:h|horas)?(?:\\s+da\\s+(manh[ãa]|tarde|noite))?<E>'),
  // "15h", "15h30", "13:30"
  timeBare: re('<B>(\\d{1,2})(?::(\\d{2})|h(\\d{2})?)(?:\\s+da\\s+(manh[ãa]|tarde|noite))?<E>'),
  startsWithDay: re('^\\s*(?:amanh[ãa]|hoje|depois\\s+de\\s+amanh[ãa])<E>'),
};

// Devolve { at, text } ou null se não parecer um lembrete
function parseReminder(input, now = new Date()) {
  let s = ' ' + input.trim() + ' ';
  const hadPrefix = RX.prefix.test(input);
  s = (' ' + input.trim()).replace(RX.prefix, ' ') + ' ';
  if (!hadPrefix && !RX.startsWithDay.test(input)) return null; // sem "me lembra", só se começar com dia
  let at = null;

  if (RX.halfHour.test(s)) { at = now.getTime() + 30 * 60000; s = s.replace(RX.halfHour, ' '); }
  if (at === null) {
    const m = s.match(RX.rel);
    // sem "em/daqui", "15h" é horário e não duração: só vale se não houver "às ..." nem "15h30/13:30"
    if (m && (m[1] || (hadPrefix && !RX.timeAt.test(s) && !/^\d{1,2}h\d|:/.test(m[0].trim()) && !/h$/i.test(m[3]) ))) {
      const n = NUM_WORDS[m[2].toLowerCase()] || parseFloat(m[2].replace(',', '.'));
      const u = UNIT(m[3]);
      if (n > 0 && u) { at = now.getTime() + Math.round(n * u); s = s.replace(m[0], ' '); }
    }
  }

  if (at === null) {
    let dayOff = null;
    if (RX.dayAfter.test(s)) { dayOff = 2; s = s.replace(RX.dayAfter, ' '); }
    else if (RX.tomorrow.test(s)) { dayOff = 1; s = s.replace(RX.tomorrow, ' '); }
    else if (RX.today.test(s)) { dayOff = 0; s = s.replace(RX.today, ' '); }
    let hh = null, mm = 0, period = '';
    if (RX.noon.test(s)) { hh = 12; s = s.replace(RX.noon, ' '); }
    else {
      let t = s.match(RX.timeAt);
      if (t) { hh = +t[1]; mm = +(t[2] || 0); period = t[3] || ''; }
      else if ((t = s.match(RX.timeBare))) { hh = +t[1]; mm = +(t[2] || t[3] || 0); period = t[4] || ''; }
      if (t) s = s.replace(t[0], ' ');
    }
    if (/tarde|noite/i.test(period) && hh !== null && hh < 12) hh += 12;
    if (hh !== null && hh <= 23 && mm <= 59) {
      const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + (dayOff || 0), hh, mm, 0, 0);
      if (dayOff === null && d.getTime() <= now.getTime()) d.setDate(d.getDate() + 1); // já passou: amanhã
      at = d.getTime();
    } else if (dayOff !== null) {
      at = new Date(now.getFullYear(), now.getMonth(), now.getDate() + dayOff, 9, 0, 0, 0).getTime(); // sem hora: 9h
    }
  }
  if (at === null) return null;
  return { at, text: cleanText(s) || 'Lembrete!' };
}

function describe(at, now = new Date()) {
  const d = new Date(at);
  const hm = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
  const sameDay = d.toDateString() === now.toDateString();
  const tomorrow = new Date(now.getFullYear(), now.getMonth(), now.getDate() + 1).toDateString() === d.toDateString();
  return sameDay ? `hoje às ${hm}` : tomorrow ? `amanhã às ${hm}` : `${d.getDate()}/${d.getMonth() + 1} às ${hm}`;
}

// Agenda: um único timer para o próximo lembrete (e reverifica a cada hora, por causa de suspensão do PC)
class Reminders {
  constructor({ list = [], onFire, onChange }) {
    this.list = list.filter((r) => r && r.at && r.text);
    this.onFire = onFire; this.onChange = onChange;
    this.timer = null;
    this._schedule();
  }
  add(r) {
    const item = { id: Date.now().toString(36) + Math.random().toString(36).slice(2, 6), at: r.at, text: r.text };
    this.list.push(item); this.list.sort((a, b) => a.at - b.at);
    this._changed(); return item;
  }
  cancel(id) { this.list = this.list.filter((r) => r.id !== id); this._changed(); }
  snooze(item, ms) { return this.add({ at: Date.now() + ms, text: item.text }); }
  _changed() { if (this.onChange) this.onChange(this.list.slice()); this._schedule(); }
  _schedule() {
    clearTimeout(this.timer);
    const now = Date.now();
    const due = this.list.filter((r) => r.at <= now);
    if (due.length) {
      this.list = this.list.filter((r) => r.at > now);
      if (this.onChange) this.onChange(this.list.slice());
      due.forEach((r) => this.onFire && this.onFire(r));
    }
    if (!this.list.length) return;
    const wait = Math.min(this.list[0].at - now, 3600000);
    this.timer = setTimeout(() => this._schedule(), Math.max(250, wait));
    if (this.timer.unref) this.timer.unref();
  }
  dispose() { clearTimeout(this.timer); }
}

module.exports = { parseReminder, describe, Reminders };

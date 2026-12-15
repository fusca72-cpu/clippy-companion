#!/usr/bin/env node
// Testes dos módulos da v1.2: física, humor, amizade, cliques, feriados, lembretes, calculadora, conversões.
'use strict';
const assert = require('assert');
const path = require('path');
const R = (p) => require(path.join(__dirname, '..', p));
const phys = R('src/main/physics.js');
const { Mood, Friendship, ClickSpam } = R('src/main/mood.js');
const cal = R('src/main/calendar.js');
const { parseReminder } = R('src/main/reminders.js');
const tools = R('src/main/tools.js');
const personality = R('config/personality.json');
const calendarCfg = R('config/calendar.json');

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log('ok ', name); };

// ---------- física ----------
ok('física: cai e pousa no chão', () => {
  const r = phys.simulate({ x: 100, y: 0, vx: 0, vy: 0 }, { w: 124, h: 93 }, { left: 0, top: 0, right: 1280, bottom: 760 });
  assert.ok(r.resting, 'deveria parar');
  assert.strictEqual(r.y, 760 - 93);
});
ok('física: quica nas paredes e no chão', () => {
  const r = phys.simulate({ x: 600, y: 300, vx: 3000, vy: -1500 }, { w: 124, h: 93 }, { left: 0, top: 0, right: 1280, bottom: 760 });
  assert.ok(r.bounces >= 3, `quiques: ${r.bounces}`);
  assert.ok(r.x >= 0 && r.x <= 1280 - 124);
  assert.ok(r.resting);
  assert.ok(r.steps < 2000);
});
ok('física: velocidade de soltura', () => {
  const s = [{ x: 0, y: 0, t: 0 }, { x: 10, y: 0, t: 10 }, { x: 40, y: -20, t: 40 }, { x: 100, y: -50, t: 80 }];
  const v = phys.releaseVelocity(s);
  assert.ok(Math.abs(v.vx - 1250) < 1 && Math.abs(v.vy + 625) < 1, JSON.stringify(v));
});
ok('física: sacudir', () => {
  const s = []; let t = 0;
  for (let i = 0; i < 12; i++) { s.push({ x: (i % 2) * 80, y: 0, t }); t += 60; }
  assert.strictEqual(phys.isShake(s), true);
  assert.strictEqual(phys.isShake([{ x: 0, y: 0, t: 0 }, { x: 100, y: 0, t: 100 }, { x: 200, y: 0, t: 200 }, { x: 300, y: 0, t: 300 }]), false);
});

// ---------- humor ----------
ok('humor: neutro no começo, feliz com cliques, decai com o tempo', () => {
  let t = 1e12;
  const m = new Mood(personality, t);
  assert.strictEqual(m.current(), 'neutro');
  for (let i = 0; i < 6; i++) m.bump('click', t);
  assert.strictEqual(m.current(), 'feliz');
  t += 30 * 60000; m.tick({ now: t, hour: 15 });
  assert.notStrictEqual(m.current(), 'feliz');
});
ok('humor: ignorado fica entediado; madrugada dá sono', () => {
  let t = 1e12;
  const m = new Mood(personality, t);
  for (let i = 0; i < 40; i++) { t += 60000; m.tick({ now: t, hour: 15 }); }
  assert.strictEqual(m.current(), 'entediado');
  const m2 = new Mood(personality, t);
  for (let i = 0; i < 20; i++) { t += 60000; m2.lastInteraction = t; m2.tick({ now: t, hour: 2 }); }
  assert.strictEqual(m2.current(), 'sonolento');
});
ok('humor: perfil traz pesos de tags', () => {
  const m = new Mood(personality);
  m.bump('levelUp');
  const p = m.profile();
  assert.strictEqual(p.mood, 'feliz');
  assert.ok(p.tagWeights.ok > 1);
});

// ---------- amizade ----------
ok('amizade: sobe com dias e interação, respeita limite diário', () => {
  const f = new Friendship({}, personality.friendship);
  const day = 86400000;
  let t = new Date(2026, 0, 1, 12).getTime();
  const r = f.add('click', t);
  assert.ok(r.firstToday);
  for (let i = 0; i < 500; i++) f.add('chat', t);
  assert.ok(f.state().todayXp <= personality.friendship.dailyCap);
  for (let d = 1; d < 40; d++) { t += day; for (let i = 0; i < 20; i++) f.add('chat', t); }
  assert.ok(f.level >= 4, `nível ${f.level}`);
});

// ---------- cliques em excesso ----------
ok('cliques: 3 reclama, 6 vai embora', () => {
  const c = new ClickSpam(personality.clickSpam);
  const t = 1e12;
  const res = [0, 300, 600, 900, 1200, 1500].map((d) => c.record(t + d));
  assert.deepStrictEqual(res, ['ok', 'ok', 'complain', 'ok', 'ok', 'leave']);
  assert.strictEqual(c.record(t + 20000), 'ok');
});

// ---------- feriados ----------
ok('feriados: Páscoa e móveis', () => {
  const e = cal.easter(2026);
  assert.strictEqual(cal.ymd(e), '2026-04-05');
  assert.strictEqual(cal.ymd(cal.easter(2027)), '2027-03-28');
  const h = cal.holidaysOf(2026, calendarCfg);
  const get = (id) => h.find((x) => x.id === id).date;
  assert.strictEqual(get('carnaval'), '2026-02-17');
  assert.strictEqual(get('sextaSanta'), '2026-04-03');
  assert.strictEqual(get('corpusChristi'), '2026-06-04');
  assert.strictEqual(get('natal'), '2026-12-25');
  assert.strictEqual(cal.holidayOn(new Date(2026, 3, 21, 10), calendarCfg).id, 'tiradentes');
  assert.strictEqual(cal.holidayOn(new Date(2026, 3, 22, 10), calendarCfg), null);
});
ok('calendário: sexta à tarde, aniversário', () => {
  assert.strictEqual(cal.specialNow(new Date(2026, 11, 11, 16), calendarCfg).id, 'sextaTarde'); // 11/12/2026 é sexta
  assert.strictEqual(cal.specialNow(new Date(2026, 6, 14, 10), calendarCfg, '07-14').kind, 'birthday');
});

// ---------- lembretes ----------
ok('lembretes: frases em português', () => {
  const now = new Date(2026, 11, 10, 14, 0, 0);
  const at = (s) => { const r = parseReminder(s, now); return r && [new Date(r.at).toString().slice(4, 21), r.text]; };
  assert.deepStrictEqual(at('me lembra em 20 min de tirar o bolo'), ['Dec 10 2026 14:20', 'tirar o bolo']);
  assert.deepStrictEqual(at('me lembra às 15h da reunião'), ['Dec 10 2026 15:00', 'reunião']);
  assert.deepStrictEqual(at('amanhã às 9h ligar pro João'), ['Dec 11 2026 09:00', 'ligar pro João']);
  assert.deepStrictEqual(at('me avisa às 7 da noite de ver o jogo'), ['Dec 10 2026 19:00', 'ver o jogo']);
  assert.deepStrictEqual(at('me lembra às 13:30 do remédio'), ['Dec 11 2026 13:30', 'remédio']);
  assert.deepStrictEqual(at('lembrete em meia hora alongar'), ['Dec 10 2026 14:30', 'alongar']);
  assert.deepStrictEqual(at('me lembra daqui a 2 horas beber água'), ['Dec 10 2026 16:00', 'beber água']);
  assert.strictEqual(parseReminder('qual a capital da França?', now), null);
  assert.strictEqual(parseReminder('2+2', now), null);
});

// ---------- calculadora / conversões / JSON ----------
ok('calculadora sem eval', () => {
  const c = (s) => tools.calc(s);
  assert.strictEqual(c('2+3*4'), 14);
  assert.strictEqual(c('(2+3)*4'), 20);
  assert.strictEqual(c('-2^2'), -4);
  assert.strictEqual(c('2^3^2'), 512);
  assert.strictEqual(c('1,5 + 2,25'), 3.75);
  assert.strictEqual(c('50% * 200'), 100);
  assert.strictEqual(c('raiz(16)+2'), 6);
  assert.throws(() => c('1/0'));
  assert.throws(() => c('process.exit()'));
  assert.throws(() => c('require("fs")'));
});
ok('conversões e JSON', () => {
  assert.strictEqual(tools.convert('30 c para f').value, 86);
  assert.ok(Math.abs(tools.convert('10 km em milhas').value - 6.2137) < 1e-3);
  assert.strictEqual(tools.convert('5 gb em mb').value, 5000);
  assert.strictEqual(tools.convert('1 m em kg'), null);
  assert.strictEqual(tools.formatJson('{"a":1}').ok, true);
  assert.strictEqual(tools.formatJson('{a:1}').ok, false);
});

console.log(`\n${n} testes da v1.2 passaram.`);

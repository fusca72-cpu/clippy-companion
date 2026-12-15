#!/usr/bin/env node
// Testes do classificador e da histerese (npm test)
'use strict';
const assert = require('assert');
const path = require('path');
const cfg = require(path.join(__dirname, '../config/contexts.json'));
const { classify, isTypingFast } = require('../src/context-watcher/classifier');
const { ContextWatcher } = require('../src/context-watcher');

const W = (cls, title = '', fs = false) => ({ cls, name: cls, title, fs, pid: 0 });
const base = (o) => Object.assign({ window: null, media: { playing: false }, idleMs: 1000, cpu: { percent: 10, highSince: 0 }, game: { gamescope: false, activeIsGame: false }, input: { available: false } }, o);
const now = Date.now();
const cases = [
  ['writing (daemon)', base({ window: W('libreoffice-writer'), input: { available: true, kpm: 120 } }), 'writing'],
  ['writing (sem daemon, ativo)', base({ window: W('kate'), idleMs: 3000 }), 'writing'],
  ['writing poucas teclas -> default', base({ window: W('kate'), input: { available: true, kpm: 5 } }), 'default'],
  ['google docs no navegador', base({ window: W('firefox', 'Relatório - Google Docs'), input: { available: true, kpm: 90 } }), 'writing'],
  ['coding', base({ window: W('code', 'main.rs - VS Code') }), 'coding'],
  ['konsole', base({ window: W('org.kde.konsole') }), 'coding'],
  ['music', base({ window: W('dolphin'), media: { playing: true } }), 'music'],
  ['browsing', base({ window: W('firefox', 'Notícias') }), 'browsing'],
  ['video fullscreen', base({ window: W('firefox', 'YouTube', true), media: { playing: true } }), 'video'],
  ['mpv tocando', base({ window: W('mpv', 'filme.mkv'), media: { playing: true } }), 'video'],
  ['steam game', base({ window: W('steam_app_1091500', 'Cyberpunk 2077', true) }), 'gaming'],
  ['proton env', base({ window: W('game.exe'), game: { gamescope: false, activeIsGame: true } }), 'gaming'],
  ['fullscreen não-vídeo', base({ window: W('krita', 'x', true) }), 'gaming'],
  ['idle', base({ window: W('kate'), idleMs: 200000 }), 'idle'],
  ['video vence idle', base({ window: W('mpv', '', true), media: { playing: true }, idleMs: 999999 }), 'video'],
  ['cpu alta', base({ window: W('dolphin'), cpu: { percent: 97, highSince: now - 20000 } }), 'heavyLoad'],
  ['win: word', base({ window: W('winword', 'Documento1 - Word'), input: { available: true, kpm: 90 } }), 'writing'],
  ['win: vs code', base({ window: W('code', 'app.ts - Visual Studio Code') }), 'coding'],
  ['win: terminal', base({ window: W('windowsterminal') }), 'coding'],
  ['win: edge', base({ window: W('msedge', 'Notícias') }), 'browsing'],
  ['win: jogo steam', base({ window: W('eldenring', 'ELDEN RING', true), game: { gamescope: false, activeIsGame: true } }), 'gaming'],
  ['cpu alta recente', base({ window: W('dolphin'), cpu: { percent: 97, highSince: now - 2000 } }), 'default'],
];
for (const [name, s, want] of cases) {
  const got = classify(s, cfg, now);
  assert.strictEqual(got, want, `${name}: esperado ${want}, veio ${got}`);
  console.log(`ok  ${name} -> ${got}`);
}
assert.strictEqual(isTypingFast(base({ input: { available: true, kpm: 200 } }), cfg), true);
assert.strictEqual(isTypingFast(base({ input: { available: true, kpm: 30 } }), cfg), false);
console.log('ok  isTypingFast');

// Histerese: troca só depois de 5 s estáveis
(async () => {
  const w = new ContextWatcher({ config: cfg, bus: null, kwin: null, log: { info() {}, warn() {} } });
  let sig = base({ window: W('code') });
  w.detectors = [{ name: 'fake', inst: { sample: (s) => Object.assign(s, sig) } }];
  const events = [];
  w.on('activity', (a) => events.push(a.id));
  let t = 1e12;
  await w.tick(t);                      // coding
  sig = base({ window: W('firefox') });
  await w.tick(t += 2000);              // pendente
  await w.tick(t += 2000);              // 4 s: ainda não
  sig = base({ window: W('code') });
  await w.tick(t += 2000);              // voltou: cancela
  sig = base({ window: W('firefox') });
  await w.tick(t += 2000);
  await w.tick(t += 2000);
  await w.tick(t += 2000);              // 4 s
  await w.tick(t += 2000);              // 6 s -> troca
  assert.deepStrictEqual(events, ['coding', 'browsing']);
  console.log('ok  histerese', events.join(' -> '));
  console.log('\nTodos os testes passaram.');
})().catch((e) => { console.error(e); process.exit(1); });

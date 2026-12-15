#!/usr/bin/env node
// Testes da v1.3: diversão, conquistas, rotina, reações e roteamento de comandos/conversa sem IA.
'use strict';
const assert = require('assert');
const path = require('path');
const R = (p) => require(path.join(__dirname, '..', p));
const fun = R('src/main/fun.js');
const { Achievements, updateStreak } = R('src/main/achievements.js');
const { Routine, Startle, Spree, isTickle } = R('src/main/reactions.js');
const { createCommandHandler } = R('src/main/commands.js');
const { createPlay } = R('src/main/play.js');
const { Director } = R('src/main/director.js');
const phrases = R('config/phrases.json');
const contexts = R('config/contexts.json');
const smalltalk = R('config/smalltalk.json');
const achCfg = R('config/achievements.json');
const personality = R('config/personality.json');
const animations = R('config/animations.json').animations;

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok ', name); };
const seq = (...v) => { let i = 0; return () => v[i++ % v.length]; };

(async () => {
  await ok('dados: formatos', () => {
    assert.deepStrictEqual(fun.parseDice('d20'), { n: 1, sides: 20, mod: 0 });
    assert.deepStrictEqual(fun.parseDice('rola 2d6+3'), { n: 2, sides: 6, mod: 3 });
    assert.deepStrictEqual(fun.parseDice('rola um dado'), { n: 1, sides: 6, mod: 0 });
    assert.deepStrictEqual(fun.parseDice('joga três dados'), { n: 3, sides: 6, mod: 0 });
    assert.deepStrictEqual(fun.parseDice('rola um dado de 12 lados'), { n: 1, sides: 12, mod: 0 });
    assert.deepStrictEqual(fun.parseDice('dado'), { n: 1, sides: 6, mod: 0 });
    assert.strictEqual(fun.parseDice('d1'), null);
    assert.strictEqual(fun.parseDice('abre o firefox'), null);
    const r = fun.rollDice({ n: 2, sides: 6, mod: 1 }, seq(0, 0.99));
    assert.deepStrictEqual(r.rolls, [1, 6]); assert.strictEqual(r.total, 8);
    assert.strictEqual(fun.describeRoll(r), '🎲 2d6+1: 1 + 6 + 1 = 8');
  });

  await ok('moeda, escolha, número, senha', () => {
    assert.ok(fun.isCoin('cara ou coroa?') && fun.isCoin('joga uma moeda') && !fun.isCoin('moedas antigas valem'));
    assert.deepStrictEqual(fun.parseChoose('escolhe entre pizza, sushi ou hambúrguer'), ['pizza', 'sushi', 'hambúrguer']);
    assert.deepStrictEqual(fun.parseChoose('decide pra mim: o azul ou o vermelho?'), ['azul', 'vermelho']);
    assert.strictEqual(fun.parseChoose('escolhe pizza'), null);
    assert.deepStrictEqual(fun.parseRandomNumber('sorteia um número de 1 a 60'), { min: 1, max: 60 });
    assert.deepStrictEqual(fun.parseRandomNumber('número aleatório entre 10 e 5'), { min: 5, max: 10 });
    assert.deepStrictEqual(fun.parseRandomNumber('sorteia um numero'), { min: 1, max: 100 });
    const pw = fun.password(20);
    assert.strictEqual(pw.length, 20);
    assert.ok(/[A-Z]/.test(pw) && /[a-z]/.test(pw) && /\d/.test(pw) && /[!@#$%&*\-_=+?]/.test(pw));
    assert.deepStrictEqual(fun.parsePassword('gera uma senha de 24 caracteres'), { len: 24 });
  });

  await ok('pedra, papel, tesoura e adivinhar', () => {
    assert.strictEqual(fun.rps('pedra', () => 0.9).result, 'win');   // eu: tesoura
    assert.strictEqual(fun.rps('pedra', () => 0.5).result, 'lose');  // eu: papel
    assert.strictEqual(fun.rps('Papel', () => 0.5).result, 'draw');
    assert.strictEqual(fun.rps('lagarto'), null);
    const g = new fun.GuessGame(1, 100, () => 0.41); // 42
    assert.strictEqual(g.secret, 42);
    assert.strictEqual(g.guess(10).res, 'higher');
    assert.strictEqual(g.guess(80).res, 'lower');
    assert.strictEqual(g.guess(44).warm, true);
    assert.deepStrictEqual(g.guess(42), { res: 'correct', tries: 4 });
    assert.strictEqual(g.guess(42), null);
  });

  await ok('contagem regressiva', () => {
    const now = new Date(2026, 11, 14, 22, 0); // segunda, 14/12/2026
    assert.strictEqual(fun.parseCountdown('quanto falta pro natal?'), 'natal');
    assert.strictEqual(fun.parseCountdown('quantos dias para o fim de semana'), 'fimDeSemana');
    assert.strictEqual(fun.parseCountdown('quanto tempo falta pro meu aniversário'), 'aniversario');
    assert.strictEqual(fun.parseCountdown('abre o natal'), null);
    assert.strictEqual(fun.describeCountdown(fun.countdownTarget('natal', now), now), 'Faltam 11 dias para o Natal.');
    assert.strictEqual(fun.describeCountdown(fun.countdownTarget('sexta', now), now), 'Faltam 4 dias para sexta-feira.');
    assert.strictEqual(fun.describeCountdown(fun.countdownTarget('fimDeSemana', now), now), 'Faltam 5 dias para o fim de semana.');
    assert.strictEqual(fun.describeCountdown(fun.countdownTarget('aniversario', now, '12-15'), now), 'Falta só 1 dia para o seu aniversário! Amanhã!');
    assert.ok(/^Faltam \d+ dias para o Carnaval/.test(fun.describeCountdown(fun.countdownTarget('carnaval', now), now)));
    assert.strictEqual(fun.countdownTarget('aniversario', now, null).unknown, true);
  });

  await ok('texto copiado', () => {
    assert.deepStrictEqual(fun.textStats('Olá, mundo!\nSegunda linha aqui.'), { chars: 31, words: 5, lines: 2, readMin: 1 });
    assert.strictEqual(fun.transformText('ação é rápida', 'semAcentos'), 'acao e rapida');
    assert.strictEqual(fun.transformText('olá mundo', 'maiusculas'), 'OLÁ MUNDO');
    assert.strictEqual(fun.transformText('o ÉDEN azul', 'titulo'), 'O Éden Azul');
    assert.strictEqual(fun.parseTransform('texto copiado em maiúsculas'), 'maiusculas');
    assert.strictEqual(fun.parseTransform('tirar acentos'), 'semAcentos');
    assert.strictEqual(fun.parseTransform('maiúsculas é legal'), null);
  });

  await ok('conquistas e sequência de dias', () => {
    const got = [];
    const a = new Achievements(achCfg, {}, (d) => got.push(d.id));
    a.add('clicks');
    assert.deepStrictEqual(got, ['primeiroClique']);
    a.add('clicks', 98); assert.strictEqual(got.length, 1);
    a.add('clicks'); assert.deepStrictEqual(got, ['primeiroClique', 'cliques100']);
    a.trigger('corujao'); a.trigger('corujao');
    assert.strictEqual(got.filter((x) => x === 'corujao').length, 1);
    const b = new Achievements(achCfg, a.state(), (d) => got.push('b:' + d.id));
    b.add('clicks'); assert.ok(!got.some((x) => x.startsWith('b:')), 'não repete conquistas já gravadas');
    let s = updateStreak({}, '2026-12-14', '2026-12-13'); assert.strictEqual(s.streak, 1);
    s = updateStreak(s, '2026-12-15', '2026-12-14'); assert.strictEqual(s.streak, 2);
    s = updateStreak(s, '2026-12-15', '2026-12-14'); assert.strictEqual(s.streak, 2);
    s = updateStreak(s, '2026-12-18', '2026-12-17'); assert.strictEqual(s.streak, 1);
    for (const d of achCfg.list) assert.ok(d.id && d.name && d.desc, d.id);
    assert.strictEqual(new Set(achCfg.list.map((d) => d.id)).size, achCfg.list.length);
  });

  await ok('rotina do dia', () => {
    const r = new Routine(contexts.routine, { enabled: (id, c) => c.enabled, startedAt: new Date(2026, 11, 14, 8, 0).getTime() });
    assert.strictEqual(r.due(new Date(2026, 11, 14, 11, 59)), null);
    assert.strictEqual(r.due(new Date(2026, 11, 14, 12, 10)).id, 'almoco');
    assert.strictEqual(r.due(new Date(2026, 11, 14, 12, 10), { active: false }), null);
    r.mark('almoco', new Date(2026, 11, 14, 12, 10));
    assert.strictEqual(r.due(new Date(2026, 11, 14, 12, 40)), null);
    assert.strictEqual(r.due(new Date(2026, 11, 14, 18, 30)).id, 'fimExpediente');
    assert.strictEqual(r.due(new Date(2026, 11, 13, 18, 30)), null, 'domingo não tem fim de expediente');
    const w = new Routine(contexts.routine, { enabled: (id) => id === 'agua', startedAt: 0 });
    const t0 = new Date(2026, 11, 14, 9, 0);
    assert.strictEqual(w.due(t0).id, 'agua'); w.mark('agua', t0);
    assert.strictEqual(w.due(new Date(t0.getTime() + 60 * 60000)), null);
    assert.strictEqual(w.due(new Date(t0.getTime() + 91 * 60000)).id, 'agua');
  });

  await ok('susto, digitação rápida e cócegas', () => {
    const s = new Startle({ minSpeed: 2600, radius: 150, cooldownMs: 60000 });
    assert.strictEqual(s.feed(-400, 20, 1000), false);
    assert.strictEqual(s.feed(400, 20, 1200), true, 'passou rápido perto');
    assert.strictEqual(s.feed(-400, 20, 1400), false, 'cooldown');
    const s2 = new Startle();
    s2.feed(-400, 400, 0); assert.strictEqual(s2.feed(400, 400, 100), false, 'longe demais');
    const s3 = new Startle();
    s3.feed(-100, 0, 0); assert.strictEqual(s3.feed(100, 0, 1000), false, 'devagar');
    const sp = new Spree({ minKpm: 300, sustainMs: 20000, cooldownMs: 1800000 });
    assert.strictEqual(sp.feed(350, 0), false);
    assert.strictEqual(sp.feed(350, 10000), false);
    assert.strictEqual(sp.feed(350, 21000), true);
    assert.strictEqual(sp.feed(350, 50000), false);
    sp.feed(100, 60000);
    const pts = []; for (let i = 0; i < 14; i++) pts.push({ x: (i % 2) * 20, t: i * 60 });
    assert.strictEqual(isTickle(pts), true);
    assert.strictEqual(isTickle(pts.map((p, i) => ({ x: i * 10, t: p.t }))), false);
  });

  await ok('frases: categorias usadas existem e animações existem', () => {
    const used = ['pet', 'pet_again', 'tickle', 'startle', 'wake', 'makeUp', 'achievement', 'typingSpree', 'coin', 'dice', 'dice_crit', 'dice_fail', 'choose',
      'randomNumber', 'password', 'rps_menu', 'rps_win', 'rps_lose', 'rps_draw', 'guess_start', 'guess_higher', 'guess_lower', 'guess_warm', 'guess_correct',
      'guess_quit', 'eightball', 'joke', 'joke_react', 'fact', 'riddle', 'riddle_answer', 'compliment', 'motivation', 'sing', 'trick', 'trick_sleep', 'trick_hide', 'howAreYou'];
    for (const r of Object.values(contexts.routine)) if (r.phrases) used.push(r.phrases);
    for (const i of smalltalk.intents) if (i.phrases) used.push(i.phrases);
    for (const c of used) assert.ok(Array.isArray(phrases[c]) && phrases[c].length, `categoria ${c}`);
    for (const r of phrases.riddle) assert.ok(r.text && r.answer);
    for (const j of phrases.joke) assert.ok(j.split('\n').length <= 2);
    const anims = new Set(Object.keys(animations));
    for (const r of [...Object.values(contexts.routine), ...Object.values(contexts.reactions)]) if (r.animation) assert.ok(anims.has(r.animation), r.animation);
    for (const i of smalltalk.intents) { new RegExp(i.rx, 'i'); if (i.animation) assert.ok(anims.has(i.animation), i.animation); if (i.mood) assert.ok(personality.moodEvents[i.mood], i.mood); }
    for (const a of ['idleEyesClosed', 'sideToSide', 'headphones', 'artsy', 'bicycle', 'reading', 'telescope', 'atom', 'sleep', 'hidePaper', 'lookUp', 'lookDown', 'dizzy', 'headScratch', 'explain', 'congratulate', 'alert', 'surprised']) assert.ok(anims.has(a), a);
  });

  // ---------- roteamento de comandos ----------
  const said = [];
  const sent = [];
  const settingsStore = { muted: [], silent: false };
  const director = new Director({ phrases, contexts, watcher: null, send: (ch, m) => sent.push([ch, m]), settings: { get: (k) => settingsStore[k], set: (k, v) => { settingsStore[k] = v; } } });
  clearInterval(director.timer);
  const origSay = director.say.bind(director);
  director.say = (cat, o) => { said.push(cat); return origSay(cat, o); };
  const stats = {}; const tricks = []; let clip = 'Olá mundo';
  const added = [];
  const play = createPlay({
    director, stat: (k, v = 1) => { stats[k] = (stats[k] || 0) + v; }, trigger: () => {}, bump: () => {}, trick: (t) => tricks.push(t),
    clipboard: { read: () => clip, write: (t) => { clip = t; } }, reminders: { add: (r) => { added.push(r); return r; } },
    birthday: () => null, moodLabel: () => 'feliz', friendshipName: () => 'colega', achievements: new Achievements(achCfg, {}), statsText: () => 'stats',
  });
  let aiOn = false; const chats = [];
  let bday = null;
  const handle = createCommandHandler({
    director, reminders: { list: [], add: (r) => r }, pomodoro: { start() {}, stop() {} }, play, smalltalk,
    clipboard: { read: () => clip }, copy: () => {}, assistantOn: () => aiOn, chat: (t) => chats.push(t), bump: () => {}, setBirthday: (b) => { bday = b; },
    apps: { enabled: () => true, isFolder: () => false, openByName: async () => {}, openFolderByName: async () => {} },
  });
  const lastText = () => { const m = sent.filter(([c]) => c === 'say').pop(); return m && m[1].text; };

  await ok('comandos: diversão sem IA', async () => {
    await handle('me conta uma piada'); assert.strictEqual(stats.jokes, 1);
    assert.ok(sent.filter(([c]) => c === 'say').pop()[1].choices[0].action.startsWith('fun:punch:'));
    await handle('rola um d20'); assert.ok(/🎲 d20: \d+/.test(lastText()));
    await handle('cara ou coroa'); assert.ok(/(cara|coroa)/.test(lastText()));
    await handle('escolhe entre pizza ou sushi'); assert.ok(/(pizza|sushi)/.test(lastText()));
    await handle('pedra'); assert.ok(/rps_(win|lose|draw)/.test(said[said.length - 1]));
    await handle('charada'); assert.strictEqual(stats.riddles, 1);
    await handle('resposta'); assert.strictEqual(said[said.length - 1], 'riddle_answer');
    await handle('bola 8: vai chover amanhã?'); assert.strictEqual(said[said.length - 1], 'eightball');
    await handle('dança!'); await new Promise((r) => setTimeout(r, 700)); assert.deepStrictEqual(tricks, ['dance']);
    await handle('legal isso'); assert.deepStrictEqual(tricks, ['dance'], '"legal" não é o truque "lê"');
    await handle('timer 5 min'); assert.strictEqual(added.length, 1); assert.ok(added[0].at - Date.now() > 290000);
    await handle('meu aniversário é 15/08'); assert.strictEqual(bday, '08-15');
    await handle('faço aniversário dia 3 de março'); assert.strictEqual(bday, '03-03');
    await handle('quanto falta pro natal?'); assert.ok(/Natal/.test(lastText()));
    await handle('contar palavras'); assert.ok(/2 palavras/.test(lastText()));
    await handle('sem acentos do texto copiado');
    await handle('2+2'); assert.strictEqual(lastText(), '2+2 = 4');
  });

  await ok('comandos: adivinhar o número na caixa de pergunta', async () => {
    await handle('adivinha o número de 1 a 10');
    assert.ok(play.guessing);
    for (let i = 1; i <= 10 && play.guessing; i++) await handle(String(i));
    assert.ok(!play.guessing); assert.strictEqual(said[said.length - 1], 'guess_correct');
    await handle('5'); assert.ok(/^5 = |^Hmm|.*/.test(lastText() || ''), 'número fora do jogo não quebra');
  });

  await ok('conversa sem IA e com IA ligada', async () => {
    said.length = 0;
    await handle('oi clippy!'); assert.strictEqual(said.pop(), 'st_oi');
    await handle('tudo bem?'); assert.strictEqual(said.pop(), 'howAreYou'); assert.ok(/feliz/.test(lastText()));
    await handle('valeu!'); assert.strictEqual(said.pop(), 'st_obrigado');
    await handle('você é burro'); assert.strictEqual(said.pop(), 'st_ofensa');
    await handle('to cansado'); assert.strictEqual(said.pop(), 'st_cansado');
    await handle('qual a capital da França?'); assert.strictEqual(said.pop(), 'chat_off');
    aiOn = true;
    await handle('oi clippy!'); assert.deepStrictEqual(chats, ['oi clippy!'], 'com IA, "oi" vai para a IA');
    await handle('valeu!'); assert.strictEqual(said.pop(), 'st_obrigado', '"always" responde local');
    await handle('me conta uma piada'); assert.strictEqual(chats.length, 1, 'piada é local');
  });

  console.log(`${n} testes da v1.3 passaram.`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

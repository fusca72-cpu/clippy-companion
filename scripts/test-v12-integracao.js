#!/usr/bin/env node
// Testes de integração leves (sem Electron): chat com Ollama falso, comandos da caixa de pergunta,
// auxiliar do Windows (saída simulada), detectores de downloads/capturas/bateria e pomodoro.
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const R = (p) => require(path.join(__dirname, '..', p));

const results = [];
const ok = async (name, fn) => { await fn(); results.push(name); console.log('ok ', name); };
const wait = (ms) => new Promise((r) => setTimeout(r, ms));

(async () => {
  // ---------- chat com Ollama falso ----------
  let lastReq = null;
  const srv = http.createServer((req, res) => {
    let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
      lastReq = JSON.parse(b);
      if (lastReq.model === 'naoexiste') { res.writeHead(404); return res.end('{"error":"model not found"}'); }
      res.writeHead(200);
      const line = (o) => res.write(JSON.stringify(o) + '\n');
      // modelos de raciocínio: com think:false o pensamento vem no conteúdo e fecha com </think> (sem <think>)
      if (lastReq.model.startsWith('pensador')) {
        if (lastReq.think) {
          line({ message: { thinking: 'Hmm, o usuário disse oi...' }, done: false });
          line({ message: { content: 'Oi! ' }, done: false }); line({ message: { content: 'Sou o Clippy.' }, done: false });
        } else if (lastReq.model === 'pensador-curto') {
          line({ message: { content: 'Hmm, o usuário disse oi, deixa eu pensar bastante sobre' }, done: false }); // cortado antes do </think>
          return res.end(JSON.stringify({ done: true, done_reason: 'length' }) + '\n');
        } else {
          for (const w of ['Hmm, o usuário ', 'disse oi.', '</think>', 'Oi! ', 'Sou o Clippy.']) line({ message: { content: w }, done: false });
        }
        return res.end(JSON.stringify({ done: true }) + '\n');
      }
      for (const w of ['Oi', ', ', 'eu sou o Clippy!']) res.write(JSON.stringify({ message: { content: w }, done: false }) + '\n');
      res.end(JSON.stringify({ done: true }) + '\n');
    });
  });
  await new Promise((r) => srv.listen(0, '127.0.0.1', r));
  const port = srv.address().port;
  const { Assistant } = R('src/main/assistant.js');
  const cfg = { ...R('config/assistant.json'), url: `http://127.0.0.1:${port}` };

  await ok('chat: streaming, think:false, keep_alive e histórico', async () => {
    const a = new Assistant(cfg);
    const deltas = [];
    const t = await a.ask('oi', { context: 'atividade: programando', onDelta: (x) => deltas.push(x) });
    assert.strictEqual(t, 'Oi, eu sou o Clippy!');
    assert.strictEqual(a.reasoning[cfg.model], false); // não pensa: da próxima vez já aparece em streaming
    assert.strictEqual(lastReq.think, false);
    assert.strictEqual(lastReq.keep_alive, '5m');
    assert.ok(lastReq.messages[0].content.includes('programando'));
    const d2 = [];
    await a.ask('e agora?', { onDelta: (x) => d2.push(x) });
    assert.ok(d2.length >= 2, 'segunda resposta deveria vir em streaming');
    assert.strictEqual(lastReq.messages.length, 4); // system + 1 par de histórico + pergunta
  });
  await ok('chat: modelo inexistente e endereço externo recusado', async () => {
    const a = new Assistant({ ...cfg, model: 'naoexiste' });
    await assert.rejects(a.ask('oi'), (e) => e.code === 'MODEL');
    const b = new Assistant({ ...cfg, url: 'http://exemplo.com:11434' });
    await assert.rejects(b.ask('oi'), /só aceita o Ollama local/);
  });
  await ok('chat: o pensamento do modelo nunca aparece no balão', async () => {
    const a = new Assistant({ ...cfg, model: 'pensador' });
    const d1 = [];
    const t1 = await a.ask('oi', { onDelta: (x) => d1.push(x) });
    assert.strictEqual(t1, 'Oi! Sou o Clippy.');
    assert.ok(d1.every((x) => !x.includes('Hmm')), JSON.stringify(d1));
    assert.strictEqual(a.reasoning.pensador, true);
    const d2 = [];
    const t2 = await a.ask('e aí?', { onDelta: (x) => d2.push(x) });
    assert.strictEqual(lastReq.think, true);               // daqui em diante o Ollama separa o pensamento
    assert.strictEqual(lastReq.options.num_predict, cfg.numPredictThinking);
    assert.strictEqual(t2, 'Oi! Sou o Clippy.');
    assert.ok(d2.length > 0 && d2.every((x) => !x.includes('Hmm')));
    // pensamento cortado antes da resposta: repete com think:true sem mostrar nada do pensamento
    const b = new Assistant({ ...cfg, model: 'pensador-curto' });
    const d3 = [];
    const t3 = await b.ask('oi', { onDelta: (x) => d3.push(x) });
    assert.strictEqual(t3, 'Oi! Sou o Clippy.');
    assert.ok(d3.every((x) => !x.includes('Hmm')));
    assert.strictEqual(Assistant.visible('<think>abc</think>\nResposta', { final: true }), 'Resposta');
  });
  srv.close();

  // ---------- comandos ----------
  const { createCommandHandler } = R('src/main/commands.js');
  const said = [];
  const director = { sayText: (t, o) => said.push({ t, o }), say: (cat, o) => said.push({ cat, o }) };
  const added = [];
  let pomo = '';
  const h = createCommandHandler({
    director, reminders: { list: [], add: (r) => { added.push(r); return { ...r, id: 'x' }; } },
    pomodoro: { start: () => { pomo = 'start'; }, stop: () => { pomo = 'stop'; } },
    clipboard: { read: () => '{"a":1}' }, copy: () => {}, assistantOn: () => false, chat: async () => {},
  });
  await ok('comandos: conta, conversão, lembrete, pomodoro, json, sem chat', async () => {
    await h('2+3*4'); assert.ok(said.pop().t.includes('= 14'));
    await h('10 km em milhas'); assert.ok(said.pop().t.includes('milhas'));
    await h('me lembra em 5 min de beber água'); assert.strictEqual(added.pop().text, 'beber água'); assert.strictEqual(said.pop().cat, 'reminder_set');
    await h('pomodoro'); assert.strictEqual(pomo, 'start');
    await h('parar pomodoro'); assert.strictEqual(pomo, 'stop');
    await h('formatar json'); assert.ok(said.pop().t.includes('JSON válido'));
    await h('qual o sentido da vida?'); assert.strictEqual(said.pop().cat, 'chat_off');
  });

  // ---------- pomodoro ----------
  await ok('pomodoro: foco -> pausa -> foco, pausa longa no 4º ciclo', async () => {
    const { Pomodoro } = R('src/main/pomodoro.js');
    const p = new Pomodoro({ focusMin: 0.001, breakMin: 0.001, longBreakMin: 0.002, longEvery: 2, autoContinueMs: 20 });
    const ev = [];
    ['focusStart', 'focusEnd', 'breakStart', 'breakEnd'].forEach((e) => p.on(e, (d) => ev.push(e + (d && d.long ? ':long' : ''))));
    p.start(); await wait(250); p.focus(); await wait(250);
    assert.deepStrictEqual(ev, ['focusStart', 'focusEnd', 'breakStart', 'breakEnd', 'focusStart', 'focusEnd:long', 'breakStart:long', 'breakEnd']);
    p.stop(); assert.strictEqual(p.state, 'off');
  });

  // ---------- auxiliar do Windows (saída simulada) ----------
  await ok('windows: auxiliar (status + geometria) e detector', async () => {
    const cp = require('child_process');
    const real = cp.spawn;
    cp.spawn = (cmd, args, opts) => real(process.execPath, ['-e', `
      console.log(JSON.stringify({t:'geom',g:{id:'1',x:10,y:20,w:800,h:600,ok:true}}));
      console.log(JSON.stringify({t:'status',window:{cls:'winword',name:'opusapp',title:'Carta - Word',fs:false,pid:42,steam:false},idleMs:100,keySamples:80,moveSamples:3,media:null,battery:{percent:12,charging:false},online:false}));
      setTimeout(()=>{},300);`], opts);
    const plat = Object.getOwnPropertyDescriptor(process, 'platform');
    Object.defineProperty(process, 'platform', { value: 'win32' });
    try {
      delete require.cache[require.resolve('../src/context-watcher/win-helper.js')];
      const { WinHelper } = R('src/context-watcher/win-helper.js');
      const w = new WinHelper({ log: { warn() {}, info() {} } });
      const geoms = [];
      w.on('geom', (g) => geoms.push(g));
      w.start();
      await wait(300);
      assert.strictEqual(geoms[0].w, 800);
      const d = R('src/context-watcher/detectors/win-foreground.js').create({ win: w });
      const s = {}; d.sample(s);
      assert.strictEqual(s.window.cls, 'winword');
      assert.strictEqual(s.input.kpm, 100);
      // bateria e rede leem do mesmo auxiliar
      const evs = [];
      const ctx = { win: w, eventEnabled: () => true, event: (n) => evs.push(n), config: {} };
      const bat = R('src/context-watcher/detectors/battery.js').create(ctx);
      await bat.start(); await bat.sample({}, Date.now());
      const nw = R('src/context-watcher/detectors/network.js').create(ctx);
      w.last.online = true; await nw.start(); await nw.sample({}, Date.now());
      w.last.online = false; await nw.sample({}, Date.now() + 7000);
      assert.deepStrictEqual(evs, ['batteryLow', 'networkDown']);
      w.stop();
    } finally { Object.defineProperty(process, 'platform', plat); cp.spawn = real; }
  });

  // ---------- downloads e capturas ----------
  await ok('downloads e capturas de tela (pastas observadas)', async () => {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'clippy-home-'));
    fs.mkdirSync(path.join(home, 'Downloads')); fs.mkdirSync(path.join(home, 'Pictures', 'Screenshots'), { recursive: true });
    const oldHome = process.env.HOME; process.env.HOME = home;
    const oldCfg = process.env.XDG_CONFIG_HOME; process.env.XDG_CONFIG_HOME = path.join(home, '.config');
    try {
      for (const k of Object.keys(require.cache)) if (k.includes('detectors')) delete require.cache[k];
      const evs = [];
      const ctx = { eventEnabled: () => true, event: (n, d) => evs.push([n, d]), config: { downloads: { ignoreExtensions: ['.part'], settleMs: 200 }, screenshots: { folders: ['Screenshots'] } } };
      const dl = R('src/context-watcher/detectors/downloads.js').create(ctx); dl.start();
      const sc = R('src/context-watcher/detectors/screenshots.js').create(ctx); sc.start();
      fs.writeFileSync(path.join(home, 'Downloads', 'arquivo.zip.part'), 'x');
      fs.writeFileSync(path.join(home, 'Downloads', 'relatorio.pdf'), 'conteudo');
      fs.writeFileSync(path.join(home, 'Pictures', 'Screenshots', 'Screenshot_1.png'), 'png');
      await wait(700);
      dl.stop(); sc.stop();
      const names = evs.map((e) => e[0]).sort();
      assert.deepStrictEqual(names, ['download', 'screenshot']);
      assert.deepStrictEqual(evs.find((e) => e[0] === 'download')[1], { ext: '.pdf' }); // só a extensão, nunca o nome
    } finally { process.env.HOME = oldHome; process.env.XDG_CONFIG_HOME = oldCfg; }
  });

  console.log(`\n${results.length} testes de integração passaram.`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

#!/usr/bin/env node
// Testes de "abrir programas": leitura dos .desktop, busca por nome/apelido, Exec, política de confirmação,
// comandos digitados e ferramentas pedidas pela IA (Ollama falso).
'use strict';
const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const http = require('http');
const R = (p) => require(path.join(__dirname, '..', p));
const apps = R('src/main/apps.js');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clippy-apps-'));
const desk = (file, body) => fs.writeFileSync(path.join(dir, file), `[Desktop Entry]\nType=Application\n${body}\n`);
desk('firefox.desktop', 'Name=Firefox\nGenericName=Web Browser\nGenericName[pt_BR]=Navegador web\nExec=firefox %u\nKeywords=internet;www;');
desk('code.desktop', 'Name=Visual Studio Code\nGenericName=Text Editor\nExec=/usr/bin/code --unity-launch %F');
desk('org.kde.kate.desktop', 'Name=Kate\nGenericName=Advanced Text Editor\nGenericName[pt_BR]=Editor de texto avançado\nExec=kate -b %U');
desk('org.kde.konsole.desktop', 'Name=Konsole\nGenericName=Terminal\nExec=konsole');
desk('org.kde.dolphin.desktop', 'Name=Dolphin\nGenericName=File Manager\nGenericName[pt_BR]=Gerenciador de arquivos\nExec=dolphin %u');
desk('spotify.desktop', 'Name=Spotify\nGenericName=Music Player\nExec=spotify %U');
desk('libreoffice-writer.desktop', 'Name=LibreOffice Writer\nName[pt_BR]=LibreOffice Writer\nGenericName[pt_BR]=Processador de texto\nExec=libreoffice --writer %U');
desk('escondido.desktop', 'Name=Escondido\nExec=escondido\nNoDisplay=true');
desk('gnome-only.desktop', 'Name=Só GNOME\nExec=x\nOnlyShowIn=GNOME;');
fs.writeFileSync(path.join(dir, 'link.desktop'), '[Desktop Entry]\nType=Link\nName=Site\nURL=http://x');

let n = 0;
const ok = async (name, fn) => { await fn(); n++; console.log('ok ', name); };

(async () => {
  process.env.XDG_CURRENT_DESKTOP = 'KDE';
  const idx = new apps.AppIndex({ log: { info() {}, warn() {} } });
  await idx.load([dir]);

  await ok('lê só aplicativos visíveis do menu', async () => {
    const names = idx.names();
    assert.deepStrictEqual(names, ['Dolphin', 'Firefox', 'Kate', 'Konsole', 'LibreOffice Writer', 'Spotify', 'Visual Studio Code']);
  });
  await ok('busca por nome, apelido e descrição', async () => {
    const f = (q) => { const r = idx.find(q); return r.best ? r.best.name : (r.candidates.length ? r.candidates.map((a) => a.name).sort() : null); };
    assert.strictEqual(f('firefox'), 'Firefox');
    assert.strictEqual(f('o Firefox'), 'Firefox');
    assert.strictEqual(f('navegador'), 'Firefox');
    assert.strictEqual(f('vs code'), 'Visual Studio Code');
    assert.strictEqual(f('visual studio'), 'Visual Studio Code');
    assert.strictEqual(f('terminal'), 'Konsole');
    assert.strictEqual(f('gerenciador de arquivos'), 'Dolphin');
    assert.strictEqual(f('arquivos'), 'Dolphin');
    assert.strictEqual(f('writer'), 'LibreOffice Writer');
    assert.strictEqual(f('musica'), 'Spotify');
    assert.deepStrictEqual(f('editor'), ['Kate', 'Visual Studio Code']); // ambíguo: Clippy pergunta qual
    assert.strictEqual(f('photoshop'), null);
    assert.strictEqual(f('escondido'), null);
  });
  await ok('Exec sem códigos %, com aspas e sem shell', async () => {
    assert.deepStrictEqual(apps.parseExec('spotify %U'), ['spotify']);
    assert.deepStrictEqual(apps.parseExec('"/opt/My App/app" --flag %f'), ['/opt/My App/app', '--flag']);
    assert.deepStrictEqual(apps.parseExec('sh -c "echo 100%%"'), ['sh', '-c', 'echo 100%']);
  });
  await ok('política de confirmação', async () => {
    const d = (o) => apps.decide({ id: 'firefox.desktop', ...o });
    assert.strictEqual(d({ source: 'user', policy: 'alwaysAI' }), 'launch');            // você pediu: abre direto
    assert.strictEqual(d({ source: 'ai', policy: 'firstAI', trusted: [] }), 'askTrust');  // IA, primeira vez: pergunta
    assert.strictEqual(d({ source: 'ai', policy: 'firstAI', trusted: ['firefox.desktop'] }), 'launch');
    assert.strictEqual(d({ source: 'ai', policy: 'alwaysAI', trusted: ['firefox.desktop'] }), 'ask');
    assert.strictEqual(d({ source: 'ai', policy: 'never' }), 'launch');
  });

  await ok('comandos digitados: abrir programa e pasta', async () => {
    const { createCommandHandler } = R('src/main/commands.js');
    const calls = [];
    const h = createCommandHandler({
      director: { sayText() {}, say() {} }, reminders: { list: [] }, pomodoro: {}, clipboard: { read: () => '' }, copy() {},
      assistantOn: () => false, chat: async () => {},
      apps: { enabled: () => true, isFolder: (t) => /download/.test(t), openByName: async (t, s) => calls.push(['app', t, s]), openFolderByName: async (t) => calls.push(['pasta', t]) },
    });
    await h('abre o firefox'); await h('Abrir VS Code!'); await h('inicia o spotify pra mim'); await h('abre a pasta imagens'); await h('abre os downloads');
    assert.deepStrictEqual(calls, [['app', 'o firefox', 'user'], ['app', 'VS Code', 'user'], ['app', 'o spotify pra mim', 'user'], ['pasta', 'a pasta imagens'], ['pasta', 'os downloads']]);
    assert.strictEqual(idx.find('o spotify pra mim').best.name, 'Spotify'); // "pra mim" é ignorado na busca
  });

  await ok('a IA pede para abrir um programa (ferramenta)', async () => {
    let last;
    const srv = http.createServer((req, res) => {
      let b = ''; req.on('data', (d) => { b += d; }); req.on('end', () => {
        last = JSON.parse(b);
        res.writeHead(200);
        res.write(JSON.stringify({ message: { content: '', tool_calls: [{ function: { name: 'abrir_programa', arguments: { nome: 'Spotify' } } }] }, done: false }) + '\n');
        res.end(JSON.stringify({ done: true }) + '\n');
      });
    });
    await new Promise((r) => srv.listen(0, '127.0.0.1', r));
    const { Assistant, TOOLS } = R('src/main/assistant.js');
    const a = new Assistant({ ...R('config/assistant.json'), url: `http://127.0.0.1:${srv.address().port}` }, { warn() {} });
    const called = [];
    const t = await a.ask('quero ouvir música', { tools: TOOLS, toolsHint: 'Programas instalados: Spotify', onToolCall: (name, args) => called.push([name, args.nome]) });
    srv.close();
    assert.deepStrictEqual(called, [['abrir_programa', 'Spotify']]);
    assert.strictEqual(t, '');
    assert.strictEqual(last.tools.length, 2);
    assert.ok(last.messages[0].content.includes('Programas instalados: Spotify'));
  });

  console.log(`\n${n} testes de abrir programas passaram.`);
  process.exit(0);
})().catch((e) => { console.error(e); process.exit(1); });

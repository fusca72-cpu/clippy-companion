// Abrir programas e pastas pedindo ao Clippy.
// SEGURANÇA: só abre o que está no menu de aplicativos (Linux: arquivos .desktop; Windows: menu Iniciar).
// Nunca executa comandos digitados nem vindos da IA: a IA só escolhe um NOME, e o nome é procurado na lista.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn, execFile } = require('child_process');

const IS_WIN = process.platform === 'win32';

// ---------- texto ----------
function norm(s) {
  return String(s || '').toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9+#]+/g, ' ').trim();
}
const STOP = new Set(['o', 'a', 'os', 'as', 'um', 'uma', 'meu', 'minha', 'programa', 'app', 'aplicativo', 'de', 'do', 'da', 'pra', 'para', 'por', 'favor']);
const words = (s) => norm(s).split(' ').filter((w) => w && !STOP.has(w));

// ---------- Linux: arquivos .desktop ----------
function desktopDirs() {
  const home = os.homedir();
  const dataHome = process.env.XDG_DATA_HOME || path.join(home, '.local', 'share');
  const dataDirs = (process.env.XDG_DATA_DIRS || '/usr/local/share:/usr/share').split(':').filter(Boolean);
  const dirs = [dataHome, ...dataDirs, path.join(dataHome, 'flatpak', 'exports', 'share'), '/var/lib/flatpak/exports/share']
    .map((d) => path.join(d, 'applications'));
  return [...new Set(dirs)];
}

function parseDesktop(text) {
  const out = {};
  let inMain = false;
  for (const raw of text.split('\n')) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    if (line.startsWith('[')) { inMain = line === '[Desktop Entry]'; continue; }
    if (!inMain) continue;
    const i = line.indexOf('=');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  }
  return out;
}

const loc = (e, key) => e[`${key}[pt_BR]`] || e[`${key}[pt]`] || e[key] || '';

function desktopToApp(e, id, file) {
  if (e.Type !== 'Application' || e.NoDisplay === 'true' || e.Hidden === 'true' || !e.Exec) return null;
  const desk = (process.env.ORIGINAL_XDG_CURRENT_DESKTOP || process.env.XDG_CURRENT_DESKTOP || 'KDE').split(':');
  if (e.OnlyShowIn && !e.OnlyShowIn.split(';').some((d) => desk.includes(d))) return null;
  if (e.NotShowIn && e.NotShowIn.split(';').some((d) => d && desk.includes(d))) return null;
  const name = loc(e, 'Name');
  if (!name) return null;
  return {
    id, file, name,
    generic: [loc(e, 'GenericName'), e.GenericName || ''].filter(Boolean).join(' '),
    keywords: [loc(e, 'Keywords'), e.Keywords || ''].join(';').split(';').filter(Boolean),
    exec: e.Exec, terminal: e.Terminal === 'true',
  };
}

function scanLinux(dirs = desktopDirs()) {
  const apps = new Map(); // o primeiro diretório (do usuário) tem prioridade, como no menu
  const walk = (base, dir, prefix) => {
    let ents;
    try { ents = fs.readdirSync(dir, { withFileTypes: true }); } catch { return; }
    for (const ent of ents) {
      const p = path.join(dir, ent.name);
      if (ent.isDirectory()) { walk(base, p, prefix + ent.name + '-'); continue; }
      if (!ent.name.endsWith('.desktop')) continue;
      const id = prefix + ent.name;
      if (apps.has(id)) continue;
      try {
        const a = desktopToApp(parseDesktop(fs.readFileSync(p, 'utf8')), id, p);
        apps.set(id, a); // null também "ocupa" o id (ex.: o usuário escondeu o app)
      } catch { /* arquivo ilegível */ }
    }
  };
  for (const d of dirs) walk(d, d, '');
  return [...apps.values()].filter(Boolean);
}

// Exec= sem os códigos %f/%u/... e com aspas tratadas (sem shell)
function parseExec(exec) {
  const args = [];
  let cur = '', q = false, esc = false, has = false;
  for (const ch of exec) {
    if (esc) { cur += ch; esc = false; has = true; continue; }
    if (ch === '\\') { esc = true; continue; }
    if (ch === '"') { q = !q; has = true; continue; }
    if (!q && /\s/.test(ch)) { if (has) { args.push(cur); cur = ''; has = false; } continue; }
    cur += ch; has = true;
  }
  if (has) args.push(cur);
  return args.filter((a) => !/^%[a-zA-Z]$/.test(a)).map((a) => a.replace(/%%/g, '%'));
}

// ---------- Windows: menu Iniciar ----------
function scanWindows() {
  return new Promise((resolve) => {
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    execFile(ps, ['-NoProfile', '-NonInteractive', '-Command',
      '[Console]::OutputEncoding=[Text.Encoding]::UTF8; Get-StartApps | Select-Object Name,AppID | ConvertTo-Json -Compress'],
    { windowsHide: true, timeout: 15000, maxBuffer: 8 * 1024 * 1024 }, (err, out) => {
      let list = [];
      if (!err) { try { list = [].concat(JSON.parse(out)); } catch { list = []; } }
      if (!list.length) list = scanStartMenuLnk();
      resolve(list
        .filter((a) => a && a.Name && !/uninstall|desinstal/i.test(a.Name))
        .map((a) => ({ id: a.AppID || a.file, name: a.Name, generic: '', keywords: [], appId: a.AppID, file: a.file })));
    });
  });
}
function scanStartMenuLnk() {
  const roots = [path.join(process.env.ProgramData || 'C:\\ProgramData', 'Microsoft', 'Windows', 'Start Menu', 'Programs'),
    path.join(process.env.APPDATA || '', 'Microsoft', 'Windows', 'Start Menu', 'Programs')];
  const out = [];
  const walk = (d) => {
    let ents; try { ents = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const e of ents) {
      const p = path.join(d, e.name);
      if (e.isDirectory()) walk(p);
      else if (/\.lnk$/i.test(e.name)) out.push({ Name: e.name.replace(/\.lnk$/i, ''), file: p });
    }
  };
  roots.forEach(walk);
  return out;
}

// ---------- busca ----------
// apelidos: palavra genérica -> termos que aparecem em GenericName/Keywords/nome
const DEFAULT_ALIASES = {
  navegador: ['web browser', 'navegador', 'browser', 'firefox', 'chrome', 'chromium', 'edge', 'brave'],
  internet: ['web browser', 'navegador', 'browser'],
  musica: ['music', 'musica', 'audio player', 'spotify', 'player de musica'],
  terminal: ['terminal', 'konsole', 'console'],
  arquivos: ['file manager', 'gerenciador de arquivos', 'dolphin', 'explorer', 'explorador'],
  editor: ['text editor', 'editor de texto', 'kate', 'code', 'notepad', 'bloco de notas'],
  calculadora: ['calculator', 'calculadora', 'kcalc'],
  configuracoes: ['system settings', 'configuracoes', 'settings', 'preferencias'],
  email: ['mail', 'email', 'e mail', 'thunderbird', 'outlook'],
  jogos: ['steam', 'lutris', 'heroic', 'game'],
  video: ['video player', 'reprodutor de video', 'mpv', 'vlc', 'player de video'],
  texto: ['word processor', 'processador de texto', 'writer', 'word'],
  planilha: ['spreadsheet', 'planilha', 'calc', 'excel'],
};

function score(app, q, qWords, aliases) {
  const n = norm(app.name);
  if (!q) return 0;
  if (n === q) return 100;
  const id = norm(app.id.replace(/\.desktop$/, '').split('.').pop());
  if (id === q || id === q.replace(/ /g, '')) return 95;
  if (n.replace(/ /g, '') === q.replace(/ /g, '')) return 92;   // "vs code" = "vscode"
  if (n.startsWith(q + ' ')) return 85;
  const nWords = n.split(' ');
  if (qWords.length && qWords.every((w) => nWords.includes(w))) return 80;
  if (q.length >= 4 && n.includes(q)) return 70;
  if (qWords.some((w) => w.length >= 3 && w === id)) return 72;      // "vs code" -> code.desktop
  const initials = nWords.map((w) => w[0]).join('');
  if (qWords.length >= 2 && qWords.slice(0, -1).every((w) => initials.startsWith(w) || nWords.includes(w)) && nWords.includes(qWords[qWords.length - 1])) return 68;
  const hay = norm([app.generic, ...(app.keywords || [])].join(' '));
  if (q.length >= 4 && hay.split(' ').includes(q)) return 60;
  const al = aliases[q] || aliases[qWords.join(' ')];
  if (al && al.some((t) => n.includes(norm(t)) || hay.includes(norm(t)))) return 55;
  if (qWords.length && qWords.every((w) => w.length >= 3 && (nWords.some((x) => x.startsWith(w)) || hay.includes(w)))) return 50;
  return 0;
}

class AppIndex {
  constructor({ log = console, aliases = {} } = {}) {
    this.log = log;
    this.apps = [];
    this.aliases = { ...DEFAULT_ALIASES, ...aliases };
    this.loadedAt = 0;
  }
  async load(dirs) {
    this.apps = IS_WIN ? await scanWindows() : scanLinux(dirs);
    this.loadedAt = Date.now();
    this.log.info(`[apps] ${this.apps.length} programas no menu`);
    return this.apps.length;
  }
  get(id) { return this.apps.find((a) => a.id === id) || null; }

  // Devolve { best, candidates } — candidates com pontuação igual à melhor = ambíguo
  find(query) {
    const q = norm(query).replace(/^(o|a|os|as)\s+/, '');
    const qWords = words(query);
    const scored = this.apps.map((a) => ({ a, s: score(a, q, qWords, this.aliases) })).filter((x) => x.s > 0)
      .sort((x, y) => y.s - x.s || x.a.name.length - y.a.name.length);
    if (!scored.length) return { best: null, candidates: [] };
    const top = scored[0].s;
    const candidates = scored.filter((x) => x.s === top).map((x) => x.a);
    // nomes iguais (ex.: dois .desktop do mesmo app) não contam como ambiguidade
    const uniq = [...new Map(candidates.map((a) => [norm(a.name), a])).values()];
    return { best: uniq.length === 1 ? uniq[0] : null, candidates: uniq.slice(0, 4), score: top };
  }

  names(limit = 80) { return [...new Set(this.apps.map((a) => a.name))].sort().slice(0, limit); }
}

// Ambiente limpo para o programa aberto (o Electron mexe em algumas variáveis no Linux)
function childEnv() {
  const env = { ...process.env };
  if (env.ORIGINAL_XDG_CURRENT_DESKTOP) env.XDG_CURRENT_DESKTOP = env.ORIGINAL_XDG_CURRENT_DESKTOP;
  for (const k of Object.keys(env)) if (k.startsWith('ORIGINAL_') || k === 'CHROME_DESKTOP' || k.startsWith('CLIPPY_') || k.startsWith('ELECTRON_')) delete env[k];
  return env;
}

// Lança sem shell e sem prender o processo. Para "lançadores" (gio, kioclient) espera eles saírem
// para saber se deu certo; para o programa em si, basta ter iniciado.
function spawnDetached(cmd, args, { waitExit = false } = {}) {
  return new Promise((resolve) => {
    let done = false;
    const end = (v) => { if (!done) { done = true; resolve(v); } };
    let p;
    try { p = spawn(cmd, args, { detached: true, stdio: 'ignore', env: childEnv(), windowsHide: false }); } catch { return end(false); }
    p.on('error', () => end(false));
    p.on('spawn', () => {
      p.unref();
      if (!waitExit) return end(true);
      const t = setTimeout(() => end(true), 4000); // ainda rodando: considera que abriu
      p.on('exit', (code) => { clearTimeout(t); end(code === 0); });
    });
  });
}

// Abre o programa como o menu faria
async function launch(app) {
  if (IS_WIN) {
    if (app.appId) return spawnDetached('explorer.exe', [`shell:AppsFolder\\${app.appId}`]);
    const { shell } = require('electron');
    return (await shell.openPath(app.file)) === '';
  }
  // Linux: gio (respeita Terminal=true, ativação D-Bus etc.) → kioclient → Exec= direto
  if (await spawnDetached('gio', ['launch', app.file], { waitExit: true })) return true;
  if (await spawnDetached('kioclient', ['exec', app.file], { waitExit: true })) return true;
  const args = parseExec(app.exec);
  if (!args.length) return false;
  if (app.terminal) return spawnDetached('konsole', ['-e', ...args]);
  return spawnDetached(args[0], args.slice(1));
}

// ---------- pastas ----------
function userFolders() {
  const home = os.homedir();
  const xdg = {};
  if (!IS_WIN) {
    try {
      const txt = fs.readFileSync(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'user-dirs.dirs'), 'utf8');
      for (const m of txt.matchAll(/^XDG_(\w+)_DIR="([^"]+)"/gm)) xdg[m[1]] = m[2].replace('$HOME', home);
    } catch { /* sem user-dirs */ }
  }
  const pick = (key, ...names) => xdg[key] || names.map((n) => path.join(home, n)).find((p) => fs.existsSync(p)) || null;
  return {
    downloads: pick('DOWNLOAD', 'Downloads', 'Transferências'),
    documentos: pick('DOCUMENTS', 'Documentos', 'Documents'),
    imagens: pick('PICTURES', 'Imagens', 'Pictures'),
    musicas: pick('MUSIC', 'Músicas', 'Music'),
    videos: pick('VIDEOS', 'Vídeos', 'Videos'),
    'area de trabalho': pick('DESKTOP', 'Área de trabalho', 'Desktop', 'Área de Trabalho'),
    pessoal: home,
  };
}
const FOLDER_ALIASES = {
  download: 'downloads', downloads: 'downloads', baixados: 'downloads', transferencias: 'downloads',
  documento: 'documentos', documentos: 'documentos', imagem: 'imagens', imagens: 'imagens', fotos: 'imagens',
  musica: 'musicas', musicas: 'musicas', video: 'videos', videos: 'videos',
  'area de trabalho': 'area de trabalho', desktop: 'area de trabalho', home: 'pessoal', pessoal: 'pessoal', 'minha pasta': 'pessoal', inicio: 'pessoal',
};
function findFolder(query) {
  const q = norm(query).replace(/^(a|minha|de|da)\s+/, '').replace(/^pasta\s+(de\s+|da\s+|do\s+)?/, '');
  const key = FOLDER_ALIASES[q] || FOLDER_ALIASES[q.replace(/s$/, '')];
  if (!key) return null;
  const p = userFolders()[key];
  return p ? { key, path: p } : null;
}
async function openFolder(p) {
  const { shell } = require('electron');
  return (await shell.openPath(p)) === '';
}

// ---------- política de confirmação ----------
// source: 'user' (você digitou o comando) | 'ai' (a IA escolheu)
// policy: 'firstAI' (padrão) | 'alwaysAI' | 'never'
function decide({ source, policy = 'firstAI', trusted = [], id }) {
  if (source === 'user' || policy === 'never') return 'launch';
  if (policy === 'alwaysAI') return 'ask';
  return trusted.includes(id) ? 'launch' : 'askTrust';
}

module.exports = { AppIndex, launch, parseExec, parseDesktop, desktopToApp, scanLinux, norm, findFolder, openFolder, userFolders, decide };

// Processo principal: janela transparente, menu, bandeja, regra do KWin, context-watcher
// e (v1.2) posição/física, conversa, humor, amizade, eventos, pomodoro, lembretes e ferramentas.
// No Linux roda via XWayland (--ozone-platform=x11) para poder posicionar a janela, deixá-la
// sempre no topo, transparente e com clique passando através.
'use strict';
const { app, BrowserWindow, ipcMain, Menu, Tray, screen, nativeImage, session, clipboard, globalShortcut } = require('electron');
const fs = require('fs');
const net = require('net');
const os = require('os');
const path = require('path');
const { pathToFileURL } = require('url');
const IS_WIN = process.platform === 'win32';
const IS_LINUX = process.platform === 'linux';

// ---------- garantir XWayland ----------
// A plataforma (X11/Wayland) é escolhida muito cedo pelo Chromium. Se o app foi aberto
// sem --ozone-platform=x11 numa sessão Wayland (ex.: AppImage com dois cliques),
// reinicia a si mesmo com a flag.
if (IS_LINUX && process.env.WAYLAND_DISPLAY && !process.argv.includes('--ozone-platform=x11') && !process.env.CLIPPY_RELAUNCHED) {
  process.env.CLIPPY_RELAUNCHED = '1';
  const args = process.argv.slice(1).concat('--ozone-platform=x11');
  app.relaunch(process.env.APPIMAGE ? { execPath: process.env.APPIMAGE, args } : { args });
  app.exit(0);
}

// ---------- flags que precisam vir antes do app ficar pronto ----------
if (IS_LINUX) {
  app.commandLine.appendSwitch('ozone-platform', 'x11');
  app.commandLine.appendSwitch('class', 'clippy-companion');      // WM_CLASS no X11
  app.commandLine.appendSwitch('enable-transparent-visuals');
}
if (IS_WIN) app.setAppUserModelId('io.github.clippy.Companion');
// Nada de rede: desliga tudo que o Chromium faria em segundo plano
for (const sw of ['disable-background-networking', 'disable-component-update', 'disable-domain-reliability', 'no-pings', 'disable-sync']) app.commandLine.appendSwitch(sw);
app.commandLine.appendSwitch('disable-features', 'SpellcheckService,OptimizationHints,MediaRouter,AutofillServerCommunication');
if (IS_LINUX && !process.env.CLIPPY_GPU) app.disableHardwareAcceleration(); // transparência mais confiável no XWayland
app.setName('clippy-companion');

const ROOT = path.join(__dirname, '..', '..');
const VIEWER = process.argv.includes('--viewer');
const USER_DIR = IS_WIN
  ? path.join(process.env.APPDATA || path.join(os.homedir(), 'AppData', 'Roaming'), 'clippy-companion')
  : path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'clippy-companion');
app.setPath('userData', VIEWER ? USER_DIR + '-viewer' : USER_DIR);

const log = {
  info: (...a) => console.log(new Date().toISOString().slice(11, 19), ...a),
  warn: (...a) => console.warn(new Date().toISOString().slice(11, 19), ...a),
};

// Config: ~/.config/clippy-companion/<arquivo> tem prioridade sobre a do pacote
function loadJSON(name) {
  for (const p of [path.join(USER_DIR, name), path.join(ROOT, 'config', name)]) {
    try { if (fs.existsSync(p)) return JSON.parse(fs.readFileSync(p, 'utf8')); }
    catch (e) { log.warn(`[config] erro em ${p}: ${e.message}`); }
  }
  throw new Error(`config ${name} não encontrada`);
}

const { FRAME_W, FRAME_H } = require('../spritesheet');
const Settings = require('./settings');
const autostart = require('./autostart');
const kwinRules = require('./kwin-rules');
const { Director } = require('./director');
const { Placement } = require('./placement');
const { Mood, Friendship, ClickSpam } = require('./mood');
const calendar = require('./calendar');
const { Pomodoro } = require('./pomodoro');
const { Reminders, describe } = require('./reminders');
const { Assistant, TOOLS } = require('./assistant');
const apps = require('./apps');
const { AskWindow } = require('./ask-window');
const { createCommandHandler } = require('./commands');
const { createPlay } = require('./play');
const { Achievements, updateStreak } = require('./achievements');
const { Routine, Startle, Spree, ymd } = require('./reactions');
const tools = require('./tools');
const { ContextWatcher } = require('../context-watcher');
const { KWinBridge } = require('../context-watcher/kwin-bridge');
const { WinHelper } = require('../context-watcher/win-helper');

let settings, contexts, phrases, sheetMeta, personality, calendarCfg, assistantCfg;
let win = null, viewerWin = null, tray = null;
let bus = null, kwin = null, winHelper = null, watcher = null, director = null;
let placement = null, mood = null, friendship = null, clickSpam = null, pomodoro = null, reminders = null, assistant = null, ask = null;
let handleCommand = null;
let appIndex = null;
let quitting = false;
let hiddenTemp = null;        // timer do "Esconder por 10 min"
let hiddenByActivity = false; // jogando / tela cheia
let sulking = null;           // foi embora irritado (cliques demais)
let shapeRects = [];          // forma atual (coords da janela, DIP)
let dragStart = null;
let lastLook = null;
let clippyLogical = null;     // geometria da janela do Clippy segundo o KWin (px lógicos)
let lastFiredReminder = null;
let currentActivity = { id: 'default', label: '…', reaction: {} };
let sentActivityKey = '';
let lastMood = 'neutro';
// v1.3
let smalltalk = { intents: [] }, achievementsCfg = { list: [] };
let play = null, achievements = null, routine = null, startle = null, spree = null;
let lastPetSpeech = 0, petCount = 0, makeUpUntil = 0, lastStartleSpeech = 0;

// ---------- layout da janela ----------
const BALLOON_W = 270, BALLOON_H = 190;
function layout(scale) {
  const sw = Math.round(FRAME_W * scale), sh = Math.round(FRAME_H * scale);
  const w = Math.max(sw, BALLOON_W) + 6;
  const h = sh + BALLOON_H;
  return { scale, w, h, sw, sh, spriteX: w - sw, spriteY: h - sh, balloonW: BALLOON_W, balloonH: BALLOON_H };
}

function send(ch, data) {
  if (win && !win.isDestroyed()) win.webContents.send(ch, data);
}

const canMove = () => !!win && win.isVisible() && !hiddenTemp && !hiddenByActivity && !quitting && !sulking;

// ---------- janela do Clippy ----------
function createWindow() {
  const L = layout(settings.get('scale'));
  const wa = screen.getPrimaryDisplay().workArea;
  win = new BrowserWindow({
    width: L.w, height: L.h,
    x: wa.x + wa.width - L.w - 12, y: wa.y + wa.height - L.h - 4,
    title: 'Clippy',
    transparent: true, backgroundColor: '#00000000', frame: false, hasShadow: false,
    resizable: false, maximizable: false, minimizable: false, fullscreenable: false,
    alwaysOnTop: true, skipTaskbar: true, focusable: false, show: false,
    icon: path.join(ROOT, 'assets', 'icon.png'),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true, nodeIntegration: false, sandbox: true,
      backgroundThrottling: false, spellcheck: false,
    },
  });
  win.setAlwaysOnTop(true, 'screen-saver');
  win.setVisibleOnAllWorkspaces(true);
  win.loadFile(path.join(ROOT, 'src', 'renderer', 'index.html'));
  forwardRendererLogs(win.webContents, 'clippy');
  win.once('ready-to-show', () => {
    log.info('[janela] pronta e visível');
    win.showInactive();
    applyClickThroughMode();
    send('mood', mood.profile());
  });
  win.on('closed', () => { win = null; });
}

// Erros do renderer aparecem no terminal (ajuda no diagnóstico); nunca inclui títulos/músicas
function forwardRendererLogs(wc, name) {
  wc.on('console-message', (...args) => {
    const e = args[0] || {};
    const level = typeof args[1] === 'number' ? args[1] : ({ verbose: 0, info: 1, warning: 2, error: 3 }[e.level] ?? 1);
    const msg = typeof args[2] === 'string' ? args[2] : e.message;
    const line = typeof args[3] === 'number' ? args[3] : e.lineNumber;
    const src = (typeof args[4] === 'string' ? args[4] : e.sourceId) || '';
    if (level >= 2) log.warn(`[${name}] ${msg} (${path.basename(src)}:${line})`);
  });
  wc.on('preload-error', (_e, p, err) => log.warn(`[${name}] erro no preload: ${err && err.message}`));
  wc.on('render-process-gone', (_e, d) => log.warn(`[${name}] renderer encerrou: ${d.reason} (${d.exitCode})`));
  wc.on('did-fail-load', (_e, code, desc, url) => log.warn(`[${name}] falha ao carregar ${url}: ${desc} (${code})`));
}

function applyClickThroughMode() {
  if (!win) return;
  win.setIgnoreMouseEvents(settings.get('clickThrough') === 'cursor');
}

function setScale(scale) {
  settings.set('scale', scale);
  if (!win) return;
  const b = win.getBounds();
  const L = layout(scale);
  win.setBounds({ x: b.x + b.width - L.w, y: b.y + b.height - L.h, width: L.w, height: L.h }); // mantém o canto inferior direito
  send('layout', L);
  refreshMenus();
}

// ---------- coordenadas: KWin (px lógicos) / Windows (px físicos) -> DIP do Electron ----------
function logicalToDip(g) {
  if (!g) return null;
  if (IS_WIN) {
    const r = screen.screenToDipRect(null, { x: g.x, y: g.y, width: g.w, height: g.h });
    return { ...g, x: r.x, y: r.y, w: r.width, h: r.height };
  }
  if (clippyLogical && win) {
    // KWin e XWayland usam a mesma origem; só a escala pode diferir (largura lógica / largura em DIP)
    const L = layout(settings.get('scale'));
    const ratio = clippyLogical.w / L.w || 1;
    return { ...g, x: g.x / ratio, y: g.y / ratio, w: g.w / ratio, h: g.h / ratio };
  }
  return g; // sem referência: assume 1:1 (escala 100% ou "aplicativos X11 aplicam a escala")
}

// ---------- olhos seguindo o cursor ----------
function dir8(dx, dy) {
  const a = (Math.atan2(dy, dx) * 180) / Math.PI; // 0 = direita, 90 = baixo
  const dirs = ['right', 'downRight', 'down', 'downLeft', 'left', 'upLeft', 'up', 'upRight'];
  return dirs[(Math.round(a / 45) + 8) % 8];
}

// Ponto em coordenadas lógicas (KWin) + geometria da janela -> direção de olhar
function handleCursor(px, py, g, near) {
  if (!win || !win.isVisible()) return;
  const L = layout(settings.get('scale'));
  if (!g) { const b = win.getBounds(); g = { x: b.x, y: b.y, w: b.width, h: b.height }; } // KWin não achou a janela
  const ratio = g.w / L.w; // px lógicos por DIP (lida com escala do XWayland)
  const lx = (px - g.x) / ratio, ly = (py - g.y) / ratio; // cursor em coords da janela
  const inside = shapeRects.some((r) => lx >= r.x && lx < r.x + r.width && ly >= r.y && ly < r.y + r.height);

  if (settings.get('clickThrough') === 'cursor' && !dragStart) win.setIgnoreMouseEvents(!inside);

  const ex = L.spriteX + L.sw * 0.42, ey = L.spriteY + L.sh * 0.3; // região dos olhos
  const dx = lx - ex, dy = ly - ey;
  const dist = Math.hypot(dx, dy);
  if (startle && reactionOn('startle') && !inside && !dragStart && startle.feed(dx, dy)) onStartle();
  let dir = null;
  if (near !== false && !inside && dist > 18 * L.scale && dist < 420) dir = dir8(dx, dy);
  if (dir !== lastLook) { lastLook = dir; send('look', { dir }); }
}

let cursorPoll = null;
function stopCursorFallback() { if (cursorPoll) { clearInterval(cursorPoll); cursorPoll = null; } }
function startCursorFallback() {
  if (cursorPoll) return;
  // Linux sem o script do KWin: o XWayland só sabe a posição do cursor sobre janelas X11 ("melhor esforço").
  // No Windows a posição global do cursor sempre está disponível: este é o caminho normal.
  cursorPoll = setInterval(() => {
    if (!win || !win.isVisible()) return;
    const p = screen.getCursorScreenPoint();
    const b = win.getBounds();
    handleCursor(p.x, p.y, { x: b.x, y: b.y, w: b.width, h: b.height }, true);
  }, IS_WIN ? 150 : 250);
}

// ---------- humor e amizade ----------
function friendshipName(lv = friendship.level) {
  const n = (personality.friendship && personality.friendship.names) || [];
  return n[Math.min(lv, n.length - 1)] || String(lv);
}
function gainXp(kind) {
  const r = friendship.add(kind);
  settings.set('friendship', friendship.state());
  if (r.levelUp) {
    mood.bump('levelUp');
    director.say('levelUp', { manual: true, vars: { level: friendshipName(r.level) }, animation: 'congratulate' });
    refreshMenus();
  }
}
function moodChanged() {
  const p = mood.profile();
  if (p.mood !== lastMood) {
    lastMood = p.mood;
    send('mood', p);
    log.info(`[humor] ${p.mood}`);
    refreshMenus();
  }
}

// ---------- v1.3: estatísticas, conquistas e reações ----------
function reactionOn(id) {
  const o = settings.get('reactions') || {};
  if (id in o) return !!o[id];
  const r = contexts.reactions && contexts.reactions[id];
  return !!(r && r.enabled);
}
function reactionCfg(id) { return (contexts.reactions && contexts.reactions[id]) || {}; }
function saveProgress() { settings.set('progress', achievements.state()); }
function stat(name, n = 1) { if (!achievements) return; achievements.add(name, n); saveProgress(); }
function trigger(id) { if (!achievements) return; if (achievements.trigger(id).length) saveProgress(); }
function onUnlock(a) {
  log.info(`[conquista] ${a.id}`);
  mood && mood.bump('levelUp');
  setTimeout(() => director.say('achievement', { manual: true, vars: { name: a.name, desc: a.desc }, animation: 'congratulate' }), 2600);
  refreshMenus();
}
// hora da interação → conquistas de corujão / madrugador
function interacted() {
  const h = new Date().getHours();
  if (h < 4) trigger('corujao');
  else if (h >= 4 && h < 6) trigger('madrugador');
}
function dailyStats() {
  const now = new Date();
  const today = ymd(now);
  const y = new Date(now.getFullYear(), now.getMonth(), now.getDate() - 1);
  const st = updateStreak(settings.get('streak'), today, ymd(y));
  settings.set('streak', st);
  achievements.max('streak', st.streak);
  achievements.max('days', friendship.state().days || 0);
  saveProgress();
}
function statsText() {
  const s = achievements.stats;
  const st = settings.get('streak') || {};
  const fs_ = friendship.state();
  const lines = [
    `📎 Amizade: ${friendshipName()} (nível ${friendship.level}, ${fs_.xp} xp)`,
    `📅 ${fs_.days || 1} dia${(fs_.days || 1) === 1 ? '' : 's'} juntos • sequência: ${st.streak || 1}`,
    `🖱️ ${s.clicks || 0} cliques • ${s.pets || 0} carinhos • ${s.tickles || 0} cócegas`,
    `🚀 ${s.throws || 0} arremessos • ${s.shakes || 0} sacudidas`,
    `💬 ${s.chats || 0} conversas • ${s.jokes || 0} piadas • ${s.riddles || 0} charadas`,
    `🍅 ${s.pomodoros || 0} pomodoros • ⏰ ${s.reminders || 0} lembretes`,
    `🎮 ${s.rpsWins || 0}/${s.rpsGames || 0} vitórias no jokenpô • ${s.guessWins || 0} números adivinhados`,
    `🏆 ${achievements.count}/${achievements.total} conquistas`,
  ];
  return lines.join('\n');
}
function onPet() {
  if (!reactionOn('pet')) return;
  const cfg = reactionCfg('pet');
  const now = Date.now();
  log.info('[reação] carinho');
  mood.bump('pet'); gainXp('pet'); stat('pets'); interacted(); moodChanged();
  if (now < makeUpUntil) { makeUpUntil = 0; trigger('fazendoAsPazes'); director.say('makeUp', { manual: true, animation: 'congratulate' }); lastPetSpeech = now; return; }
  petCount = now - lastPetSpeech < 120000 ? petCount + 1 : 1;
  send('react', { animation: cfg.animation || 'idleEyesClosed' });
  if (now - lastPetSpeech > (cfg.cooldownMs || 20000) && Math.random() < (cfg.speakChance != null ? cfg.speakChance : 0.6)) {
    lastPetSpeech = now;
    director.say(petCount >= 3 ? 'pet_again' : 'pet', { manual: true, animation: cfg.animation || 'idleEyesClosed' });
  }
}
function onTickle() {
  if (!reactionOn('tickle')) return;
  log.info('[reação] cócegas');
  mood.bump('tickle'); gainXp('tickle'); stat('tickles'); interacted(); moodChanged();
  director.say('tickle', { manual: true, animation: reactionCfg('tickle').animation || 'sideToSide', ms: 4000 });
}
function onStartle() {
  const cfg = reactionCfg('startle');
  log.info('[reação] susto');
  mood.bump('startle'); moodChanged();
  const now = Date.now();
  if (now - lastStartleSpeech > 180000 && Math.random() < (cfg.speakChance != null ? cfg.speakChance : 0.35)) {
    lastStartleSpeech = now;
    director.say('startle', { manual: true, animation: cfg.animation || 'surprised', ms: 3500 });
  } else send('react', { animation: cfg.animation || 'surprised' });
}
function doTrick(name) { mood.bump('trick'); gainXp('trick'); moodChanged(); send('cmd', { cmd: 'trick', name }); }
function routineCheck() {
  if (!routine) return;
  const act = effectiveActivity().id;
  const active = !['idle', 'gaming', 'video', 'pomodoroFocus'].includes(act);
  const it = routine.due(new Date(), { active });
  if (!it) return;
  if (director.say(it.phrases, { animation: it.animation })) {
    routine.mark(it.id);
    settings.set('routineDone', { ...routine.done });
    log.info(`[rotina] ${it.id}`);
  }
}
function routineItems() {
  const r = contexts.routine || {};
  return Object.entries(r).filter(([k]) => !k.startsWith('_')).map(([k, c]) => ({
    label: c.label || k, type: 'checkbox', checked: routineOn(k, c),
    click: (i) => { settings.set('routine', { ...(settings.get('routine') || {}), [k]: i.checked }); refreshMenus(); },
  }));
}
function routineOn(id, c) { const o = settings.get('routine') || {}; return id in o ? !!o[id] : !!(c && c.enabled); }

// ---------- atividade efetiva (pomodoro tem prioridade sobre o que o watcher detectou) ----------
function effectiveActivity() {
  if (pomodoro && pomodoro.state === 'focus') return { id: 'pomodoroFocus', label: 'Pomodoro: foco', reaction: { sustain: 'writing', random: [] } };
  if (pomodoro && pomodoro.state === 'break') return { id: 'pomodoroBreak', label: 'Pomodoro: pausa', reaction: { sustain: 'sleep', random: [] } };
  return currentActivity;
}
function pushActivity(prev) {
  const a = effectiveActivity();
  const key = a.id + JSON.stringify(a.reaction || {});
  if (key === sentActivityKey) return;
  sentActivityKey = key;
  const r = a.reaction || {};
  if (!r.hideWindow && hiddenByActivity) {
    hiddenByActivity = false;
    if (win && !hiddenTemp && !sulking) { win.showInactive(); log.info('[janela] mostrada de novo'); }
  }
  send('activity', { id: a.id, prev, reaction: r });
}

function onActivity(a) {
  const prev = currentActivity.id;
  if (prev === 'idle' && a.id !== 'idle' && routine) routine.resetIntervals();
  currentActivity = a;
  log.info(`[atividade] ${a.prev || '-'} -> ${a.id}`);
  pushActivity(prev);
  director && director.onActivity(a, settings.get('contextual'));
  refreshMenus();
}

// ---------- eventos ----------
function eventEnabled(name) {
  const o = settings.get('events') || {};
  if (name in o) return !!o[name];
  const e = contexts.events && contexts.events[name];
  return !!(e && e.enabled);
}
function onEvent(name, data = {}) {
  if (!eventEnabled(name)) return;
  log.info(`[evento] ${name}`); // só o nome; nunca conteúdo
  mood.bump('event');
  director.onEvent(name, data, { assistantOn: settings.get('assistant') });
}
// clippy-notify: "git-commit" -> gitCommit; desconhecido -> custom
function onNotify(m) {
  const ev = String(m.event || 'custom').replace(/[-_](\w)/g, (_, c) => c.toUpperCase()).slice(0, 40);
  const known = contexts.events && contexts.events[ev] && ev !== 'custom';
  onEvent(known ? ev : 'custom', { event: m.event, text: String(m.text || '').slice(0, 80) });
}

// ---------- ações dos botões do balão ----------
function handleAction(action) {
  if (!action) return;
  const [kind, ...rest] = String(action).split(':');
  const arg = rest.join(':');
  mood.bump('choice'); gainXp('choice');
  switch (kind) {
    case 'dismiss': break;
    case 'fun': {
      const [what, ...more] = arg.split(':');
      const extra = more.join(':');
      switch (what) {
        case 'joke': play.joke(); break;
        case 'punch': play.punch(extra); break;
        case 'fact': play.fact(); break;
        case 'riddle': play.riddle(); break;
        case 'answer': play.answer(); break;
        case 'guess': play.guessStart(); break;
        case 'guessQuit': play.guessQuit(); break;
        case 'motivation': play.motivation(); break;
        case 'wordcount': play.wordcount(); break;
        case 'achievements': play.achievements(); break;
        case 'stats': play.stats(); break;
        case 'dice': { const d = require('./fun').parseDice(extra || 'd6'); if (d) play.dice(d); break; }
        default: log.warn('[ação] fun desconhecida:', what);
      }
      break;
    }
    case 'rps': if (arg === 'menu') play.rpsMenu(); else play.rps(arg); break;
    case 'snoozeText': { // "Me lembra em 15 min" de um balão: snoozeText:<min>:<texto>
      const [min, ...t] = arg.split(':');
      const it = reminders.add({ at: Date.now() + (parseInt(min, 10) || 10) * 60000, text: t.join(':') || 'lembrete' });
      director.sayText(`Combinado, te lembro ${describe(it.at)}.`, { ms: 4000 });
      break;
    }
    case 'mute':
      director.mute(arg);
      director.sayText('Combinado, não falo mais disso. (Dá para reativar no menu.)');
      refreshMenus();
      break;
    case 'tips': director.tip(arg || 'default'); break;
    case 'pomodoro':
      if (arg === 'start' || arg === 'focus') arg === 'start' ? pomodoro.start() : pomodoro.focus();
      else if (arg === 'break') pomodoro.startBreak();
      else if (arg === 'skip') pomodoro.skip();
      else if (arg === 'extend') pomodoro.extend(5);
      else if (arg === 'stop') pomodoro.stop();
      break;
    case 'ask': openAsk(''); break;
    case 'remind': openAsk('me lembra '); break;
    case 'copy': clipboard.writeText(arg); break;
    case 'open':      // "Abrir" depois de perguntar (modo "sempre perguntar")
    case 'pick': {    // escolheu um entre vários (comando digitado)
      const a = appIndex.get(arg); if (a) { log.info(`[apps] abrindo ${a.id}`); apps.launch(a).then((ok) => director.sayText(ok ? `Abrindo ${a.name}!` : `Não consegui abrir o ${a.name}.`, { animation: ok ? 'explain' : undefined, ms: 4000 })); }
      break;
    }
    case 'pickAI': { const a = appIndex.get(arg); if (a) openApp(a, 'ai'); break; }
    case 'openTrust': { // primeira vez que a IA abre este programa: lembra para não perguntar de novo
      const a = appIndex.get(arg);
      if (a) {
        settings.set('appTrusted', [...new Set([...(settings.get('appTrusted') || []), a.id])]);
        log.info(`[apps] abrindo ${a.id} (confirmado)`);
        apps.launch(a).then((ok) => director.sayText(ok ? `Abrindo ${a.name}!` : `Não consegui abrir o ${a.name}.`, { animation: ok ? 'explain' : undefined, ms: 4000 }));
        refreshMenus();
      }
      break;
    }
    case 'snooze':
      if (lastFiredReminder) {
        const it = reminders.snooze(lastFiredReminder, (parseInt(arg, 10) || 10) * 60000);
        director.sayText(`Ok, te lembro ${describe(it.at)}.`);
      }
      break;
    case 'explainClipboard': {
      const t = clipboard.readText().slice(0, 4000); // lido só agora, porque o usuário pediu
      if (settings.get('assistant') && t) chat(`Explique de forma simples e curta este erro e sugira o que fazer:\n\n${t}`);
      else director.say('ev_clipboardError_nochat', { manual: true });
      break;
    }
    default: log.warn('[ação] desconhecida:', kind);
  }
}

// ---------- abrir programas e pastas ----------
async function openApp(app, source) {
  const decision = apps.decide({ source, policy: settings.get('appConfirm'), trusted: settings.get('appTrusted') || [], id: app.id });
  if (decision === 'ask') { director.sayText(`Abrir ${app.name}?`, { choices: [{ label: 'Abrir', action: `open:${app.id}` }, { label: 'Não', action: 'dismiss' }] }); return; }
  if (decision === 'askTrust') {
    director.sayText(`Posso abrir o ${app.name}? (Depois da primeira vez eu não pergunto mais.)`, { choices: [{ label: 'Abrir', action: `openTrust:${app.id}` }, { label: 'Não', action: 'dismiss' }] });
    return;
  }
  log.info(`[apps] abrindo ${app.id} (${source === 'ai' ? 'pedido pela IA' : 'comando'})`);
  const ok = await apps.launch(app);
  if (ok) stat('appsOpened');
  if (ok) director.sayText(`Abrindo ${app.name}!`, { animation: 'explain', ms: 4000 });
  else director.sayText(`Não consegui abrir o ${app.name}. 😕`);
}

async function openByName(name, source) {
  if (!settings.get('openApps')) { director.sayText('Abrir programas está desligado (menu > Abrir programas).'); return; }
  let r = appIndex.find(name);
  if (!r.candidates.length && Date.now() - appIndex.loadedAt > 30000) { await appIndex.load(); r = appIndex.find(name); } // instalou algo novo?
  const shown = String(name).replace(/^(o|a|os|as)\s+/i, '').replace(/\s+(pra|para)\s+mim$/i, '').slice(0, 40);
  if (!r.candidates.length) { log.info('[apps] nenhum programa encontrado'); director.sayText(`Não achei nenhum programa chamado "${shown}" no menu.`); return; }
  if (!r.best) {
    // ambíguo: você escolhe (escolher é o próprio pedido, então não pergunta de novo)
    director.sayText('Qual deles?', { choices: [...r.candidates.map((a) => ({ label: a.name, action: `${source === 'ai' ? 'pickAI' : 'pick'}:${a.id}` })), { label: 'Nenhum', action: 'dismiss' }] });
    return;
  }
  await openApp(r.best, source);
}

async function openFolderByName(name) {
  if (!settings.get('openApps')) { director.sayText('Abrir programas está desligado (menu > Abrir programas).'); return; }
  const f = apps.findFolder(name);
  if (!f) { director.sayText(`Não sei que pasta é "${String(name).slice(0, 40)}". Tente: downloads, documentos, imagens, músicas, vídeos, área de trabalho.`); return; }
  const ok = await apps.openFolder(f.path);
  director.sayText(ok ? `Abrindo a pasta ${f.key}!` : 'Não consegui abrir a pasta.', { animation: ok ? 'explain' : undefined, ms: 4000 });
}

// ---------- chat com IA local ----------
let chatSeq = 0;
function chatContext() {
  const parts = [`atividade do usuário: ${effectiveActivity().label || currentActivity.id}`, `seu humor: ${mood.profile().label}`, `amizade: ${friendshipName()}`];
  if (settings.get('shareContext') && watcher && watcher.signals) {
    const s = watcher.signals;
    if (s.window && s.window.title) parts.push(`janela ativa: ${s.window.title.slice(0, 120)}`);
    if (s.media && s.media.playing) parts.push(`tocando: ${s.media.artist} - ${s.media.title}`);
  }
  parts.push(`agora: ${new Date().toLocaleString('pt-BR')}`);
  return parts.join('; ');
}
async function chat(text) {
  if (assistant.busy) { director.sayText('Calma, ainda estou pensando na anterior!'); return; }
  const id = `c${++chatSeq}`;
  mood.bump('chat'); gainXp('chat'); stat('chats'); interacted();
  send('say', { id, text: '…', stream: true, animation: 'atom', manual: true, ms: 120000 });
  let lastPush = 0;
  try {
    const toolsOn = settings.get('openApps') && appIndex && appIndex.apps.length;
    const final = await assistant.ask(text, {
      context: chatContext(),
      tools: toolsOn ? TOOLS : undefined,
      toolsHint: toolsOn ? `Você pode abrir programas e pastas com as ferramentas abrir_programa e abrir_pasta, só quando o usuário pedir. Programas instalados: ${appIndex.names(80).join(', ')}.` : '',
      onToolCall: (name, args) => {
        log.info(`[chat] IA pediu: ${name}`);
        if (name === 'abrir_programa' && args.nome) openByName(String(args.nome), 'ai');
        else if (name === 'abrir_pasta' && args.nome) openFolderByName(String(args.nome));
      },
      onDelta: (t) => { const now = Date.now(); if (now - lastPush > 90) { lastPush = now; send('say-update', { id, text: t }); } },
    });
    if (final) send('say-update', { id, text: final, done: true, ms: Math.min(40000, 6000 + final.length * 70) });
    else send('say-update', { id, text: '', done: true, ms: 1 }); // só abriu algo: o balão de "Abrindo…" já apareceu
  } catch (e) {
    log.warn('[chat]', e.code || '', e.message);
    send('say-update', { id, text: '', done: true, ms: 1 });
    if (e.code === 'MODEL') director.say('chat_model_missing', { manual: true, vars: { name: assistant.cfg.model } });
    else if (e.code === 'TIMEOUT') director.sayText('Demorei demais para pensar... tenta de novo?');
    else director.say('chat_down', { manual: true });
  }
  moodChanged();
}

// ---------- caixa de pergunta ----------
function openAsk(prefill) {
  if (!win || !win.isVisible()) return;
  ask.open(prefill);
}

// ---------- menu (botão direito e bandeja) ----------
function eventItems() {
  const evs = contexts.events || {};
  return Object.entries(evs).filter(([k]) => !k.startsWith('_')).map(([k, e]) => ({
    label: e.label || k, type: 'checkbox', checked: eventEnabled(k),
    click: (i) => { const o = { ...(settings.get('events') || {}) }; o[k] = i.checked; settings.set('events', o); refreshMenus(); },
  }));
}

function buildMenu() {
  const scale = settings.get('scale');
  const contextual = settings.get('contextual');
  const label = contextual ? (watcher && watcher.running ? watcher.activityLabel() : '…') : 'modo contextual desligado';
  const pl = settings.get('placement');
  const muted = settings.get('muted') || [];
  const models = assistantCfg.models || [assistantCfg.model];
  const curModel = settings.get('assistantModel') || assistantCfg.model;
  const shortcut = settings.get('shortcut');
  return Menu.buildFromTemplate([
    { label: 'Animar', click: () => send('cmd', { cmd: 'animate' }) },
    { label: 'Dizer algo', click: () => director.say('click', { manual: true }) },
    { label: `Perguntar ao Clippy…  (${shortcut})`, click: () => openAsk('') },
    { type: 'separator' },
    {
      label: 'Onde ficar',
      submenu: [
        { label: 'Canto fixo', type: 'radio', checked: pl === 'corner', click: () => { placement.setMode('corner'); refreshMenus(); } },
        { label: 'Sentar na janela ativa', type: 'radio', checked: pl === 'perch', click: () => { placement.setMode('perch'); refreshMenus(); } },
        { label: 'Passear', type: 'radio', checked: pl === 'roam', click: () => { placement.setMode('roam'); refreshMenus(); } },
        { type: 'separator' },
        { label: 'Passear agora', click: () => placement.roamNow() },
      ],
    },
    {
      label: pomodoro.active ? `Pomodoro: ${pomodoro.label()}` : 'Pomodoro',
      submenu: pomodoro.active
        ? [{ label: 'Pular etapa', click: () => pomodoro.skip() }, { label: 'Parar', click: () => pomodoro.stop() }]
        : [{ label: `Começar (${pomodoro.cfg.focusMin}/${pomodoro.cfg.breakMin} min)`, click: () => pomodoro.start() }],
    },
    {
      label: `Lembretes (${reminders.list.length})`,
      submenu: [
        { label: 'Novo lembrete…', click: () => openAsk('me lembra ') },
        ...(reminders.list.length ? [{ type: 'separator' }] : []),
        ...reminders.list.slice(0, 15).map((r) => ({
          label: `${describe(r.at)} — ${r.text.slice(0, 40)}`,
          submenu: [{ label: 'Cancelar este lembrete', click: () => reminders.cancel(r.id) }],
        })),
      ],
    },
    {
      label: 'Diversão',
      submenu: [
        { label: 'Me conta uma piada', click: () => play.joke() },
        { label: 'Uma curiosidade', click: () => play.fact() },
        { label: 'Uma charada', click: () => play.riddle() },
        { type: 'separator' },
        { label: 'Pedra, papel, tesoura', click: () => play.rpsMenu() },
        { label: 'Adivinhar o número', click: () => play.guessStart() },
        { label: 'Cara ou coroa', click: () => play.coin() },
        { label: 'Rolar um d20', click: () => play.dice({ n: 1, sides: 20, mod: 0 }) },
        { label: 'Bola 8 mágica…', click: () => openAsk('bola 8: ') },
        { type: 'separator' },
        { label: 'Faz um truque!', click: () => play.trick('random') },
        { label: 'Dança!', click: () => play.trick('dance') },
        { label: 'Canta uma música', click: () => play.sing() },
        { label: 'Me elogia', click: () => play.compliment() },
        { type: 'separator' },
        { label: 'Estatísticas', click: () => play.stats() },
        { label: `Conquistas (${achievements.count}/${achievements.total})`, click: () => play.achievements() },
      ],
    },
    {
      label: 'Ferramentas',
      submenu: [
        { label: 'Formatar JSON da área de transferência', click: () => handleCommand('formatar json') },
        { label: 'Calculadora…', click: () => openAsk('') },
        { label: 'Converter unidades…', click: () => openAsk('10 km em milhas') },
        { label: 'Timer…', click: () => openAsk('timer 5 min') },
        { label: 'Contar palavras do texto copiado', click: () => play.wordcount() },
        { label: 'Texto copiado em MAIÚSCULAS', click: () => play.transform('maiusculas') },
        { label: 'Texto copiado em minúsculas', click: () => play.transform('minusculas') },
        { label: 'Tirar acentos do texto copiado', click: () => play.transform('semAcentos') },
        { label: 'Gerar senha forte (copia)', click: () => play.password(16) },
      ],
    },
    {
      label: 'Conversa',
      submenu: [
        { label: 'Chat com IA local (Ollama)', type: 'checkbox', checked: settings.get('assistant'), click: (i) => { settings.set('assistant', i.checked); refreshMenus(); } },
        { label: 'Compartilhar mais contexto com a IA local', type: 'checkbox', checked: settings.get('shareContext'), click: (i) => { settings.set('shareContext', i.checked); refreshMenus(); } },
        { label: 'Modelo', submenu: models.map((m) => ({ label: m, type: 'radio', checked: m === curModel, click: () => { settings.set('assistantModel', m); assistant.cfg.model = m; refreshMenus(); } })) },
        { label: 'Esquecer a conversa', click: () => { assistant.reset(); director.sayText('Pronto, esqueci tudo. Quem é você mesmo?'); } },
      ],
    },
    {
      label: 'Abrir programas',
      submenu: [
        { label: 'Permitir abrir programas e pastas', type: 'checkbox', checked: settings.get('openApps'), click: (i) => { settings.set('openApps', i.checked); refreshMenus(); } },
        { type: 'separator' },
        { label: 'Confirmar quando a IA decidir:', enabled: false },
        { label: 'Só a primeira vez (cada programa)', type: 'radio', checked: settings.get('appConfirm') === 'firstAI', click: () => { settings.set('appConfirm', 'firstAI'); refreshMenus(); } },
        { label: 'Sempre', type: 'radio', checked: settings.get('appConfirm') === 'alwaysAI', click: () => { settings.set('appConfirm', 'alwaysAI'); refreshMenus(); } },
        { label: 'Nunca', type: 'radio', checked: settings.get('appConfirm') === 'never', click: () => { settings.set('appConfirm', 'never'); refreshMenus(); } },
        { type: 'separator' },
        { label: `Esquecer programas já confirmados (${(settings.get('appTrusted') || []).length})`, enabled: (settings.get('appTrusted') || []).length > 0, click: () => { settings.set('appTrusted', []); refreshMenus(); } },
        { label: `Recarregar lista de programas (${appIndex ? appIndex.apps.length : 0})`, click: () => appIndex.load().then(refreshMenus) },
      ],
    },
    { label: 'Eventos', submenu: eventItems() },
    { label: 'Rotina do dia', submenu: routineItems() },
    {
      label: 'Reações',
      submenu: [['pet', 'Carinho (mouse parado em cima dele)'], ['tickle', 'Cócegas (balançar o mouse em cima)'], ['startle', 'Susto (mouse passando rápido)'], ['typingSpree', 'Comentar digitação muito rápida']].map(([k, l]) => ({
        label: l, type: 'checkbox', checked: reactionOn(k),
        click: (i) => { settings.set('reactions', { ...(settings.get('reactions') || {}), [k]: i.checked }); refreshMenus(); send('reactions', reactionsForRenderer()); },
      })),
    },
    { type: 'separator' },
    { label: 'Escala', submenu: [1, 1.5, 2].map((s) => ({ label: `${s}x`, type: 'radio', checked: scale === s, click: () => setScale(s) })) },
    { label: 'Modo silencioso', type: 'checkbox', checked: settings.get('silent'), click: (i) => { settings.set('silent', i.checked); refreshMenus(); } },
    { label: 'Modo contextual', type: 'checkbox', checked: contextual, click: (i) => setContextual(i.checked) },
    { label: `Reativar dicas silenciadas${muted.length ? ` (${muted.length})` : ''}`, enabled: muted.length > 0, click: () => { director.unmuteAll(); refreshMenus(); } },
    hiddenTemp
      ? { label: 'Mostrar agora', click: () => showAfterTempHide() }
      : { label: 'Esconder por 10 min', click: () => hideFor(10 * 60 * 1000) },
    { type: 'separator' },
    { label: `Atividade detectada: ${label}`, enabled: false },
    { label: `Humor: ${mood.profile().label}`, enabled: false },
    { label: `Amizade: ${friendshipName()} (nível ${friendship.level})`, enabled: false },
    { type: 'separator' },
    { label: 'Iniciar com o sistema', type: 'checkbox', checked: autostart.isEnabled(), click: (i) => { try { i.checked ? autostart.enable(app) : autostart.disable(); } catch (e) { log.warn(e.message); } refreshMenus(); } },
    { label: 'Abrir viewer (debug)', click: () => openViewer() },
    { label: 'Sair', click: () => quitWithAnimation() },
  ]);
}

function refreshMenus() {
  if (tray && !tray.isDestroyed()) {
    tray.setContextMenu(buildMenu());
    tray.setToolTip(pomodoro && pomodoro.active ? `Clippy — pomodoro: ${pomodoro.label()}` : 'Clippy');
  }
}

function createTray() {
  // StatusNotifierItem no Plasma; ícone de bandeja normal no Windows
  const sz = IS_WIN ? 32 : 22;
  const icon = nativeImage.createFromPath(path.join(ROOT, 'assets', 'icon.png')).resize({ width: sz, height: sz, quality: 'best' });
  tray = new Tray(icon);
  tray.setToolTip('Clippy');
  refreshMenus();
}

// ---------- esconder / sair ----------
function hideFor(ms, animation) {
  clearTimeout(hiddenTemp);
  hiddenTemp = setTimeout(showAfterTempHide, ms);
  send('cmd', { cmd: 'hide', animation }); // renderer toca a animação e avisa "hidden-temp"
  refreshMenus();
}

function showAfterTempHide() {
  clearTimeout(hiddenTemp);
  hiddenTemp = null;
  if (win && !hiddenByActivity) { win.showInactive(); send('cmd', { cmd: 'show' }); }
  refreshMenus();
}

function quitWithAnimation() {
  if (quitting) return;
  quitting = true;
  const finish = async () => {
    try {
      director && director.dispose(); watcher && watcher.stop(); placement && placement.dispose(); reminders && reminders.dispose();
      winHelper && winHelper.stop(); globalShortcut.unregisterAll();
      if (kwin) await kwin.stop();
    } catch { /* ignore */ }
    app.exit(0);
  };
  if (!win || !win.isVisible()) return finish();
  ipcMain.once('exit-done', finish);
  send('cmd', { cmd: 'exit', animation: null }); // o renderer sorteia entre as animações com a tag "sair"
  setTimeout(finish, 9000); // segurança
}

// ---------- cliques ----------
function onClicked(info = {}) {
  interacted();
  if (info && info.sleeping && Math.random() < 0.8) { mood.bump('wake'); moodChanged(); director.say('wake', { manual: true, animation: 'surprised' }); return; }
  const r = clickSpam.record();
  if (r === 'leave') {
    mood.bump('spamLeave'); moodChanged();
    director.say('leaving', { manual: true });
    sulking = setTimeout(() => {
      sulking = null;
      if (win && !hiddenByActivity && !hiddenTemp) { win.showInactive(); send('cmd', { cmd: 'show' }); }
      setTimeout(() => director.say('grumpy', { manual: true }), 2500);
      makeUpUntil = Date.now() + 180000; // carinho nos próximos 3 min = fazer as pazes
    }, (personality.clickSpam && personality.clickSpam.sulkMs) || 60000);
    setTimeout(() => send('cmd', { cmd: 'hide', animation: 'goodbyeTornado', reason: 'sulk' }), 1200);
    return;
  }
  if (r === 'complain') { mood.bump('spamComplain'); moodChanged(); director.say('annoyed', { manual: true, animation: 'alert' }); return; }
  mood.bump('click'); gainXp('click'); stat('clicks'); moodChanged();
  director.say('click', { manual: true });
}

// ---------- modo contextual ----------
async function setContextual(on) {
  settings.set('contextual', on);
  if (on) await startWatcher();
  else {
    if (watcher) watcher.stop();
    onActivity({ id: 'default', prev: currentActivity.id, label: 'Nada em especial', reaction: contexts.activities.default.reaction });
  }
  refreshMenus();
}

async function startWatcher() {
  if (!watcher) {
    watcher = new ContextWatcher({ config: contexts, bus, kwin, win: winHelper, log, eventEnabled });
    watcher.on('activity', (a) => { if (!VIEWER) onActivity(a); else refreshMenus(); });
    watcher.on('song', (s) => director && director.onSong(s, settings.get('contextual')));
    watcher.on('nudge', (n) => director && director.onNudge(n, settings.get('contextual')));
    watcher.on('event', (e) => { if (!VIEWER) onEvent(e.name, e.data); });
    watcher.on('signals', (s) => {
      if (spree && reactionOn('typingSpree') && s.kpm != null && spree.feed(s.kpm) && settings.get('contextual')) {
        director.say('typingSpree', { animation: reactionCfg('typingSpree').animation || 'congratulate' });
      }
      if (viewerWin && !viewerWin.isDestroyed()) {
        viewerWin.webContents.send('signals', {
          ...s,
          mood: mood ? `${mood.profile().label} ${JSON.stringify(Object.fromEntries(Object.entries(mood.scores).map(([k, v]) => [k, Math.round(v)])))}` : null,
          friendship: friendship ? `${friendshipName()} (nível ${friendship.level}, ${friendship.state().xp} xp)` : null,
          pomodoro: pomodoro ? pomodoro.label() : null,
          reminders: reminders ? reminders.list.length : 0,
          placement: settings.get('placement'),
        });
      }
    });
    if (director) director.watcher = watcher;
  }
  await watcher.start();
}

// ---------- viewer ----------
function openViewer() {
  if (viewerWin && !viewerWin.isDestroyed()) { viewerWin.focus(); return; }
  viewerWin = new BrowserWindow({
    width: 1400, height: 900, title: 'Clippy — viewer de quadros',
    backgroundColor: '#1e1e24',
    webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true },
  });
  viewerWin.setMenuBarVisibility(false);
  viewerWin.loadFile(path.join(ROOT, 'src', 'viewer', 'viewer.html'));
  viewerWin.on('closed', () => { viewerWin = null; if (VIEWER) quitWithAnimation(); });
  if (!watcher || !watcher.running) startWatcher().catch((e) => log.warn(e.message));
}

// ---------- clippy-notify no Windows (named pipe local) ----------
function startNotifyPipe() {
  if (!IS_WIN) return;
  const srv = net.createServer((c) => {
    let buf = '';
    c.setEncoding('utf8');
    c.on('data', (d) => { buf += d; if (buf.length > 2000) c.destroy(); });
    c.on('end', () => { try { const m = JSON.parse(buf.trim()); if (m && m.t === 'notify') onNotify(m); } catch { /* ignore */ } });
    c.on('error', () => {});
  });
  srv.on('error', (e) => log.warn('[notify] pipe:', e.message));
  srv.listen('\\\\.\\pipe\\clippy-companion');
}

// ---------- atalho global ----------
function registerShortcut() {
  const acc = String(settings.get('shortcut') || 'Ctrl+Alt+C').replace(/Ctrl/i, 'Control');
  if (kwin && kwin.loaded) return; // no KDE quem registra é o script do KWin (funciona no Wayland)
  try {
    if (!globalShortcut.register(acc, () => openAsk(''))) log.warn(`[atalho] ${acc} já está em uso`);
  } catch (e) { log.warn('[atalho]', e.message); }
}

function reactionsForRenderer() {
  if (!settings || !contexts) return {};
  return { pet: reactionOn('pet') ? reactionCfg('pet') : null, tickle: reactionOn('tickle') ? reactionCfg('tickle') : null };
}

// ---------- IPC ----------
function setupIpc() {
  ipcMain.handle('init', (e) => ({
    animations: loadJSON('animations.json'), // recarrega sempre (o viewer usa para ajustar)
    meta: sheetMeta,
    layout: layout(settings.get('scale')),
    sheetUrl: pathToFileURL(path.join(ROOT, 'assets', 'clippy-sheet.png')).href,
    activity: { id: effectiveActivity().id, reaction: effectiveActivity().reaction },
    mood: mood ? mood.profile() : null,
    reactions: reactionsForRenderer(),
    isViewer: viewerWin && e.sender === viewerWin.webContents,
  }));

  ipcMain.on('shape', (e, rects) => {
    if (!win || e.sender !== win.webContents || !Array.isArray(rects)) return;
    const L = layout(settings.get('scale'));
    shapeRects = rects
      .map((r) => ({ x: Math.max(0, r[0] | 0), y: Math.max(0, r[1] | 0), width: Math.max(1, r[2] | 0), height: Math.max(1, r[3] | 0) }))
      .filter((r) => r.x < L.w && r.y < L.h);
    if (settings.get('clickThrough') === 'shape') {
      // lista vazia = janela retangular inteira; usa 1 px para "nada clicável"
      win.setShape(shapeRects.length ? shapeRects : [{ x: 0, y: 0, width: 1, height: 1 }]);
    }
  });

  ipcMain.on('drag', (e, d) => {
    if (!win || e.sender !== win.webContents) return;
    if (d.phase === 'start') {
      const [x, y] = win.getPosition(); dragStart = { x, y, sx: d.x, sy: d.y };
      placement.dragStart(d.x, d.y);
      mood.bump('drag');
    } else if (d.phase === 'move' && dragStart) {
      win.setPosition(Math.round(dragStart.x + d.x - dragStart.sx), Math.round(dragStart.y + d.y - dragStart.sy));
      placement.dragMove(d.x, d.y);
    } else if (d.phase === 'end') { dragStart = null; placement.dragEnd(); }
  });

  ipcMain.on('clicked', (e, info) => onClicked(info || {}));
  ipcMain.on('dblclicked', () => { mood.bump('dblclick'); gainXp('dblclick'); stat('dblclicks'); moodChanged(); });
  ipcMain.on('choice', (e, action) => handleAction(action));
  ipcMain.on('menu', (e) => { if (win && e.sender === win.webContents) buildMenu().popup({ window: win }); });
  ipcMain.on('ask-submit', (e, text) => { if (ask.isAskSender(e.sender)) { ask.close(); interacted(); handleCommand(String(text).slice(0, 2000)); } });
  ipcMain.on('ask-close', (e) => { if (ask.isAskSender(e.sender)) ask.close(); });

  ipcMain.on('renderer-event', (e, ev) => {
    if (!win || e.sender !== win.webContents) return;
    if (ev.type === 'exit-done') ipcMain.emit('exit-done');
    else if (ev.type === 'hidden-temp') win.hide();
    else if (ev.type === 'hide-window') { hiddenByActivity = true; win.hide(); log.info('[janela] escondida (jogo/tela cheia)'); }
    else if (ev.type === 'hop-out-done') placement.hopOutDone();
    else if (ev.type === 'landed') { if (Math.random() < (ev.dizzy ? 1 : 0.4)) director.say(ev.dizzy ? 'dizzy' : 'landed', { manual: true }); }
    else if (ev.type === 'dizzy') director.say('dizzy', { manual: true });
    else if (ev.type === 'pet') onPet();
    else if (ev.type === 'tickle') onTickle();
  });
}

// ---------- tarefas periódicas (30 s) ----------
function periodic() {
  const now = new Date();
  const special = calendar.specialNow(now, calendarCfg, settings.get('birthday'));
  mood.tick({ now: now.getTime(), activity: effectiveActivity().id, special });
  moodChanged();
  // dia especial: fala uma vez por dia (feriado, aniversário, sexta à tarde...)
  const today = calendar.ymd(now);
  if (special && settings.get('lastSpecialDay') !== `${today}:${special.id}`) {
    if (director.say(special.phrases, { vars: { name: special.name || '' }, animation: 'congratulate' })) settings.set('lastSpecialDay', `${today}:${special.id}`);
  }
  if (pomodoro.active) refreshMenus(); // mostra o tempo restante no menu/tooltip
  routineCheck();
  if ((settings.get('streak') || {}).last !== today) dailyStats(); // virou o dia com o app aberto
}

function greet() {
  const g = calendarCfg.greeting || {};
  const today = calendar.ymd(new Date());
  if (!g.enabled || settings.get('lastGreetDay') === today) return;
  settings.set('lastGreetDay', today);
  const cat = (g.phrasesByPart || {})[calendar.partOfDay(new Date())];
  if (cat) director.say(cat, { manual: true });
}

// ---------- privacidade: nenhuma requisição externa ----------
function lockDownNetwork() {
  const ses = session.defaultSession;
  try { ses.setSpellCheckerEnabled(false); ses.setSpellCheckerLanguages([]); } catch { /* ignore */ }
  // proxy inexistente: qualquer tentativa de rede das páginas falha
  ses.setProxy({ mode: 'fixed_servers', proxyRules: 'socks5://127.0.0.1:9', proxyBypassRules: '' }).catch(() => {});
  // e bloqueia na origem qualquer URL que não seja local (o chat com o Ollama é feito pelo processo
  // principal, direto para 127.0.0.1, e o assistant.js recusa qualquer outro endereço)
  ses.webRequest.onBeforeRequest((d, cb) => cb({ cancel: !/^(file|data|blob|devtools):/i.test(d.url) }));
  app.on('web-contents-created', (_e, wc) => {
    wc.setWindowOpenHandler(() => ({ action: 'deny' }));
    wc.on('will-navigate', (ev) => ev.preventDefault());
  });
}

// ---------- inicialização ----------
async function main() {
  log.info(`[clippy] iniciando v${app.getVersion()} (Electron ${process.versions.electron}, ${process.platform}, ozone=${process.argv.includes('--ozone-platform=x11') ? 'x11' : 'padrão'})`);
  if (!VIEWER && !app.requestSingleInstanceLock()) { log.warn('[clippy] já existe um Clippy rodando; saindo (use: pkill -f clippy-companion)'); app.quit(); return; }
  await app.whenReady();
  lockDownNetwork();
  settings = Settings.create(USER_DIR);
  contexts = loadJSON('contexts.json');
  phrases = loadJSON('phrases.json');
  personality = loadJSON('personality.json');
  calendarCfg = loadJSON('calendar.json');
  try { smalltalk = loadJSON('smalltalk.json'); } catch (e) { log.warn(e.message); }
  try { achievementsCfg = loadJSON('achievements.json'); } catch (e) { log.warn(e.message); }
  assistantCfg = loadJSON('assistant.json');
  if (settings.get('assistantModel')) assistantCfg.model = settings.get('assistantModel');
  sheetMeta = JSON.parse(fs.readFileSync(path.join(ROOT, 'assets', 'sheet-meta.json'), 'utf8'));

  if (IS_LINUX && process.env.WAYLAND_DISPLAY && !process.env.DISPLAY) log.warn('DISPLAY não definido: o XWayland está ativo?');

  if (IS_LINUX) {
    try { bus = require('dbus-next').sessionBus(); bus.on('error', (e) => log.warn('[dbus]', e.message)); }
    catch (e) { log.warn('[dbus] sem barramento de sessão:', e.message); bus = null; }
  }
  if (bus) {
    kwin = new KWinBridge({ bus, log, instance: VIEWER ? 'Viewer' : '', shortcut: settings.get('shortcut') });
    await kwin.start();
  }
  if (WinHelper.supported()) { winHelper = new WinHelper({ log }); winHelper.start(); }

  // personalidade
  mood = new Mood(personality);
  friendship = new Friendship(settings.get('friendship'), personality.friendship || {});
  clickSpam = new ClickSpam(personality.clickSpam);
  friendship.add('open'); settings.set('friendship', friendship.state()); // conta o dia de hoje (xp do dia)

  achievements = new Achievements(achievementsCfg, settings.get('progress'), (a) => onUnlock(a));
  routine = new Routine(contexts.routine, { done: settings.get('routineDone') || {}, enabled: (id, c) => routineOn(id, c) });
  { const c = reactionCfg('startle'); startle = new Startle({ minSpeed: c.minSpeed, radius: c.radius, cooldownMs: c.cooldownMs }); }
  { const c = reactionCfg('typingSpree'); spree = new Spree({ minKpm: c.minKpm, sustainMs: c.sustainMs, cooldownMs: c.cooldownMs }); }

  setupIpc();
  director = new Director({
    phrases, contexts, watcher: null, send, settings, log,
    getMood: () => mood.current(), getFriendship: () => friendship.level,
  });
  director.getMoodProfile = () => mood.profile();

  pomodoro = new Pomodoro(contexts.pomodoro || {});
  pomodoro.on('focusStart', ({ min }) => { director.quiet = true; pushActivity(); director.say('pomodoro_start', { manual: true, vars: { min } }); refreshMenus(); });
  pomodoro.on('focusEnd', ({ long }) => {
    director.quiet = false; pushActivity();
    mood.bump('pomodoroDone'); gainXp('pomodoroDone'); stat('pomodoros');
    director.say(long ? 'pomodoro_longBreak' : 'pomodoro_break', { manual: true, animation: 'alert' });
    refreshMenus();
  });
  pomodoro.on('breakStart', () => { pushActivity(); refreshMenus(); });
  pomodoro.on('breakEnd', () => { pushActivity(); director.say('pomodoro_focus', { manual: true, animation: 'surprised' }); refreshMenus(); });
  pomodoro.on('stopped', () => { director.quiet = false; pushActivity(); director.say('pomodoro_stop', { manual: true }); refreshMenus(); });

  reminders = new Reminders({
    list: settings.get('reminders') || [],
    onFire: (r) => { lastFiredReminder = r; gainXp('reminderDone'); stat('reminders'); director.say('reminder_fire', { manual: true, vars: { text: r.text }, animation: 'alert' }); },
    onChange: (list) => { settings.set('reminders', list); refreshMenus(); },
  });

  assistant = new Assistant(assistantCfg, log);
  play = createPlay({
    director, stat, trigger, reminders,
    bump: (ev) => { mood.bump(ev); moodChanged(); },
    trick: doTrick,
    clipboard: { read: () => clipboard.readText(), write: (t) => clipboard.writeText(t) },
    birthday: () => settings.get('birthday'),
    moodLabel: () => mood.profile().label,
    friendshipName: () => friendshipName(),
    achievements, statsText,
  });
  handleCommand = createCommandHandler({
    director, reminders, pomodoro, play, smalltalk,
    bump: (ev) => { mood.bump(ev); moodChanged(); },
    setBirthday: (mmdd) => settings.set('birthday', mmdd),
    clipboard: { read: () => clipboard.readText() },
    copy: (t) => clipboard.writeText(t),
    assistantOn: () => !!settings.get('assistant'),
    chat,
    apps: {
      enabled: () => true, // a checagem (com mensagem) fica em openByName/openFolderByName
      // "abre os downloads" é pasta; "abre a música" é ambíguo (pode ser um app): só vira pasta com "pasta"
      isFolder: (t) => { const f = apps.findFolder(t); return !!f && ['downloads', 'documentos', 'area de trabalho', 'pessoal'].includes(f.key); },
      openByName, openFolderByName,
    },
  });
  appIndex = new apps.AppIndex({ log, aliases: (contexts.openApps && contexts.openApps.aliases) || {} });
  appIndex.load().catch((e) => log.warn('[apps]', e.message));

  if (VIEWER) { openViewer(); return; }

  ask = new AskWindow({ root: ROOT, getClippyWin: () => win, layout, getScale: () => settings.get('scale'), log });

  // Olhos: no Wayland o caminho bom é o script do KWin. Até ele provar que funciona
  // (primeiro evento de cursor), usamos também a posição do cursor do XWayland.
  startCursorFallback();
  if (kwin && kwin.loaded) {
    let firstCursor = true;
    kwin.on('hello', (m) => log.info(`[kwin] script respondeu; janela do Clippy ${m.clippyFound ? 'encontrada' : 'ainda não encontrada'}`));
    kwin.on('clippy', (m) => { if (!clippyLogical) log.info('[kwin] janela do Clippy encontrada pelo script'); clippyLogical = m.g; });
    kwin.on('input', () => { if (cursorPoll) { stopCursorFallback(); log.info('[kwin] cursor chegando pelo KWin; olhos seguem o mouse em qualquer janela'); } });
    kwin.on('cursor', (m) => {
      if (firstCursor) { firstCursor = false; stopCursorFallback(); }
      handleCursor(m.x, m.y, m.g, m.near);
    });
    kwin.on('geom', (m) => placement && placement.onGeom(logicalToDip(m.g)));
    kwin.on('closed', (m) => placement && placement.onClosed(m.id));
    kwin.on('shortcut', () => openAsk(''));
    kwin.on('shortcutError', (m) => log.warn('[atalho] KWin:', m.error));
    setTimeout(() => { if (cursorPoll) log.warn('[kwin] nenhum evento de cursor do KWin em 20 s: usando só o XWayland (olhos só seguem sobre janelas X11). Veja "Olhos não seguem o cursor" no README.'); }, 20000);
  }
  if (kwin) kwin.on('notify', (m) => onNotify(m)); // clippy-notify (D-Bus)
  if (winHelper) winHelper.on('geom', (g) => placement && placement.onGeom(logicalToDip(g)));
  startNotifyPipe();

  // regra de janela do KWin (uma vez; idempotente)
  if (KWinBridge.isKDE() && !process.env.CLIPPY_NO_KWIN_RULE) {
    kwinRules.install(bus, log).catch((e) => log.warn('[kwin-rule] não instalada:', e.message));
  }

  // Pequeno atraso: workaround conhecido para janelas transparentes no Linux
  setTimeout(() => {
    createWindow();
    createTray();
    placement = new Placement({
      screen, getWin: () => win, layout, send, settings, log, canMove,
      cfg: { roam: personality.roam, ...(contexts.placement || {}) },
    });
    placement.on('thrown', ({ shake }) => { mood.bump(shake ? 'shake' : 'throw'); stat(shake ? 'shakes' : 'throws'); moodChanged(); });
    placement.on('shaken', () => { mood.bump('shake'); stat('shakes'); moodChanged(); });
    placement.on('perched', () => director.say('perch'));
    placement.on('roam', () => director.say('roam'));
    registerShortcut();
    setTimeout(greet, 5000);
    setTimeout(() => { try { dailyStats(); } catch (e) { log.warn('[stats]', e.message); } }, 9000);
    // só para testes automatizados: CLIPPY_DEV_COMMANDS="2+2|me lembra em 1 min de x" (um comando a cada 4 s)
    if (process.env.CLIPPY_DEV_COMMANDS) {
      process.env.CLIPPY_DEV_COMMANDS.split('|').forEach((c, i) => setTimeout(() => handleCommand(c), 8000 + i * 4000));
    }
  }, process.env.CLIPPY_NO_DELAY ? 0 : 300);

  if (settings.get('contextual')) await startWatcher();
  setInterval(periodic, 30000).unref();

  app.on('second-instance', () => send('cmd', { cmd: 'animate' }));
  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => quitWithAnimation());
}

app.on('window-all-closed', () => { /* continua rodando na bandeja */ });
app.on('will-quit', () => { try { globalShortcut.unregisterAll(); } catch { /* ignore */ } });
main().catch((e) => { log.warn('erro fatal:', e); app.exit(1); });

module.exports = { layout, dir8 };

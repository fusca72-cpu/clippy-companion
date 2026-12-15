#!/usr/bin/env node
// Ferramenta de teste (não é usada pelo app): simula no D-Bus de sessão
//   - org.kde.KWin (/Scripting + /KWin) e EXECUTA o script do KWin num "workspace" falso
//   - org.freedesktop.ScreenSaver
//   - um player MPRIS
// e roda um roteiro de eventos. Uso: dbus-run-session -- node scripts/dev/fake-kde.js
'use strict';
const fs = require('fs');
const vm = require('vm');
const dbus = require('dbus-next');
const { Interface } = dbus.interface;
const { Variant } = dbus;

const bus = dbus.sessionBus();
const log = (...a) => console.log('[fake-kde]', ...a);
let idleMs = 500;
let playing = 'Paused';
let meta = { title: 'Never Gonna Give You Up', artist: 'Rick Astley' };

// ---------- workspace falso para o script do KWin ----------
function signal() { const cbs = []; const f = { connect: (cb) => cbs.push(cb), fire: (...a) => cbs.forEach((cb) => cb(...a)) }; return f; }
let nextId = 1;
function mkWin(cls, caption, geom, extra = {}) {
  return Object.assign({ internalId: `{${nextId++}}`, resourceClass: cls, resourceName: cls, caption, fullScreen: false, pid: 0,
    frameGeometry: geom || { x: 0, y: 0, width: 800, height: 600 }, captionChanged: signal(), fullScreenChanged: signal(),
    frameGeometryChanged: signal(), minimizedChanged: signal(), interactiveMoveResizeFinished: signal(),
    normalWindow: true, desktopWindow: false, dock: false, minimized: false,
    keepAbove: false, skipTaskbar: false, skipPager: false, skipSwitcher: false, onAllDesktops: false }, extra);
}
const workspace = {
  windowActivated: signal(), windowAdded: signal(), windowRemoved: signal(), cursorPosChanged: signal(),
  virtualScreenGeometry: { x: 0, y: 0, width: 1280, height: 800 },
  activeWindow: null, cursorPos: { x: 0, y: 0 }, _list: [],
  windowList() { return this._list; },
};
const clippyWin = mkWin('clippy-companion', 'Clippy', { x: 992, y: 513, width: 276, height: 283 });
if (!process.env.FAKE_NO_CLIPPY) workspace._list.push(clippyWin); // FAKE_NO_CLIPPY=1 simula o script sem achar a janela
let scriptPath = null;
const shortcuts = {};

function runKWinScript() {
  const src = fs.readFileSync(scriptPath, 'utf8');
  const ctx = vm.createContext({
    workspace, Date, JSON, Math, String,
    callDBus: (svc, path, iface, method, ...args) => {
      bus.getProxyObject(svc, path).then((o) => o.getInterface(iface)[method](...args)).catch((e) => log('callDBus erro', e.message));
    },
    print: (...a) => log('script:', ...a),
    registerShortcut: (name, text, keys, cb) => { shortcuts[name] = cb; log('atalho registrado:', keys); },
  });
  vm.runInContext(src, ctx, { filename: 'clippy-watch.js' });
  log('script do KWin executado. clippy keepAbove=', clippyWin.keepAbove, 'skipTaskbar=', clippyWin.skipTaskbar, 'allDesktops=', clippyWin.onAllDesktops);
}

class Scripting extends Interface {
  // o KWin real tem loadScript(s) e loadScript(ss); a introspecção mostra a de 1 argumento primeiro
  loadScript1(file) { scriptPath = file; log('loadScript (1 arg)', file); return 0; }
  loadScript(file, name) { scriptPath = file; log('loadScript', file, name); return 0; }
  unloadScript() { return true; }
  isScriptLoaded() { return !!scriptPath; }
  start() {}
}
Scripting.configureMembers({ methods: {
  loadScript1: { name: 'loadScript', inSignature: 's', outSignature: 'i' },
  loadScript: { inSignature: 'ss', outSignature: 'i' }, unloadScript: { inSignature: 's', outSignature: 'b' },
  isScriptLoaded: { inSignature: 's', outSignature: 'b' }, start: { inSignature: '', outSignature: '' } } });
class Script extends Interface { run() { setTimeout(runKWinScript, 100); } stop() {} }
Script.configureMembers({ methods: { run: { inSignature: '', outSignature: '' }, stop: { inSignature: '', outSignature: '' } } });
class KWin extends Interface { reconfigure() { log('reconfigure'); } }
KWin.configureMembers({ methods: { reconfigure: { inSignature: '', outSignature: '' } } });
class SS extends Interface { GetSessionIdleTime() { return idleMs; } }
SS.configureMembers({ methods: { GetSessionIdleTime: { inSignature: '', outSignature: 'u' } } });

class MprisPlayer extends Interface {}
MprisPlayer.configureMembers({ properties: {
  PlaybackStatus: { signature: 's', access: 'read' }, Metadata: { signature: 'a{sv}', access: 'read' } } });
Object.defineProperty(MprisPlayer.prototype, 'PlaybackStatus', { get: () => playing });
Object.defineProperty(MprisPlayer.prototype, 'Metadata', { get: () => ({ 'xesam:title': new Variant('s', meta.title), 'xesam:artist': new Variant('as', [meta.artist]) }) });
class MprisRoot extends Interface {}
class Notif extends Interface { Notify() { return 1; } }
Notif.configureMembers({ methods: { Notify: { inSignature: 'susssasa{sv}i', outSignature: 'u' } } });
let battery = { pct: 50, state: 2 };
class UPDev extends Interface {}
UPDev.configureMembers({ properties: { IsPresent: { signature: 'b', access: 'read' }, Percentage: { signature: 'd', access: 'read' }, State: { signature: 'u', access: 'read' } } });
Object.defineProperty(UPDev.prototype, 'IsPresent', { get: () => true });
Object.defineProperty(UPDev.prototype, 'Percentage', { get: () => battery.pct });
Object.defineProperty(UPDev.prototype, 'State', { get: () => battery.state });
let nmState = 70;
class NM extends Interface {}
NM.configureMembers({ properties: { State: { signature: 'u', access: 'read' } } });
Object.defineProperty(NM.prototype, 'State', { get: () => nmState });

(async () => {
  bus.export('/Scripting', new Scripting('org.kde.kwin.Scripting'));
  bus.export('/Scripting/Script0', new Script('org.kde.kwin.Script'));
  bus.export('/KWin', new KWin('org.kde.KWin'));
  await bus.requestName('org.kde.KWin', 0);
  const ssBus = dbus.sessionBus();
  ssBus.export('/org/freedesktop/ScreenSaver', new SS('org.freedesktop.ScreenSaver'));
  await ssBus.requestName('org.freedesktop.ScreenSaver', 0);
  const mBus = dbus.sessionBus();
  mBus.export('/org/mpris/MediaPlayer2', new MprisPlayer('org.mpris.MediaPlayer2.Player'));
  mBus.export('/org/mpris/MediaPlayer2', new MprisRoot('org.mpris.MediaPlayer2'));
  await mBus.requestName('org.mpris.MediaPlayer2.fakeplayer', 0);
  const nBus = dbus.sessionBus();
  nBus.export('/org/freedesktop/Notifications', new Notif('org.freedesktop.Notifications'));
  await nBus.requestName('org.freedesktop.Notifications', 0);
  const uBus = dbus.sessionBus();
  uBus.export('/org/freedesktop/UPower/devices/DisplayDevice', new UPDev('org.freedesktop.UPower.Device'));
  await uBus.requestName('org.freedesktop.UPower', 0);
  const nmBus = dbus.sessionBus();
  nmBus.export('/org/freedesktop/NetworkManager', new NM('org.freedesktop.NetworkManager'));
  await nmBus.requestName('org.freedesktop.NetworkManager', 0);
  log('serviços falsos prontos');

  // ---------- roteiro ----------
  const steps = (process.env.FAKE_SCRIPT || 'look-left').split(',');
  const wait = (ms) => new Promise((r) => setTimeout(r, ms));
  const activate = (w) => { workspace.activeWindow = w; workspace.windowActivated.fire(w); };
  let editor = null;
  const cursor = (x, y) => { workspace.cursorPos = { x, y }; workspace.cursorPosChanged.fire(); };
  await wait(6000);
  for (const step of steps) {
    log('passo:', step);
    if (step === 'look-left') { cursor(900, 640); await wait(1500); }
    else if (step === 'look-down') { cursor(1110, 790); await wait(1500); }
    else if (step === 'far') { cursor(100, 100); await wait(1500); }
    else if (step === 'kate') { activate(mkWin('kate', 'carta.txt - Kate')); await wait(500); }
    else if (step === 'firefox-fs') { const w = mkWin('firefox', 'YouTube', null, { fullScreen: true }); activate(w); playing = 'Playing'; await wait(500); }
    else if (step === 'music') { activate(mkWin('dolphin', 'Músicas')); playing = 'Playing'; await wait(500); }
    else if (step === 'game') { activate(mkWin('steam_app_570', 'Dota 2', null, { fullScreen: true })); await wait(500); }
    else if (step === 'idle') { idleMs = 400000; await wait(500); }
    else if (step === 'active') { idleMs = 100; await wait(500); }
    else if (step === 'editor') { editor = mkWin('kate', 'texto.txt - Kate', { x: 200, y: 250, width: 700, height: 450 }); activate(editor); await wait(300); }
    else if (step === 'move-editor') { for (let i = 0; i < 10; i++) { editor.frameGeometry = { x: 200 + i * 20, y: 250 + i * 5, width: 700, height: 450 }; editor.frameGeometryChanged.fire(); cursor(500 + i, 300); await wait(60); } editor.interactiveMoveResizeFinished.fire(); await wait(300); }
    else if (step === 'close-editor') { workspace.windowRemoved.fire(editor); await wait(300); }
    else if (step === 'shortcut') { const cb = Object.values(shortcuts)[0]; if (cb) cb(); else log('nenhum atalho registrado'); await wait(300); }
    else if (step === 'notify') { const o = await dbus.sessionBus().getProxyObject('org.freedesktop.Notifications', '/org/freedesktop/Notifications'); await o.getInterface('org.freedesktop.Notifications').Notify('Telegram', 0, '', 'SEGREDO', 'conteúdo secreto', [], {}, 5000); await wait(300); }
    else if (step === 'battery-low') { battery = { pct: 10, state: 2 }; await wait(300); }
    else if (step === 'net-down') { nmState = 20; await wait(300); }
    else if (step === 'net-up') { nmState = 70; await wait(300); }
    else if (/^wait\d+$/.test(step)) await wait(Number(step.slice(4)));
  }
})().catch((e) => { console.error(e); process.exit(1); });

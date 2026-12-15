// Detector do Windows: lê o último 'status' do auxiliar PowerShell (ver ../win-helper.js):
// janela em primeiro plano, tela cheia, ociosidade, estimativa de digitação, mídia e jogos.
'use strict';

// Uma amostra de "teclado" = 250 ms com input sem o cursor se mexer.
// Digitando sem parar: ~240 amostras/min. Convertimos numa estimativa de teclas/min.
const KEYS_PER_SAMPLE = 1.25;

module.exports = {
  name: 'win-foreground',
  provides: ['window', 'idle', 'input', 'media', 'game'],
  supported(ctx) { return process.platform === 'win32' && !!ctx.win; },
  create(ctx) {
    let lastWin = null;
    return {
      start() {},
      stop() {},
      sample(s) {
        const last = ctx.win.last;
        if (!last) { s.input = { available: false, error: 'iniciando' }; return; }
        const w = last.window;
        if (w && w !== 'self') lastWin = { cls: w.cls || '', name: w.name || '', title: w.title || '', fs: !!w.fs, pid: w.pid || 0, steam: !!w.steam };
        else if (!w) lastWin = null; // 'self' = o próprio Clippy em foco: mantém a janela anterior
        s.window = lastWin ? { cls: lastWin.cls, name: lastWin.name, title: lastWin.title, fs: lastWin.fs, pid: lastWin.pid } : null;
        s.windowSource = 'win-helper';
        s.idleMs = last.idleMs; s.idleSource = 'GetLastInputInfo';
        s.input = {
          available: true, estimated: true,
          kpm: Math.round((last.keySamples || 0) * KEYS_PER_SAMPLE),
          mouse: last.moveSamples || 0, clicks: 0,
          lastInputMs: last.idleMs,
        };
        const m = last.media;
        s.media = m
          ? { playing: !!m.playing, status: m.status, player: m.player || '', title: m.title || '', artist: m.artist || '', trackKey: `${m.player}|${m.title}|${m.artist}` }
          : { playing: false, status: 'Stopped', player: '', title: '', artist: '', trackKey: '' };
        s.game = { gamescope: false, activeIsGame: !!(lastWin && lastWin.steam) };
      },
    };
  },
};

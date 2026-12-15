// Detector: jogos (Steam/Proton/gamescope).
//  - processo gamescope rodando
//  - janela ativa com classe steam_app_*
//  - processo da janela ativa com SteamAppId/STEAM_COMPAT_APP_ID no ambiente (Proton)
// Nada é gravado; o resultado fica só em memória.
'use strict';
const fs = require('fs');

function comms() {
  const out = new Set();
  for (const d of fs.readdirSync('/proc')) {
    if (!/^\d+$/.test(d)) continue;
    try { out.add(fs.readFileSync(`/proc/${d}/comm`, 'utf8').trim()); } catch { /* processo sumiu */ }
  }
  return out;
}

function hasSteamEnv(pid) {
  try {
    const env = fs.readFileSync(`/proc/${pid}/environ`);
    // procura só pelas chaves; não guardamos o ambiente
    return env.includes('SteamAppId=') || env.includes('STEAM_COMPAT_APP_ID=') || env.includes('SteamGameId=');
  } catch { return false; }
}

module.exports = {
  name: 'games',
  provides: ['game'],
  supported() { return process.platform === 'linux' && fs.existsSync('/proc'); },
  create(ctx) {
    let gamescope = false;
    let lastScan = 0;
    const pidCache = new Map(); // pid -> bool
    const procNames = () => ((ctx.config.apps && ctx.config.apps.games && ctx.config.apps.games.processes) || ['gamescope']);
    return {
      start() {},
      stop() {},
      sample(s, now) {
        if (now - lastScan > 6000) { // varredura de /proc a cada ~6 s
          lastScan = now;
          const c = comms();
          gamescope = procNames().some((p) => p !== 'gamemoded' && c.has(p));
          if (pidCache.size > 200) pidCache.clear();
        }
        let activeIsGame = false;
        const w = s.window;
        if (w) {
          if (/^steam_app_/i.test(w.cls) || /^steam_app_/i.test(w.name)) activeIsGame = true;
          else if (w.pid) {
            if (!pidCache.has(w.pid)) pidCache.set(w.pid, hasSteamEnv(w.pid));
            activeIsGame = pidCache.get(w.pid);
          }
        }
        s.game = { gamescope, activeIsGame };
      },
    };
  },
};

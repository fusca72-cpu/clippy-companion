// Evento "captura de tela": imagem nova na pasta de capturas (Spectacle no KDE, Win+Shift+S/PrtSc no Windows).
'use strict';
const fs = require('fs');
const path = require('path');
const dirs = require('./_dirs');

module.exports = {
  name: 'screenshots',
  provides: ['ev:screenshot'],
  supported() { return !!dirs.pictures(); },
  create(ctx) {
    const ws = [];
    let last = 0;
    const fire = () => {
      if (!ctx.eventEnabled('screenshot') || Date.now() - last < 3000) return;
      last = Date.now();
      ctx.event('screenshot', {});
    };
    return {
      start() {
        const pics = dirs.pictures();
        const names = (ctx.config.screenshots && ctx.config.screenshots.folders) || ['Screenshots'];
        // pasta de capturas (se existir) e a própria Imagens (o Spectacle às vezes salva direto nela)
        for (const n of names) {
          const d = path.join(pics, n);
          if (fs.existsSync(d)) ws.push(fs.watch(d, (ev, f) => { if (f && /\.(png|jpe?g|webp)$/i.test(f) && ev === 'rename') fire(); }));
        }
        ws.push(fs.watch(pics, (ev, f) => { if (f && ev === 'rename' && /(screenshot|captura|spectacle).*\.(png|jpe?g|webp)$/i.test(f)) fire(); }));
      },
      stop() { ws.forEach((w) => w.close()); },
      sample() {},
    };
  },
};

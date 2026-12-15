// Evento "download terminou": um arquivo novo aparece na pasta Downloads e para de crescer.
// Ignora arquivos temporários dos navegadores (.part, .crdownload...). O nome do arquivo não é guardado.
'use strict';
const fs = require('fs');
const path = require('path');
const dirs = require('./_dirs');

module.exports = {
  name: 'downloads',
  provides: ['ev:download'],
  supported() { return !!dirs.downloads(); },
  create(ctx) {
    let w = null;
    const pending = new Map(); // nome -> timer
    const cfg = () => ctx.config.downloads || {};
    const ignored = (f) => f.startsWith('.') || (cfg().ignoreExtensions || []).some((e) => f.toLowerCase().endsWith(e));
    return {
      start() {
        const dir = dirs.downloads();
        w = fs.watch(dir, (ev, file) => {
          if (!file || ignored(file) || !ctx.eventEnabled('download')) return;
          clearTimeout(pending.get(file));
          pending.set(file, setTimeout(() => {
            pending.delete(file);
            try {
              const st = fs.statSync(path.join(dir, file));
              if (!st.isFile() || st.size === 0 || Date.now() - st.mtimeMs > 60000) return;
              ctx.event('download', { ext: path.extname(file).toLowerCase().slice(0, 10) });
            } catch { /* sumiu: era temporário */ }
          }, cfg().settleMs || 2500));
        });
      },
      stop() { if (w) w.close(); pending.forEach(clearTimeout); },
      sample() {},
    };
  },
};

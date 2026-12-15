// Pastas do usuário (Downloads, Imagens) respeitando o xdg-user-dirs no Linux.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

function xdgDir(key, fallbacks) {
  const home = os.homedir();
  if (process.platform === 'linux') {
    try {
      const txt = fs.readFileSync(path.join(process.env.XDG_CONFIG_HOME || path.join(home, '.config'), 'user-dirs.dirs'), 'utf8');
      const m = txt.match(new RegExp(`^XDG_${key}_DIR="([^"]+)"`, 'm'));
      if (m) { const p = m[1].replace('$HOME', home); if (fs.existsSync(p)) return p; }
    } catch { /* sem user-dirs */ }
  }
  for (const f of fallbacks) { const p = path.join(home, f); if (fs.existsSync(p)) return p; }
  return null;
}

module.exports = {
  downloads: () => xdgDir('DOWNLOAD', ['Downloads', 'Transferências']),
  pictures: () => xdgDir('PICTURES', ['Pictures', 'Imagens']),
};

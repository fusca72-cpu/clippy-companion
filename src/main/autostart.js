// "Iniciar com o sistema": arquivo .desktop em ~/.config/autostart/
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');

const FILE = path.join(process.env.XDG_CONFIG_HOME || path.join(os.homedir(), '.config'), 'autostart', 'clippy-companion.desktop');

function quote(s) { return /[\s"'\\$`]/.test(s) ? `"${s.replace(/(["\\$`])/g, '\\$1')}"` : s; }

function execLine(app) {
  if (process.env.APPIMAGE) return `${quote(process.env.APPIMAGE)} --ozone-platform=x11`;
  if (app.isPackaged) {
    if (fs.existsSync('/usr/bin/clippy-companion')) return '/usr/bin/clippy-companion';
    return `${quote(process.execPath)} --ozone-platform=x11`;
  }
  // desenvolvimento: electron + pasta do projeto
  return `${quote(process.execPath)} ${quote(app.getAppPath())} --ozone-platform=x11`;
}

// Windows: usa o registro de inicialização do próprio Electron (Run do usuário)
const winAutostart = {
  isEnabled() { return require('electron').app.getLoginItemSettings().openAtLogin; },
  enable(app) { app.setLoginItemSettings({ openAtLogin: true, path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] }); },
  disable() { const { app } = require('electron'); app.setLoginItemSettings({ openAtLogin: false, path: process.execPath, args: app.isPackaged ? [] : [app.getAppPath()] }); },
};

module.exports = process.platform === 'win32' ? { FILE: null, ...winAutostart } : {
  FILE,
  isEnabled() { return fs.existsSync(FILE); },
  enable(app) {
    fs.mkdirSync(path.dirname(FILE), { recursive: true });
    fs.writeFileSync(FILE, [
      '[Desktop Entry]',
      'Type=Application',
      'Name=Clippy Companion',
      'Comment=Clippy flutuando na área de trabalho',
      `Exec=${execLine(app)}`,
      'Icon=clippy-companion',
      'Terminal=false',
      'X-KDE-autostart-after=panel',
      'X-KDE-StartupNotify=false',
      'X-GNOME-Autostart-enabled=true',
      '',
    ].join('\n'));
  },
  disable() { try { fs.unlinkSync(FILE); } catch { /* já não existia */ } },
};

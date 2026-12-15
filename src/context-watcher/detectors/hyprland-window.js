// Exemplo de detector plugável para Hyprland (não usado no KDE).
// Mostra como adicionar outro compositor: basta preencher s.window.
'use strict';
const { execFile } = require('child_process');

module.exports = {
  name: 'hyprland-window',
  provides: ['window'],
  supported() { return !!process.env.HYPRLAND_INSTANCE_SIGNATURE; },
  create() {
    let win = null;
    return {
      start() {},
      stop() {},
      sample(s) {
        return new Promise((resolve) => {
          execFile('hyprctl', ['activewindow', '-j'], { timeout: 1500 }, (err, out) => {
            if (!err) {
              try {
                const j = JSON.parse(out);
                win = { cls: j.class || '', name: j.initialClass || '', title: j.title || '', fs: !!j.fullscreen, pid: j.pid || 0 };
              } catch { /* ignore */ }
            }
            s.window = win; s.windowSource = 'hyprctl';
            resolve();
          });
        });
      },
    };
  },
};

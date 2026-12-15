// Detector: janela ativa + tela cheia no KDE Plasma (Wayland).
// Fonte principal: script do KWin (via KWinBridge). Alternativa: kdotool.
'use strict';
const { execFile } = require('child_process');

module.exports = {
  name: 'kde-window',
  provides: ['window'],
  supported(ctx) { return process.platform === 'linux' && ctx.isKDE; },
  create(ctx) {
    let win = null;          // { cls, name, title, fs, pid } — só em memória
    let source = 'none';
    let useKdotool = false;
    const onActive = (m) => { win = m.w || null; source = 'kwin-script'; };

    function kdotool() {
      return new Promise((resolve) => {
        execFile('kdotool', ['getactivewindow', 'getwindowclassname', 'getwindowname'], { timeout: 1500 }, (err, out) => {
          if (err) return resolve(null);
          const [cls, ...title] = out.trim().split('\n');
          resolve({ cls: cls || '', name: cls || '', title: title.join(' '), fs: false, pid: 0 });
        });
      });
    }

    return {
      async start() {
        if (ctx.kwin && ctx.kwin.loaded) ctx.kwin.on('active', onActive);
        else { useKdotool = true; ctx.log.info('[kde-window] script do KWin indisponível; usando kdotool (sem tela cheia)'); }
      },
      stop() { if (ctx.kwin) ctx.kwin.off('active', onActive); },
      async sample(s) {
        if (useKdotool) {
          const w = await kdotool();
          if (w && !/clippy.?companion/i.test(w.cls)) { win = w; source = 'kdotool'; }
        }
        s.window = win;
        s.windowSource = source;
      },
    };
  },
};

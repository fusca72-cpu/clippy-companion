// Janela da caixa de pergunta. A janela do Clippy é "não focável" (para nunca roubar o foco);
// esta é uma janela separada, focável, que só existe enquanto a caixa está aberta.
// No KDE, o script do KWin dá o foco a ela (a prevenção de roubo de foco poderia bloquear).
'use strict';
const path = require('path');
const { BrowserWindow, screen } = require('electron');

const TITLE = 'Clippy — pergunta';
const W = 380, H = 82;

class AskWindow {
  constructor({ root, getClippyWin, layout, getScale, onSubmit, log = console }) {
    Object.assign(this, { root, getClippyWin, layout, getScale, onSubmit, log });
    this.win = null;
  }

  position() {
    const cw = this.getClippyWin();
    const L = this.layout(this.getScale());
    const [x, y] = cw ? cw.getPosition() : [100, 100];
    const spriteX = x + L.spriteX, spriteY = y + L.spriteY;
    const wa = screen.getDisplayNearestPoint({ x: spriteX, y: spriteY }).workArea;
    let ax = spriteX - W - 8, ay = spriteY + Math.round(L.sh / 2) - Math.round(H / 2);
    if (ax < wa.x) ax = Math.min(wa.x + wa.width - W, spriteX + L.sw + 8); // sem espaço à esquerda: vai para a direita
    ay = Math.min(Math.max(ay, wa.y), wa.y + wa.height - H);
    return { x: Math.round(ax), y: Math.round(ay) };
  }

  open(prefill = '') {
    if (this.win && !this.win.isDestroyed()) {
      this.win.setPosition(...Object.values(this.position()));
      this.win.show(); this.win.focus();
      this.win.webContents.send('ask-init', { prefill });
      return;
    }
    const p = this.position();
    this.win = new BrowserWindow({
      x: p.x, y: p.y, width: W, height: H, title: TITLE,
      frame: false, transparent: true, backgroundColor: '#00000000', hasShadow: false, resizable: false,
      alwaysOnTop: true, skipTaskbar: true, show: false, minimizable: false, maximizable: false, fullscreenable: false,
      webPreferences: { preload: path.join(__dirname, 'preload.js'), contextIsolation: true, sandbox: true, spellcheck: false },
    });
    this.win.setAlwaysOnTop(true, 'screen-saver');
    this.win.loadFile(path.join(this.root, 'src', 'ask', 'ask.html'));
    this.win.once('ready-to-show', () => {
      this.win.show();
      this.win.focus();
      this.win.webContents.send('ask-init', { prefill });
    });
    this.win.on('blur', () => { /* fica aberta até Esc/enviar: o foco pode piscar no KWin */ });
    this.win.on('closed', () => { this.win = null; });
  }

  close() { if (this.win && !this.win.isDestroyed()) this.win.close(); }
  isAskSender(sender) { return this.win && !this.win.isDestroyed() && sender === this.win.webContents; }
}

module.exports = { AskWindow, TITLE };

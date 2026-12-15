// Windows: processo auxiliar em PowerShell (win/clippy-win-helper.ps1).
// Fica rodando enquanto o app roda (como a ponte do KWin no Linux) e emite:
//   'status' a cada ~2 s: janela em primeiro plano, ocioso, digitação estimada, mídia, bateria, rede
//   'geom' quando a janela em primeiro plano muda de posição/tamanho (para o Clippy sentar nela)
// Só conversa com o app pelo stdout; nada é gravado em disco (o stderr nem é lido, pode conter títulos).
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { spawn } = require('child_process');
const { EventEmitter } = require('events');

class WinHelper extends EventEmitter {
  constructor({ log = console } = {}) {
    super();
    this.log = log;
    this.child = null;
    this.last = null;
    this.stopped = false;
    this.restarts = 0;
  }

  static supported() { return process.platform === 'win32'; }

  _script() {
    // Dentro do app empacotado o script fica no asar; o PowerShell não lê asar, então copiamos.
    const src = path.join(__dirname, 'win', 'clippy-win-helper.ps1');
    const dir = path.join(os.tmpdir(), 'clippy-companion');
    fs.mkdirSync(dir, { recursive: true });
    const dst = path.join(dir, 'clippy-win-helper.ps1');
    fs.writeFileSync(dst, '\ufeff' + fs.readFileSync(src, 'utf8')); // BOM: o PowerShell 5.1 precisa para acentos
    return dst;
  }

  start() {
    if (!WinHelper.supported()) return false;
    this.stopped = false;
    const ps = path.join(process.env.SystemRoot || 'C:\\Windows', 'System32', 'WindowsPowerShell', 'v1.0', 'powershell.exe');
    const child = spawn(ps, ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-WindowStyle', 'Hidden',
      '-File', this._script(), '-ParentPid', String(process.pid)], { windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
    this.child = child;
    let buf = '';
    child.stdout.setEncoding('utf8');
    child.stdout.on('data', (d) => {
      buf += d;
      let nl;
      while ((nl = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, nl).trim();
        buf = buf.slice(nl + 1);
        if (!line) continue;
        let j;
        try { j = JSON.parse(line); } catch { continue; }
        if (j.t === 'geom') this.emit('geom', j.g);
        else { this.last = j; this.emit('status', j); }
      }
    });
    child.stderr.on('data', () => {});
    child.on('exit', (code) => {
      this.child = null;
      if (this.stopped) return;
      if (this.restarts++ < 5) { this.log.warn(`[win] auxiliar saiu (código ${code}); reiniciando`); setTimeout(() => this.start(), 3000); }
      else this.log.warn('[win] auxiliar falhou várias vezes; detecção desativada');
    });
    return true;
  }

  stop() { this.stopped = true; if (this.child) this.child.kill(); }
}

module.exports = { WinHelper };

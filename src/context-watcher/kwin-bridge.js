// Ponte com o KWin (KDE Plasma 6, Wayland):
//  1) exporta um serviço D-Bus no barramento de sessão (io.github.clippy.Companion)
//  2) carrega o script clippy-watch.js no KWin via org.kde.kwin.Scripting
//  3) o script chama o método Event(json) do nosso serviço quando algo muda.
// Eventos emitidos: 'active' (janela ativa), 'cursor', 'clippy' (geometria), 'input' (pulso), 'hello'.
'use strict';
const fs = require('fs');
const os = require('os');
const path = require('path');
const { EventEmitter } = require('events');
const dbus = require('dbus-next');

const SERVICE = 'io.github.clippy.Companion';
const OBJ_PATH = '/io/github/clippy/Companion';
const IFACE = 'io.github.clippy.Companion';
const PLUGIN = 'clippy-companion-watch';

class KWinBridge extends EventEmitter {
  constructor({ bus, log = console, nearRadius = 260, cursorThrottleMs = 80, instance = '', shortcut = 'Ctrl+Alt+C', askTitle = 'Clippy — pergunta' } = {}) {
    super();
    this.shortcut = instance ? '' : shortcut; // o viewer não registra atalho
    this.askTitle = askTitle;
    // o viewer usa outro nome D-Bus/plugin para poder rodar junto com o Clippy
    this.instance = instance;
    this.service = instance ? `${SERVICE}.${instance}` : SERVICE;
    this.plugin = instance ? `${PLUGIN}-${instance.toLowerCase()}` : PLUGIN;
    this.bus = bus;
    this.log = log;
    this.nearRadius = nearRadius;
    this.cursorThrottleMs = cursorThrottleMs;
    this.loaded = false;
    this.lastEventAt = 0;
    this._watchdog = null;
  }

  static isKDE() {
    const d = `${process.env.XDG_CURRENT_DESKTOP || ''}:${process.env.DESKTOP_SESSION || ''}`;
    return /kde|plasma/i.test(d) || !!process.env.KDE_FULL_SESSION;
  }

  async start() {
    // O serviço D-Bus sempre existe no Linux (clippy-notify usa ele); o script do KWin só no KDE.
    try { await this._exportService(); } catch (e) { this.log.warn('[dbus] serviço não exportado:', e.message); return false; }
    if (!KWinBridge.isKDE()) { this.log.info('[kwin] não é uma sessão KDE; sem script do KWin'); return false; }
    try {
      await this._loadScript();
      this._watchdog = setInterval(() => this._checkAlive().catch(() => {}), 60000);
      this._watchdog.unref && this._watchdog.unref();
      return true;
    } catch (e) {
      this.log.warn('[kwin] falha ao iniciar ponte KWin:', e.message);
      return false;
    }
  }

  async _exportService() {
    if (this._exported) return;
    const self = this;
    class CompanionIface extends dbus.interface.Interface {
      Event(json) {
        self.lastEventAt = Date.now();
        let msg;
        try { msg = JSON.parse(json); } catch { return; }
        if (msg && msg.t) self.emit(msg.t, msg);
      }
    }
    CompanionIface.configureMembers({ methods: { Event: { inSignature: 's', outSignature: '' } } });
    this.bus.export(OBJ_PATH, new CompanionIface(IFACE));
    const r = await this.bus.requestName(this.service, dbus.NameFlag.DO_NOT_QUEUE);
    if (r !== dbus.RequestNameReply.PRIMARY_OWNER && r !== dbus.RequestNameReply.ALREADY_OWNER) {
      throw new Error(`não consegui o nome D-Bus ${this.service} (outra instância rodando?)`);
    }
    this._exported = true;
  }

  _writeScript() {
    const tpl = fs.readFileSync(path.join(__dirname, 'kwin', 'clippy-watch.js'), 'utf8');
    const src = tpl
      .replace('__SERVICE__', this.service).replace('__PATH__', OBJ_PATH).replace('__IFACE__', IFACE)
      .replace('__NEAR_RADIUS__', String(Math.round(this.nearRadius)))
      .replace('__CURSOR_THROTTLE__', String(Math.round(this.cursorThrottleMs)))
      .replace('__PID__', String(this.instance ? 0 : process.pid))
      .replace('__SHORTCUT__', String(this.shortcut || '').replace(/[^\w+\- ]/g, ''))
      .replace('__ASK_TITLE__', this.askTitle.replace(/["\\]/g, ''));
    // Copiamos para um diretório do usuário: dentro do AppImage o caminho é um mount temporário.
    const base = process.env.XDG_RUNTIME_DIR || os.tmpdir();
    const dir = path.join(base, 'clippy-companion');
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
    const file = path.join(dir, `${this.plugin}.js`);
    fs.writeFileSync(file, src, { mode: 0o600 });
    return file;
  }

  async _scripting() {
    const obj = await this.bus.getProxyObject('org.kde.KWin', '/Scripting');
    return obj.getInterface('org.kde.kwin.Scripting');
  }

  async _loadScript() {
    const file = this._writeScript();
    const scripting = await this._scripting();
    try { await scripting.unloadScript(this.plugin); } catch { /* não estava carregado */ }
    // O KWin tem duas versões de loadScript: (s) e (ss). O proxy do dbus-next escolhe a primeira,
    // então chamamos a de dois argumentos explicitamente pela assinatura.
    const reply = await this.bus.call(new dbus.Message({
      destination: 'org.kde.KWin', path: '/Scripting', interface: 'org.kde.kwin.Scripting',
      member: 'loadScript', signature: 'ss', body: [file, this.plugin],
    }));
    const id = reply && Array.isArray(reply.body) ? reply.body[0] : -1;
    if (id < 0) throw new Error('KWin recusou o script (loadScript retornou ' + id + ')');
    let ran = false;
    for (const p of [`/Scripting/Script${id}`, `/${id}`]) {
      try {
        const so = await this.bus.getProxyObject('org.kde.KWin', p);
        await so.getInterface('org.kde.kwin.Script').run();
        ran = true;
        break;
      } catch { /* tenta o próximo caminho */ }
    }
    if (!ran) { try { await scripting.start(); ran = true; } catch { /* ignore */ } }
    if (!ran) throw new Error('não consegui executar o script do KWin');
    this.loaded = true;
    this.log.info('[kwin] script carregado (id ' + id + ')');
  }

  async _checkAlive() {
    // Se o KWin reiniciar, o script some: recarrega.
    const scripting = await this._scripting();
    const ok = await scripting.isScriptLoaded(this.plugin);
    if (!ok) { this.log.warn('[kwin] script sumiu; recarregando'); await this._loadScript(); }
  }

  async stop() {
    if (this._watchdog) clearInterval(this._watchdog);
    if (!this.loaded) return;
    try { const s = await this._scripting(); await s.unloadScript(this.plugin); } catch { /* ignore */ }
    this.loaded = false;
  }
}

module.exports = { KWinBridge, SERVICE, OBJ_PATH, IFACE, PLUGIN };

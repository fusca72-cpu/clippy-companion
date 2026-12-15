// Eventos da área de transferência: link copiado / mensagem de erro copiada.
// DESLIGADO por padrão. Só lê algo se um desses eventos estiver ligado. O conteúdo nunca é guardado
// nem logado: guardamos só um hash para saber se mudou.
// KDE: lê pelo D-Bus do Klipper (acompanha apps Wayland). Reserva: área de transferência do Electron (XWayland/Windows).
'use strict';
const crypto = require('crypto');

module.exports = {
  name: 'clipboard',
  provides: ['ev:clipboard'],
  supported() { return true; },
  create(ctx) {
    let klipper = null, lastHash = null, lastPoll = 0;
    const enabled = () => ctx.eventEnabled('clipboardLink') || ctx.eventEnabled('clipboardError');
    async function readText() {
      if (klipper) { try { return String(await klipper.getClipboardContents()); } catch { klipper = null; } }
      try { return require('electron').clipboard.readText(); } catch { return ''; }
    }
    return {
      async start() {
        if (ctx.bus && ctx.isKDE) {
          try {
            const o = await ctx.bus.getProxyObject('org.kde.klipper', '/klipper');
            klipper = o.getInterface('org.kde.klipper.klipper');
          } catch { klipper = null; }
        }
      },
      stop() {},
      async sample(s, now) {
        if (!enabled()) { lastHash = null; return; }
        const every = (ctx.config.clipboard && ctx.config.clipboard.pollMs) || 1500;
        if (now - lastPoll < every) return;
        lastPoll = now;
        const text = await readText();
        if (!text) return;
        const h = crypto.createHash('sha1').update(text).digest('hex');
        if (lastHash === null) { lastHash = h; return; } // primeira leitura: só registra
        if (h === lastHash) return;
        lastHash = h;
        const t = text.trim();
        if (/^https?:\/\/\S+$/i.test(t) && ctx.eventEnabled('clipboardLink')) { ctx.event('clipboardLink', {}); return; }
        const pats = (ctx.config.clipboard && ctx.config.clipboard.errorPatterns) || [];
        if (t.length > 15 && t.length < 20000 && pats.some((p) => t.toLowerCase().includes(p.toLowerCase())) && ctx.eventEnabled('clipboardError')) {
          ctx.event('clipboardError', {});
        }
      },
    };
  },
};

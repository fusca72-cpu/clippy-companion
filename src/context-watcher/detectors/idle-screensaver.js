// Detector: tempo ocioso.
// Fonte 1: clippy-inputd (último input real de teclado/mouse) — preenchido pelo detector inputd.
// Fonte 2: org.freedesktop.ScreenSaver.GetSessionIdleTime (D-Bus, KDE).
// Fonte 3: pulsos do script do KWin (mouse se mexeu / janela ativa mudou).
'use strict';

module.exports = {
  name: 'idle-screensaver',
  provides: ['idle'],
  supported(ctx) { return !!ctx.bus; },
  create(ctx) {
    let iface = null;
    let ssReliable = false;   // só confiamos no ScreenSaver depois que ele reportar algo > 2 s
    let lastPulse = Date.now();
    const pulse = () => { lastPulse = Date.now(); };
    return {
      async start() {
        for (const p of ['/org/freedesktop/ScreenSaver', '/ScreenSaver']) {
          try {
            const o = await ctx.bus.getProxyObject('org.freedesktop.ScreenSaver', p);
            const i = o.getInterface('org.freedesktop.ScreenSaver');
            await i.GetSessionIdleTime();
            iface = i; break;
          } catch { /* tenta o próximo */ }
        }
        if (!iface) ctx.log.info('[idle] GetSessionIdleTime indisponível; usando daemon/pulsos do KWin');
        if (ctx.kwin) { ctx.kwin.on('input', pulse); ctx.kwin.on('active', pulse); }
      },
      stop() { if (ctx.kwin) { ctx.kwin.off('input', pulse); ctx.kwin.off('active', pulse); } },
      async sample(s, now) {
        // O detector inputd roda antes; se ele tem o dado, é o mais preciso.
        if (s.input && s.input.available && s.input.lastInputMs != null) {
          s.idleMs = s.input.lastInputMs; s.idleSource = 'clippy-inputd'; return;
        }
        if (iface) {
          try {
            const v = Number(await iface.GetSessionIdleTime()); // milissegundos no KDE
            if (v > 2000) ssReliable = true;
            if (ssReliable) { s.idleMs = v; s.idleSource = 'ScreenSaver'; return; }
          } catch { iface = null; }
        }
        s.idleMs = now - lastPulse; s.idleSource = 'kwin-pulse';
      },
    };
  },
};

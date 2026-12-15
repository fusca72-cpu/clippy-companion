// Eventos de bateria: fraca (≤ 15% descarregando) e carregador conectado.
// Linux: UPower (D-Bus). Windows: GetSystemPowerStatus pelo auxiliar.
'use strict';

module.exports = {
  name: 'battery',
  provides: ['ev:battery'],
  supported(ctx) { return (process.platform === 'linux' && !!ctx.bus) || (process.platform === 'win32' && !!ctx.win); },
  create(ctx) {
    let props = null, lastPoll = 0, prev = null, warnedLow = false;
    async function read() {
      if (process.platform === 'win32') {
        const b = ctx.win.last && ctx.win.last.battery;
        return b ? { present: true, percent: b.percent, charging: !!b.charging } : null;
      }
      if (!props) return null;
      const v = (x) => (x && 'value' in x ? x.value : x);
      const present = v(await props.Get('org.freedesktop.UPower.Device', 'IsPresent'));
      if (!present) return null;
      const percent = Math.round(v(await props.Get('org.freedesktop.UPower.Device', 'Percentage')));
      const state = v(await props.Get('org.freedesktop.UPower.Device', 'State')); // 1 carregando, 2 descarregando, 4 cheia
      return { present: true, percent, charging: state === 1 || state === 4 };
    }
    return {
      async start() {
        if (process.platform === 'linux') {
          try {
            const o = await ctx.bus.getProxyObject('org.freedesktop.UPower', '/org/freedesktop/UPower/devices/DisplayDevice');
            props = o.getInterface('org.freedesktop.DBus.Properties');
          } catch { props = null; } // PC sem UPower/bateria: detector fica quieto
        }
      },
      stop() {},
      async sample(s, now) {
        if (now - lastPoll < 30000) { s.battery = prev; return; } // a cada 30 s basta
        lastPoll = now;
        let b = null;
        try { b = await read(); } catch { b = null; }
        s.battery = b;
        if (!b) { prev = null; return; }
        if (prev) {
          if (b.charging && !prev.charging && ctx.eventEnabled('batteryCharging')) ctx.event('batteryCharging', { percent: b.percent });
        }
        if (!b.charging && b.percent <= 15 && !warnedLow) { warnedLow = true; if (ctx.eventEnabled('batteryLow')) ctx.event('batteryLow', { percent: b.percent }); }
        if (b.charging || b.percent > 20) warnedLow = false;
        prev = b;
      },
    };
  },
};

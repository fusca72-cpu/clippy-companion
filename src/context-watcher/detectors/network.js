// Eventos de rede: internet caiu / voltou. Não faz nenhuma requisição: só pergunta ao sistema.
// Linux: NetworkManager (D-Bus, propriedade State). Windows: NetworkInterface.GetIsNetworkAvailable pelo auxiliar.
'use strict';

module.exports = {
  name: 'network',
  provides: ['ev:network'],
  supported(ctx) { return (process.platform === 'linux' && !!ctx.bus) || (process.platform === 'win32' && !!ctx.win); },
  create(ctx) {
    let props = null, prev = null, lastPoll = 0;
    async function online() {
      if (process.platform === 'win32') return ctx.win.last ? ctx.win.last.online !== false : null;
      if (!props) return null;
      const st = await props.Get('org.freedesktop.NetworkManager', 'State');
      const v = st && 'value' in st ? st.value : st;
      return v >= 70 ? true : v <= 20 ? false : null; // 70 = conectado; 20 = desconectado; meio-termo = ignora
    }
    return {
      async start() {
        if (process.platform === 'linux') {
          try {
            const o = await ctx.bus.getProxyObject('org.freedesktop.NetworkManager', '/org/freedesktop/NetworkManager');
            props = o.getInterface('org.freedesktop.DBus.Properties');
          } catch { props = null; }
        }
      },
      stop() {},
      async sample(s, now) {
        if (now - lastPoll < 6000) { s.online = prev; return; }
        lastPoll = now;
        let on = null;
        try { on = await online(); } catch { on = null; }
        s.online = on;
        if (on === null) return;
        if (prev !== null && on !== prev) {
          const name = on ? 'networkUp' : 'networkDown';
          if (ctx.eventEnabled(name)) ctx.event(name, {});
        }
        prev = on;
      },
    };
  },
};

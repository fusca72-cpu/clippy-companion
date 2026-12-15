// Detector: música/mídia via MPRIS (D-Bus). Funciona com Spotify, Firefox, VLC, mpv...
// Título e artista ficam só em memória.
'use strict';

const PREFIX = 'org.mpris.MediaPlayer2.';

module.exports = {
  name: 'mpris',
  provides: ['media'],
  supported(ctx) { return !!ctx.bus; },
  create(ctx) {
    const bus = ctx.bus;
    const proxies = new Map(); // nome -> Properties iface
    let dbusIface = null;
    let lastList = 0;
    let names = [];

    async function props(name) {
      if (proxies.has(name)) return proxies.get(name);
      const obj = await bus.getProxyObject(name, '/org/mpris/MediaPlayer2');
      const p = obj.getInterface('org.freedesktop.DBus.Properties');
      proxies.set(name, p);
      return p;
    }

    const val = (v) => (v && typeof v === 'object' && 'value' in v ? v.value : v);

    return {
      async start() {
        const o = await bus.getProxyObject('org.freedesktop.DBus', '/org/freedesktop/DBus');
        dbusIface = o.getInterface('org.freedesktop.DBus');
      },
      stop() { proxies.clear(); },
      async sample(s, now) {
        if (now - lastList > 4000) {
          lastList = now;
          names = (await dbusIface.ListNames()).filter((n) => n.startsWith(PREFIX));
          for (const k of proxies.keys()) if (!names.includes(k)) proxies.delete(k);
        }
        let best = null;
        for (const name of names) {
          try {
            const p = await props(name);
            const status = val(await p.Get('org.mpris.MediaPlayer2.Player', 'PlaybackStatus'));
            if (status !== 'Playing' && best) continue;
            const md = val(await p.Get('org.mpris.MediaPlayer2.Player', 'Metadata')) || {};
            const title = val(md['xesam:title']) || '';
            const artistV = val(md['xesam:artist']);
            const artist = Array.isArray(artistV) ? artistV.join(', ') : (artistV || '');
            const entry = { playing: status === 'Playing', status, player: name.slice(PREFIX.length).split('.')[0], title, artist, trackKey: `${name}|${title}|${artist}` };
            if (!best || (entry.playing && !best.playing)) best = entry;
          } catch { proxies.delete(name); }
        }
        s.media = best || { playing: false, status: 'Stopped', player: '', title: '', artist: '', trackKey: '' };
      },
    };
  },
};

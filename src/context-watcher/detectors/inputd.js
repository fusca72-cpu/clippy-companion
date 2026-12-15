// Detector: lê o socket do clippy-inputd (/run/clippy/input.sock).
// O daemon só expõe contagens agregadas: teclas/min, atividade do mouse, segundos desde o último input.
// Se o daemon não estiver instalado, available=false e o app usa dedução.
'use strict';
const net = require('net');

const SOCK = process.env.CLIPPY_INPUT_SOCKET || '/run/clippy/input.sock';

function query() {
  return new Promise((resolve) => {
    let buf = '';
    const c = net.createConnection(SOCK);
    const done = (v) => { c.destroy(); resolve(v); };
    c.setTimeout(800, () => done(null));
    c.on('data', (d) => { buf += d; if (buf.includes('\n')) done(buf); });
    c.on('end', () => done(buf || null));
    c.on('error', (e) => done({ error: e.code }));
  });
}

module.exports = {
  name: 'inputd',
  provides: ['input'],
  supported() { return process.platform === 'linux'; },
  create(ctx) {
    let warned = false;
    return {
      start() {},
      stop() {},
      async sample(s) {
        const r = await query();
        if (!r || typeof r !== 'string') {
          if (!warned) { ctx.log.info(`[inputd] daemon indisponível (${(r && r.error) || 'sem resposta'}); modo de dedução`); warned = true; }
          s.input = { available: false, error: (r && r.error) || 'timeout' };
          return;
        }
        try {
          const j = JSON.parse(r.split('\n')[0]);
          s.input = {
            available: true,
            kpm: j.keys_per_min | 0,
            mouse: j.mouse_events_per_min | 0,
            clicks: j.clicks_per_min | 0,
            lastInputMs: (j.seconds_since_input | 0) * 1000,
            devices: j.devices | 0,
          };
          warned = false;
        } catch { s.input = { available: false, error: 'json' }; }
      },
    };
  },
};

// Detector: uso de CPU.
// Linux: lê /proc/stat diretamente. Windows: os.cpus() (mesmos contadores do sistema).
'use strict';
const fs = require('fs');
const os = require('os');

function readProc() {
  const line = fs.readFileSync('/proc/stat', 'utf8').split('\n', 1)[0];
  const v = line.trim().split(/\s+/).slice(1).map(Number);
  const idle = v[3] + (v[4] || 0); // idle + iowait
  const total = v.reduce((a, b) => a + b, 0);
  return { idle, total };
}

function readOs() {
  let idle = 0, total = 0;
  for (const c of os.cpus()) {
    const t = c.times;
    idle += t.idle;
    total += t.user + t.nice + t.sys + t.idle + t.irq;
  }
  return { idle, total };
}

const read = fs.existsSync('/proc/stat') ? readProc : readOs;

module.exports = {
  name: 'cpu',
  provides: ['cpu'],
  supported() { return true; },
  create(ctx) {
    let prev = null;
    let highSince = 0;
    const threshold = () => {
      const h = ctx.config.activities && ctx.config.activities.heavyLoad;
      return (h && h.when && h.when.cpuMinPercent) || 85;
    };
    return {
      start() { prev = read(); },
      stop() {},
      sample(s, now) {
        const cur = read();
        const dt = cur.total - prev.total;
        const percent = dt > 0 ? Math.round(100 * (1 - (cur.idle - prev.idle) / dt)) : 0;
        prev = cur;
        if (percent >= threshold()) { if (!highSince) highSince = now; } else highSince = 0;
        s.cpu = { percent, highSince };
      },
    };
  },
};

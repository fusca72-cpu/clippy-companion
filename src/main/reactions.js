// Reações automáticas (v1.3), puras e testáveis:
//  - Routine: almoço, café, fim do expediente (uma vez por dia, numa janela de horário) e água/postura (a cada N min)
//  - Startle: cursor passando muito rápido perto do Clippy → susto
//  - Spree: digitação muito rápida por um tempo (só a contagem de teclas por minuto, nunca quais teclas)
'use strict';

const hm = (s) => { const [h, m] = String(s).split(':').map(Number); return h * 60 + (m || 0); };
const ymd = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;

class Routine {
  // cfg = contexts.json → routine; done = { id: 'AAAA-MM-DD' } (vem de settings); enabled(id) → bool
  constructor(cfg, { done = {}, enabled = () => true, startedAt = Date.now() } = {}) {
    this.items = Object.entries(cfg || {}).filter(([k]) => !k.startsWith('_')).map(([id, c]) => ({ id, ...c }));
    this.done = { ...done };
    this.enabled = enabled;
    this.lastAt = {};
    for (const it of this.items) if (it.everyMin) this.lastAt[it.id] = startedAt;
  }
  // devolve o item a falar agora (ou null). Não marca: chame mark(id) se ele realmente falou.
  due(now = new Date(), { active = true } = {}) {
    if (!active) return null;
    const mins = now.getHours() * 60 + now.getMinutes();
    const today = ymd(now);
    for (const it of this.items) {
      if (!this.enabled(it.id, it)) continue;
      if (it.weekdays && !it.weekdays.includes(now.getDay())) continue;
      if (it.from && it.to) {
        if (mins < hm(it.from) || mins >= hm(it.to)) continue;
        if (!it.everyMin && this.done[it.id] === today) continue;
      }
      if (it.everyMin && now.getTime() - (this.lastAt[it.id] || 0) < it.everyMin * 60000) continue;
      return it;
    }
    return null;
  }
  mark(id, now = new Date()) {
    const it = this.items.find((x) => x.id === id);
    if (!it) return;
    if (it.everyMin) this.lastAt[id] = now.getTime();
    else this.done[id] = ymd(now);
  }
  // após uma pausa longa (ocioso), os lembretes periódicos recomeçam a contar
  resetIntervals(now = Date.now()) { for (const it of this.items) if (it.everyMin) this.lastAt[it.id] = now; }
}

class Startle {
  // velocidade em px/s (coordenadas da janela do Clippy, DIP), raio em DIP
  constructor({ minSpeed = 2600, radius = 150, cooldownMs = 60000 } = {}) { Object.assign(this, { minSpeed, radius, cooldownMs }); this.prev = null; this.last = -Infinity; }
  // x, y = cursor relativo ao centro do Clippy; devolve true quando deve levar um susto
  feed(x, y, t = Date.now()) {
    const p = this.prev;
    this.prev = { x, y, t };
    if (!p || t - p.t > 400 || t - p.t < 8) return false;
    const speed = Math.hypot(x - p.x, y - p.y) / ((t - p.t) / 1000);
    // distância mínima do segmento até o Clippy
    const dx = x - p.x, dy = y - p.y, len2 = dx * dx + dy * dy || 1;
    const k = Math.max(0, Math.min(1, -(p.x * dx + p.y * dy) / len2));
    const dist = Math.hypot(p.x + k * dx, p.y + k * dy);
    if (speed >= this.minSpeed && dist <= this.radius && t - this.last >= this.cooldownMs) { this.last = t; return true; }
    return false;
  }
}

class Spree {
  constructor({ minKpm = 300, sustainMs = 20000, cooldownMs = 1800000 } = {}) { Object.assign(this, { minKpm, sustainMs, cooldownMs }); this.since = null; this.last = -Infinity; }
  feed(kpm, t = Date.now()) {
    if (kpm == null || kpm < this.minKpm) { this.since = null; return false; }
    if (this.since == null) this.since = t;
    if (t - this.since >= this.sustainMs && t - this.last >= this.cooldownMs) { this.last = t; this.since = null; return true; }
    return false;
  }
}

// Detector de carinho/cócegas (usado no renderer; aqui para teste e documentação)
// pontos = [{x, t}] do cursor sobre o Clippy; cócegas = muitas inversões de direção horizontal em pouco tempo
function isTickle(points, { windowMs = 1200, minFlips = 5, minAmp = 6 } = {}) {
  if (points.length < 4) return false;
  const end = points[points.length - 1].t;
  const pts = points.filter((p) => end - p.t <= windowMs);
  let flips = 0, dir = 0, anchor = pts[0] ? pts[0].x : 0;
  for (let i = 1; i < pts.length; i++) {
    const d = pts[i].x - anchor;
    if (Math.abs(d) < minAmp) continue;
    const s = Math.sign(d);
    if (dir && s !== dir) flips++;
    dir = s; anchor = pts[i].x;
  }
  return flips >= minFlips;
}

module.exports = { Routine, Startle, Spree, isTickle, ymd };

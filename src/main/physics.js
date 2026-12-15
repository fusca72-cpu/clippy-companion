// Física do arremesso (pura, testável). Coordenadas em DIP; o "corpo" é o retângulo do sprite.
'use strict';

const DEFAULTS = {
  gravity: 2600,        // px/s²
  restitution: 0.45,    // quanto sobra da velocidade ao quicar
  floorFriction: 0.82,  // fator por quique no chão (horizontal)
  airDrag: 0.998,       // por passo
  maxSpeed: 4000,
  throwMinSpeed: 650,   // abaixo disso, soltar não é arremesso
  restSpeed: 60,
};

// Velocidade de soltura a partir das últimas amostras do arrasto [{x,y,t}]
function releaseVelocity(samples, windowMs = 90) {
  if (!samples || samples.length < 2) return { vx: 0, vy: 0 };
  const last = samples[samples.length - 1];
  let first = samples[0];
  for (let i = samples.length - 1; i >= 0; i--) { if (last.t - samples[i].t > windowMs) break; first = samples[i]; }
  const dt = (last.t - first.t) / 1000;
  if (dt <= 0) return { vx: 0, vy: 0 };
  return { vx: (last.x - first.x) / dt, vy: (last.y - first.y) / dt };
}

// "Sacudir": várias inversões de direção rápidas no último ~1,2 s
function isShake(samples, { windowMs = 1200, minReversals = 4, minStep = 12 } = {}) {
  if (!samples || samples.length < 4) return false;
  const tEnd = samples[samples.length - 1].t;
  const pts = samples.filter((s) => tEnd - s.t <= windowMs);
  let rev = 0, lastDir = 0, acc = 0;
  for (let i = 1; i < pts.length; i++) {
    const dx = pts[i].x - pts[i - 1].x;
    acc += dx;
    if (Math.abs(acc) < minStep) continue;
    const dir = Math.sign(acc);
    if (lastDir && dir !== lastDir) rev++;
    lastDir = dir; acc = 0;
  }
  return rev >= minReversals;
}

// Estado: { x, y, vx, vy } = canto superior esquerdo do corpo; bounds = {left, top, right, bottom} onde o corpo pode ficar
function step(st, body, bounds, dt, opt = DEFAULTS) {
  const o = { ...DEFAULTS, ...opt };
  let { x, y, vx, vy } = st;
  vy += o.gravity * dt;
  vx *= o.airDrag; vy *= o.airDrag;
  const sp = Math.hypot(vx, vy);
  if (sp > o.maxSpeed) { vx *= o.maxSpeed / sp; vy *= o.maxSpeed / sp; }
  x += vx * dt; y += vy * dt;
  let bounced = false;
  const minX = bounds.left, maxX = bounds.right - body.w, minY = bounds.top, maxY = bounds.bottom - body.h;
  if (x < minX) { x = minX; vx = -vx * o.restitution; bounced = true; }
  if (x > maxX) { x = maxX; vx = -vx * o.restitution; bounced = true; }
  if (y < minY) { y = minY; vy = -vy * o.restitution; bounced = true; }
  let onFloor = false;
  if (y >= maxY) {
    y = maxY; onFloor = true;
    if (vy > 0) { vy = -vy * o.restitution; vx *= o.floorFriction; bounced = true; }
    if (Math.abs(vy) < 140) vy = 0;            // não fica "tremendo" no chão
    if (vy === 0) vx *= Math.pow(0.02, dt);    // atrito ao deslizar
  }
  const resting = onFloor && vy === 0 && Math.abs(vx) < o.restSpeed;
  if (resting) vx = 0;
  return { x, y, vx, vy, bounced, onFloor, resting };
}

// Simula até pousar (para testes)
function simulate(st, body, bounds, { dt = 1 / 60, maxSteps = 2000, opt } = {}) {
  let s = { ...st }, bounces = 0, steps = 0;
  while (steps++ < maxSteps) {
    s = step(s, body, bounds, dt, opt);
    if (s.bounced) bounces++;
    if (s.resting) break;
  }
  return { ...s, bounces, steps };
}

module.exports = { DEFAULTS, releaseVelocity, isShake, step, simulate };

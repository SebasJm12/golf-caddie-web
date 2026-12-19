// Parte 2 y Parte 9 de 18EDGE-calculos.md: handicap de juego y WHS.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp, aPar } = require('./escenario');

const app = nuevaApp();

test('2.2 Course Handicap: índice 12.0, CR 74.8, slope 120, par 72 → 16', () => {
  assert.equal(app.ev('whsCourseHcp(12,120,74.8,72)'), 16);
});

test('2.2 Playing Handicap al 80%: CH 16 → 13; al 100% → 16', () => {
  assert.equal(app.ev('whsPlayingHcp(16,0.8)'), 13);
  assert.equal(app.ev('whsPlayingHcp(16,1)'), 16);
});

test('9.4 índice inverso: CH 16 en Alamo Azules → 12.4', () => {
  assert.equal(app.ev('whsIndexFromCourseHcp(16,120,74.8,72)'), 12.4);
});

test('9.3 diferencial: AGS 90, CR 74.8, slope 120, PCC 0 → 14.3', () => {
  assert.equal(app.ev('rHalfUp(whsDiff(90,74.8,120,0),1)'), 14.3);
});

test('2.3 golpes por hoyo: n=4 recibe en ventajas 1–4; n=22 dos golpes en 1–4', () => {
  assert.deepEqual(app.json('[1,4,5,18].map(si=>whsStrokes(4,si))'), [1, 1, 0, 0]);
  assert.deepEqual(app.json('[1,4,5,18].map(si=>whsStrokes(22,si))'), [2, 2, 1, 1]);
  // plus handicap devuelve golpes en los hoyos más fáciles
  assert.deepEqual(app.json('[18,17,1].map(si=>whsStrokes(-2,si))'), [-1, -1, 0]);
});

test('2.1 effHp sin salida: índice tal cual, y 80% redondeado', () => {
  app.montar({ players: [{ id: 'a', name: 'A', hp: 14 }] });
  assert.equal(app.ev("effHp(14,'a')"), 14);
  app.montar({ players: [{ id: 'a', name: 'A', hp: 14 }], cfg: { pct80: true } });
  assert.equal(app.ev("effHp(14,'a')"), 11); // round(11.2)
});

test('2.1 effHp con salida WHS válida: índice 12 → juega con 16 (100%) y 13 (80%)', () => {
  const tees = [{ id: 'az', name: 'Azules', cr: 74.8, slope: 120 }];
  app.montar({ players: [{ id: 'a', name: 'A', hp: 12 }], tees, teeId: 'az' });
  assert.equal(app.ev("effHp(12,'a')"), 16);
  app.montar({ players: [{ id: 'a', name: 'A', hp: 12 }], tees, teeId: 'az', cfg: { pct80: true } });
  assert.equal(app.ev("effHp(12,'a')"), 13);
});

test('2.1 effHp con corrección del admin (chOverride) manda sobre el índice', () => {
  app.montar({ players: [{ id: 'a', name: 'A', hp: 10 }], cfg: { chOverride: { a: 20 } } });
  assert.equal(app.ev("effHp(10,'a')"), 20);
  app.montar({ players: [{ id: 'a', name: 'A', hp: 10 }], cfg: { chOverride: { a: 20 }, pct80: true } });
  assert.equal(app.ev("effHp(10,'a')"), 16);
});

// Historial para whsReplay: campo par 72, CR 72, slope 113 → diferencial = AGS − 72.
const TEE = { name: 'Prueba', cr: 72, slope: 113, par: aPar(), si: [7, 17, 9, 11, 13, 1, 15, 5, 3, 12, 8, 18, 2, 4, 16, 6, 10, 14] };
const tarjetaDif = dif => aPar(Object.fromEntries([...Array(dif).keys()].map(h => [h, TEE.par[h] + 1]))); // dif bogeys
function historial(difs) {
  return difs.map((dif, i) => ({
    id: 'h' + i,
    date: '2026-01-' + String(i + 1).padStart(2, '0'),
    tee: TEE,
    snap: { scores: { a: tarjetaDif(dif) }, cfg: { start: 1 } },
  }));
}

test('9.5 Regla 5.2: 3 rondas con diferencial 12 → índice 10.0 (mejor 1, ajuste −2)', () => {
  app.montar({ players: [{ id: 'a', name: 'A', hp: 0 }], history: historial([12, 12, 12]) });
  const r = app.json("(()=>{const x=whsReplay('a');return{hi:x.hi,diffs:x.recs.map(r=>r.diff)}})()");
  assert.deepEqual(r.diffs, [12, 12, 12]);
  assert.equal(r.hi, 10);
});

test('9.7 soft cap: low 10.0 y cálculo 14.0 → 13.5', () => {
  // 3 rondas de 12 (índice 10.0 = low) y luego 20 de 14: la ventana queda en puro 14 → cálculo 14.0.
  app.montar({ players: [{ id: 'a', name: 'A', hp: 0 }], history: historial([12, 12, 12].concat(Array(20).fill(14))) });
  const r = app.json("(()=>{const x=whsReplay('a');const u=x.recs[x.recs.length-1];return{hi:x.hi,low:u.low,cap:u.cap}})()");
  assert.equal(r.low, 10);
  assert.equal(r.hi, 13.5);
  assert.equal(r.cap, 'soft');
});

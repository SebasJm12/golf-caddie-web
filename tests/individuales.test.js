// Parte 4 de 18EDGE-calculos.md: individuales (rayas, presiones, ventajas, doble o nada).
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp } = require('./escenario');

const app = nuevaApp();

// Ejemplo 4.4: El Bosque sin salida WHS; Juan HP 10 (A) contra Pedro HP 14 (B), montos 20/20/20.
// Pedro recibe 4 golpes: hoyos 6, 13, 9 y 14 (índices 5, 12, 8, 13).
const JUAN = [4, 4, 3, 5, 4, 4, 3, 6, 5, /* 38 */ 5, 4, 3, 5, 5, 4, 4, 4, 5 /* 39 */];
const PEDRO = [5, 5, 4, 4, 4, 4, 3, 6, 7, /* netos 40 */ 5, 4, 3, 5, 5, 3, 6, 4, 5 /* netos 38 */];
const UNITS_JUAN = Array(18).fill(0); UNITS_JUAN[0] = 1; // birdie en el 1

function duelo({ cfg = {}, extra = {}, juan = JUAN, pedro = PEDRO } = {}) {
  app.montar({
    players: [{ id: 'juan', name: 'Juan', hp: 10 }, { id: 'pedro', name: 'Pedro', hp: 14 }],
    scores: { juan, pedro },
    units: { juan: UNITS_JUAN, pedro: Array(18).fill(0) },
    cfg,
    extra,
  });
  return app.json("(()=>{const [a,b]=PL();const r=duelCalc(a,b);return{m:r.m,d:r.d,hp:r.hp,det:{frontSum:r.det.frontSum,backSum:r.det.backSum,medal:r.det.medal,match:r.det.match,frontTotRaya:r.det.frontTotRaya,backTotRaya:r.det.backTotRaya,pre:r.det.pre,dbl:!!r.det.dbl,finals:r.det.pr&&r.det.pr.map(p=>p.finals)}}})()");
}

test('4.4 Rayas al 100%: Juan vs Pedro → +$40 (80 − 60 + 20)', () => {
  const r = duelo();
  assert.equal(r.d, -4);
  assert.equal(r.det.frontTotRaya, 1);
  assert.equal(r.det.frontSum, 4);
  assert.equal(r.det.backTotRaya, -1);
  assert.equal(r.det.backSum, -3);
  assert.equal(r.det.medal, 1);
  assert.equal(r.m, 40);
});

test('4.4 calc(): el total de cada jugador es la suma de sus duelos encendidos (cuadre en 0)', () => {
  duelo({ cfg: { playInd: true } });
  const t = app.json('calc().tot');
  assert.deepEqual(t, { juan: 40, pedro: -40 });
  duelo(); // todo apagado (default de Hoy): no hay dinero
  assert.deepEqual(app.json('calc().tot'), { juan: 0, pedro: 0 });
});

test('Rayas al 80%: d = 8 − 11 = −3, Pedro ya no recibe en el 14 → +$80', () => {
  const r = duelo({ cfg: { pct80: true } });
  assert.equal(r.d, -3);
  assert.equal(r.det.frontSum, 4);
  assert.equal(r.det.backTotRaya, 0);
  assert.equal(r.det.backSum, -1);
  assert.equal(r.det.medal, 1);
  assert.equal(r.m, 80);
});

test('4.6 Presiones al 100% (T=2): Principal/A por vuelta, match 0 → +$40', () => {
  const r = duelo({ cfg: { mode: 'presiones' } });
  assert.deepEqual(r.det.finals, [[2, 0], [-2, 0]]);
  assert.equal(r.det.frontSum, 3); // puntos 1 + units 1 + raya 1
  assert.equal(r.det.backSum, -2); // puntos −1 + raya −1
  assert.equal(r.det.match, 0);
  assert.equal(r.m, 40);
});

test('4.6 Presiones al 80%: match +1 se paga a u3 → +$100', () => {
  const r = duelo({ cfg: { mode: 'presiones', pct80: true } });
  assert.deepEqual(r.det.finals, [[2, 0], [-1, 1]]);
  assert.equal(r.det.frontSum, 3);
  assert.equal(r.det.backSum, 0);
  assert.equal(r.det.medal, 1);
  assert.equal(r.det.match, 1);
  assert.equal(r.m, 100);
});

test('4.6 pressRun: tabla del ejemplo (T=2) → finales +1, −1, +1; puntos +1', () => {
  const pr = app.json('pressRun([1,1,0,-1,-1,-1,0,1,1],2,5)');
  assert.deepEqual(pr.finals, [1, -1, 1]);
  assert.deepEqual(pr.starts, [0, 2, 5]); // A abre en el 3, B en el 6
  assert.deepEqual(pr.hist[0], [1, 2, 2, 1, 0, -1, -1, 0, 1]);
  assert.equal(pr.pts, 1);
});

test('4.6 pressRun: máximo 5 apuestas en individuales y 8 en parejas', () => {
  assert.equal(app.json('pressRun([1,1,1,1,1,1,1,1,1],2,5)').finals.length, 5);
  assert.equal(app.json('pressRun([1,1,1,1,1,1,1,1,1],1,8)').finals.length, 8);
  assert.equal(app.json('pressRun([1,1,1,1,1,1,1,1,1],3,8)').finals.length, 3); // abre en el 4 y en el 7
});

test('4.1 ventaja automática = HJ(A) − HJ(B); en orden inverso cambia el signo', () => {
  duelo();
  assert.equal(app.ev('(()=>{const [a,b]=PL();return duelCalc(b,a).d})()'), 4);
  assert.equal(app.ev('(()=>{const [a,b]=PL();return duelCalc(b,a).m})()'), -40);
});

test('4.1 ventaja manual (vManual) manda sobre la automática, orientada por stablePid', () => {
  const r = duelo({ extra: { bets: { 'juan|pedro': { u1: 20, u2: 20, u3: 20, vManual: '-6' } } } });
  assert.equal(r.d, -6); // Pedro recibe 6
  assert.equal(app.ev('(()=>{const [a,b]=PL();return duelCalc(b,a).d})()'), 6);
  const r2 = duelo({ extra: { bets: { 'juan|pedro': { u1: 20, u2: 20, u3: 20, vManual: '2' } } } });
  assert.equal(r2.d, 2); // Juan recibe 2
});

test('4.7 ajuste de ventajas: con "Ajustar" el ajuste se suma a la automática', () => {
  const r = duelo({ extra: { adjOn: { 'juan|pedro': true }, adj: { 'juan|pedro': 1 } } });
  assert.equal(r.d, -3);
  const r2 = duelo({ extra: { adjOn: {}, adj: { 'juan|pedro': 1 } } }); // sin "Ajustar" no cuenta
  assert.equal(r2.d, -4);
});

test('4.4 montos por duelo: u1/u2/u3 distintos', () => {
  const r = duelo({ extra: { bets: { 'juan|pedro': { u1: 50, u2: 10, u3: 100, vManual: '' } } } });
  assert.equal(r.m, 4 * 50 - 3 * 10 + 1 * 100);
});

test('4.5 doble o nada: empate en el último paga lo que iba (+$40)', () => {
  const r = duelo({ extra: { dobles: { 'juan|pedro': true } } });
  assert.equal(r.det.pre, 40); // 4×20 + (−2)×20
  assert.equal(r.det.dbl, true);
  assert.equal(r.m, 40);
});

test('4.5 doble o nada: gana el último el que iba ganando → doble (+$80)', () => {
  const pedro = PEDRO.slice(); pedro[17] = 6;
  const r = duelo({ extra: { dobles: { 'juan|pedro': true } }, pedro });
  assert.equal(r.m, 80);
});

test('4.5 doble o nada: gana el último el que iba perdiendo → nada ($0)', () => {
  const juan = JUAN.slice(); juan[17] = 6;
  const r = duelo({ extra: { dobles: { 'juan|pedro': true } }, juan });
  assert.equal(r.det.pre, 40);
  assert.equal(r.m, 0);
});

test('4.5 doble o nada no aplica en presiones', () => {
  const r = duelo({ cfg: { mode: 'presiones' }, extra: { dobles: { 'juan|pedro': true } } });
  assert.equal(r.det.dbl, false);
  assert.equal(r.m, 40);
});

test('4.8 DQ de un jugador → m = 0', () => {
  const r = duelo({ cfg: { dq: { pedro: true } } });
  assert.equal(r.m, 0);
});

test('4.7 al archivar, gana A → A recibe 1 golpe menos la próxima vez (aunque el id local ordene al revés)', () => {
  // id local de Juan > id local de Pedro, pero su stablePid (profile_id) es menor.
  app.montar({
    players: [{ id: 'z1', name: 'Juan', hp: 10, profile_id: 'a-prof' }, { id: 'a1', name: 'Pedro', hp: 14, profile_id: 'b-prof' }],
    scores: { z1: JUAN, a1: PEDRO },
    units: { z1: UNITS_JUAN, a1: Array(18).fill(0) },
    cfg: { playInd: true },
    extra: { adjOn: { 'a-prof|b-prof': true } },
  });
  assert.equal(app.ev("(()=>{const P=PL();const j=P.find(p=>p.id==='z1'),p=P.find(p=>p.id==='a1');return duelCalc(j,p).m})()"), 40);
  app.ev('archiveRound()');
  assert.deepEqual(app.json('curRound().adj'), { 'a-prof|b-prof': -1 });
  // la jugada nueva arranca vacía: se vuelve a marcar quién juega para medir la ventaja
  assert.equal(app.ev("(()=>{const j=S.players.find(p=>p.id==='z1'),p=S.players.find(p=>p.id==='a1');curRound().adjOn={'a-prof|b-prof':true};return autoD(j,p)})()"), -5);
  assert.equal(app.json('S.groups[S.activeGroup].adjHist.length'), 1);
});

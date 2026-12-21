// Salida shotgun (Golf Caddy): cada foursome sale de un hoyo distinto
// (cfg.shotgun = { foursome: hoyo }). Las vueltas siguen siendo 1–9 y 10–18
// para todos (cfg.start = 1), así que el dinero es el de siempre; lo que
// cambia es el orden de juego de cada foursome: racha de birdies, Castigo y
// la navegación de Scores. Las rondas sin shotgun no cambian (Fase 0).
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../nube.js');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const app = nuevaApp();
const PLAYERS = [
  { id: 'ana', name: 'Ana', hp: 10 }, { id: 'beto', name: 'Beto', hp: 14 },
  { id: 'caro', name: 'Caro', hp: 8 }, { id: 'dani', name: 'Dani', hp: 18 },
];
const GRP = { ana: 1, beto: 1, caro: 2, dani: 2 };
function montar(cfg, scores, units, extra) {
  app.montar({ players: PLAYERS, scores, units: units || {}, cfg, extra: Object.assign({ grpMap: GRP }, extra || {}) });
}

test('holeOrder: salir del 1 y del 10 queda igual que antes; del 5 da la vuelta 18 → 1', () => {
  assert.deepEqual(app.json('holeOrder(1)'), [...Array(18).keys()]);
  assert.deepEqual(app.json('holeOrder(10)'), [9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 1, 2, 3, 4, 5, 6, 7, 8]);
  assert.deepEqual(app.json('holeOrder(5)'), [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 1, 2, 3]);
});

test('sgStarts: respeta lo elegido y a los foursomes sin hoyo les da uno libre, nunca repetido', () => {
  montar({ start: 1, shotgun: { 2: 1 } }, {});
  const m = app.json('sgStarts()');
  assert.equal(m[2], 1);
  assert.equal(m[1], 10, 'el siguiente libre de la lista (1, 10, 5, 14…)');
  assert.equal(app.ev('isShotgun()'), true);
  assert.equal(app.ev("startOfPid('caro')"), 1);
  assert.equal(app.ev("startOfPid('ana')"), 10);
  // Sin shotgun manda cfg.start, como siempre.
  montar({ start: 10 }, {});
  assert.equal(app.ev('isShotgun()'), false);
  assert.equal(app.ev("startOfPid('caro')"), 10);
  // En 9 hoyos no hay shotgun aunque el dato venga.
  montar({ start: 1, holes: 9, shotgun: { 1: 1, 2: 5 } }, {});
  assert.equal(app.ev('isShotgun()'), false);
});

test('racha de birdies en el orden del foursome: el 18 y el 1 son seguidos si sales del 5', () => {
  const sc = aPar({ 17: BOSQUE_PAR[17] - 1, 0: BOSQUE_PAR[0] - 1 });
  montar({ start: 1, shotgun: { 1: 1, 2: 5 } }, { caro: sc, ana: sc });
  // Caro (foursome 2, sale del 5): hoyo 18 y luego hoyo 1 → x2 en el 1.
  assert.equal(app.ev("autoBonusAt('caro',0)"), 2);
  assert.equal(app.ev("autoBonusTag('caro',0)"), 'birdies seguidos x2');
  assert.equal(app.json("recalcUnits('caro')")[0], 2);
  // Ana (foursome 1, sale del 1): el 1 es su primer hoyo → birdie suelto.
  assert.equal(app.ev("autoBonusAt('ana',0)"), 1);
  assert.equal(app.json("recalcUnits('ana')")[0], 1);
});

const duelos = () => app.json('(()=>{const P=PL(),o={};for(let i=0;i<P.length;i++)for(let j=i+1;j<P.length;j++){const r=duelCalc(P[i],P[j]);o[P[i].id+"-"+P[j].id]={m:r.m,fF:r.fF,fB:r.fB}}return o})()');

test('sin unidades ni salidas, el dinero en shotgun es el mismo que saliendo del 1', () => {
  const scores = {
    ana: [4, 4, 3, 5, 4, 4, 3, 6, 5, 5, 4, 3, 5, 5, 4, 4, 4, 5],
    beto: [5, 5, 4, 4, 4, 4, 3, 6, 7, 5, 4, 3, 5, 5, 3, 6, 4, 5],
    caro: aPar({ 2: 2, 9: 6 }),
    dani: aPar({ 0: 7, 5: 6, 11: 4, 16: 3 }),
  };
  montar({ start: 1 }, scores);
  const base = duelos();
  montar({ start: 1, shotgun: { 1: 14, 2: 5 } }, scores);
  assert.deepEqual(duelos(), base);
  assert.ok(Object.values(base).some(x => x.m !== 0), 'la prueba mueve dinero');
});

test('Castigo en shotgun: pierde los hoyos que faltan en SU orden (sale del 5, se va tras el 8)', () => {
  const caro = aPar().map((v, h) => (h >= 4 && h <= 7 ? v : null)); // jugó 5, 6, 7 y 8
  const scores = { ana: aPar(), beto: aPar(), caro, dani: aPar() };
  montar({ start: 1, shotgun: { 1: 1, 2: 5 }, exit: { caro: 'castigo|8' } }, scores);
  const r = duelos()['caro-dani'];
  assert.equal(r.fF, true, 'los hoyos 1–4 y 9 no jugados cuentan como perdidos');
  assert.equal(r.fB, true);
  assert.ok(r.m < 0, 'Caro pierde');
  // Con la salida de siempre (del 1) los hoyos 1–4 estarían "jugados": quedan vacíos.
  montar({ start: 1, exit: { caro: 'castigo|8' } }, scores);
  assert.equal(duelos()['caro-dani'].fF, false);
});

test('doble o nada no aplica en shotgun (sin NaN aunque esté marcado)', () => {
  const scores = { ana: aPar({ 3: 3 }), beto: aPar({ 17: 6 }), caro: aPar(), dani: aPar() };
  montar({ start: 1, shotgun: { 1: 1, 2: 10 } }, scores);
  const r = app.json("(()=>{const [a,b]=PL();const d0=duelCalc(a,b);curRound().dobles[d0.det.key]=true;const d=duelCalc(a,b);return{pre:d0.det.preAvail,dbl:!!d.det.dbl,m:d.m,m0:d0.m}})()");
  assert.equal(r.pre, false);
  assert.equal(r.dbl, false);
  assert.ok(Number.isFinite(r.m));
  assert.equal(r.m, r.m0);
});

test('partida rápida con shotgun: guarda el hoyo de cada foursome y sale "del 1"', () => {
  app.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'P-yo' }] });
  const gente = [{ profile_id: 'P-yo', username: 'yo' }, { profile_id: 'P-ana', username: 'ana' }, { profile_id: 'P-beto', username: 'beto' }];
  const base = { course: 'prueba', start: 10, people: gente, grp: { 'P-yo': 1, 'P-ana': 1, 'P-beto': 2 } };
  const gk = app.ev(`applyQuickMatch(${JSON.stringify(Object.assign({ shotgun: { 1: 1, 2: 10 }, newName: 'SG' }, base))})`);
  assert.deepEqual(app.json(`S.groups['${gk}'].current.cfg.shotgun`), { 1: 1, 2: 10 });
  assert.equal(app.ev(`S.groups['${gk}'].current.cfg.start`), 1);
  // Dos foursomes en el mismo hoyo: se rechaza.
  assert.throws(() => app.ev(`applyQuickMatch(${JSON.stringify(Object.assign({ shotgun: { 1: 5, 2: 5 }, newName: 'x' }, base))})`), /hoyo distinto/);
  // Con 9 hoyos o un solo foursome no queda shotgun.
  const g9 = app.ev(`applyQuickMatch(${JSON.stringify(Object.assign({}, base, { holes: 9, shotgun: { 1: 1, 2: 10 }, newName: 'n' }))})`);
  assert.equal(app.ev(`S.groups['${g9}'].current.cfg.shotgun===undefined`), true);
});

test('nube.js: cfg.shotgun viaja a los demás celulares y se borra si la nube no lo trae', () => {
  const flat = N.flatRound({ cfg: { start: 1, shotgun: { 1: 1, 2: 10 } } });
  assert.deepEqual(flat['cfg.shotgun'], { 1: 1, 2: 10 });
  const R = { cfg: { shotgun: { 1: 1 } } };
  N.applyRound(R, { 'cfg.start': 1 });
  assert.equal(R.cfg.shotgun, undefined);
  N.applyRound(R, { 'cfg.shotgun': { 1: 5, 2: 14 } });
  assert.deepEqual(R.cfg.shotgun, { 1: 5, 2: 14 });
});

test('Scores en shotgun: cada foursome arranca en su hoyo y ◀ ▶ dan la vuelta 18 ↔ 1', () => {
  montar({ start: 1, shotgun: { 1: 18, 2: 5 } }, {});
  app.ev("if(!document.getElementById('v')){const d=document.createElement('div');d.id='v';document.body.appendChild(d)}");
  app.ev("scoreGrp='1';scoreGrpSet=true;vS()");
  assert.equal(app.ev('scoreHole'), 17, 'foursome 1 sale del 18');
  assert.match(app.ev("document.getElementById('v').textContent"), /shotgun: foursome 1 sale del 18/);
  app.ev("document.getElementById('holeNext').click()");
  assert.equal(app.ev('scoreHole'), 0, 'del 18 pasa al 1');
  app.ev("document.getElementById('holePrev').click()");
  assert.equal(app.ev('scoreHole'), 17, 'y de regreso al 18');
  app.ev("scoreGrp='2';vS()");
  assert.equal(app.ev('scoreHole'), 4, 'foursome 2 sale del 5');
});

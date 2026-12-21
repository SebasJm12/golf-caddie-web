// Ronda de 9 hoyos (Golf Caddy): cfg.holes = 9 juega una sola vuelta; la
// salida dice cuál (1 → hoyos 1–9, 10 → hoyos 10–18). Las rondas de 18 no
// cambian: eso lo cuidan las demás pruebas (Fase 0).
const test = require('node:test');
const assert = require('node:assert/strict');
const N = require('../nube.js');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const app = nuevaApp();
const N9 = a => a.map((v, i) => (i < 9 ? v : null));
const B9 = a => a.map((v, i) => (i >= 9 ? v : null));

// Mismo duelo del ejemplo 4.4 (Juan HP 10 vs Pedro HP 14, montos 20/20/20).
const JUAN = [4, 4, 3, 5, 4, 4, 3, 6, 5, 5, 4, 3, 5, 5, 4, 4, 4, 5];
const PEDRO = [5, 5, 4, 4, 4, 4, 3, 6, 7, 5, 4, 3, 5, 5, 3, 6, 4, 5];
const UJ = Array(18).fill(0); UJ[0] = 1;

function duelo(cfg, juan, pedro) {
  app.montar({
    players: [{ id: 'juan', name: 'Juan', hp: 10 }, { id: 'pedro', name: 'Pedro', hp: 14 }],
    scores: { juan, pedro },
    units: { juan: UJ, pedro: Array(18).fill(0) },
    cfg,
  });
  return app.json('(()=>{const [a,b]=PL();const r=duelCalc(a,b);return{m:r.m,fF:r.fF,fB:r.fB,frontSum:r.det.frontSum,backSum:r.det.backSum,medal:r.det.medal}})()');
}

test('individuales en 9 hoyos (1 al 9): se paga solo la vuelta jugada, a u1', () => {
  const r = duelo({ holes: 9, start: 1 }, N9(JUAN), N9(PEDRO));
  // Igual que la 1a vuelta del ejemplo 4.4: frontSum +4 → $80 a favor de Juan.
  assert.equal(r.frontSum, 4);
  assert.equal(r.backSum, null);
  assert.equal(r.medal, null);
  assert.equal(r.m, 80);
});

test('individuales en 9 hoyos (10 al 18): esa vuelta cuenta como la jugada, a u1', () => {
  const r = duelo({ holes: 9, start: 10 }, B9(JUAN), B9(PEDRO));
  // Es la 2a vuelta del ejemplo 4.4 (−3), ahora como la única vuelta.
  assert.equal(r.frontSum, -3);
  assert.equal(r.fB, false);
  assert.equal(r.m, -60);
});

test('Castigo en 9 hoyos: pierde lo que falta de SU vuelta, no la vuelta que no se juega', () => {
  const pedro = N9(PEDRO).map((v, i) => (i > 4 ? null : v)); // se fue después del hoyo 5
  const r = duelo({ holes: 9, start: 1, exit: { pedro: 'castigo|5' } }, N9(JUAN), pedro);
  assert.equal(r.fF, true);
  assert.equal(r.fB, false, 'los hoyos 10–18 no se dan por perdidos');
  assert.equal(r.medal, null);
  // Con 18 hoyos el mismo Castigo sí pierde la 2a vuelta (sin cambios).
  const r18 = duelo({ start: 1, exit: { pedro: 'castigo|5' } }, JUAN, PEDRO.map((v, i) => (i > 4 ? null : v)));
  assert.equal(r18.fB, true);
});

// Poya: 10 miembros + 2 invitados, entrada $500, 20/20/20/10. El Bosque tiene
// 4 par 3: 3 y 7 en la 1a vuelta, 12 y 15 en la 2a.
const birdies = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] - 1])));
function poya9(start, hoyeses) {
  const ids = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10'];
  const players = ids.map(id => ({ id, name: id, hp: 0 }))
    .concat([{ id: 'g1', name: 'g1', hp: 0, guest: true }, { id: 'g2', name: 'g2', hp: 0, guest: true }]);
  const cut = start === 10 ? B9 : N9;
  const scores = {};
  players.forEach(p => (scores[p.id] = cut(aPar())));
  scores.m3 = cut(birdies([0, 1, 9, 10])); // −2 en cualquiera de las dos vueltas
  scores.m4 = cut(birdies([3, 13])); // −1
  app.montar({
    players, scores,
    cfg: { holes: 9, start },
    poya: { enabled: true, entry: 500, frontPct: 20, backPct: 20, medalPct: 20, hoyPct: 10, mpOn: true },
    extra: { poyaHoyeses: hoyeses },
  });
  return app.json('(()=>{const r=calcPoya();return{pot:r.pot,pools:r.pools,guestCost:r.guestCost,par3:r.par3holes,front:r.frontW.winners.map(p=>p.id),back:r.backW.winners.length,medal:r.medalW.winners.length,money:r.moneyMap,distributed:r.distributed,mp:r.mpWorst.length}})()');
}

test('Poya en 9 hoyos: una sola bolsa con 1a + 2a + Medal y los oyeses que no se juegan; cuadra en 0', () => {
  const r = poya9(1, { 2: 'g1', 6: 'm5' });
  assert.deepEqual(r.par3, [2, 6], 'solo los par 3 de la vuelta jugada');
  assert.equal(r.guestCost, 100, 'el invitado pone los oyeses de 2 par 3');
  assert.equal(r.pot, 10 * 500 + 2 * 100);
  // 60 % + 2 par 3 sin jugar × 10 % = 80 % de 10 × $500
  assert.deepEqual(r.pools, { front: 4000, back: 0, medal: 0, hoy: 600 });
  assert.deepEqual(r.front, ['m3']);
  assert.equal(r.back, 0);
  assert.equal(r.medal, 0);
  assert.equal(r.distributed, r.pot);
  assert.equal(r.money.m3, 4000 - 500);
  assert.equal(Object.values(r.money).reduce((s, x) => s + x, 0), 0);
  assert.equal(r.mp, 8, 'MP con el neto de los 9 hoyos (empatan los 8 que van a par)');
});

test('Poya en 9 hoyos del 10 al 18: par 3 de esa vuelta y misma bolsa', () => {
  const r = poya9(10, { 11: 'm1', 14: 'g2' });
  assert.deepEqual(r.par3, [11, 14]);
  assert.equal(r.pools.front, 4000);
  assert.deepEqual(r.front, ['m3']);
  assert.equal(Object.values(r.money).reduce((s, x) => s + x, 0), 0);
});

test('juegos en 9 hoyos: Stableford y Best Ball se pagan al terminar los 9', () => {
  const IDS = ['juan', 'pedro', 'luis', 'beto'];
  const sc = { juan: N9(birdies([4])), pedro: N9(aPar()), luis: N9(aPar()), beto: N9(aPar()) };
  app.montar({
    players: IDS.map(id => ({ id, name: id, hp: 0 })), scores: sc, cfg: { holes: 9, start: 1 },
    games: { stable: { on: true }, bb: { on: true, teams: [{ id: 'A', players: ['juan', 'beto'] }, { id: 'B', players: ['pedro', 'luis'] }] } },
  });
  const s = app.json('stableCalc()');
  assert.equal(s.complete, true);
  assert.equal(s.money.juan, 300);
  const b = app.json('bbCalc()');
  assert.equal(b.matches[0].complete, true);
  assert.equal(b.money.juan, 100);
  // En 18 hoyos esas mismas tarjetas de 9 siguen "en juego" (sin cambios).
  app.ev('curRound().cfg.holes=18');
  assert.equal(app.json('stableCalc()').complete, false);
});

test('Terminar, Scores y Tarjeta usan solo los 9 hoyos', () => {
  app.montar({ players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }], scores: { juan: B9(aPar()), pedro: B9(aPar()).map((v, i) => (i === 17 ? null : v)) }, cfg: { holes: 9, start: 10 } });
  assert.equal(app.ev("holesDone('juan')"), true);
  assert.equal(app.ev("holesDone('pedro')"), false);
  assert.deepEqual(app.json('playHoles()'), [9, 10, 11, 12, 13, 14, 15, 16, 17]);
  const head = app.ev('headerRow([...Array(18)].map((_,i)=>i+1))');
  assert.match(head, /<th>10<\/th>/);
  assert.doesNotMatch(head, /<th>9<\/th>|OUT|TOT/);
  assert.match(head, /<th>IN<\/th>/);
  app.ev('curRound().cfg.holes=18');
  assert.equal(app.ev("holesDone('juan')"), false, 'en 18 hoyos faltan los del 1 al 9');
});

test('partida rápida de 9 hoyos y el dato viaja a los demás celulares', () => {
  app.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'P-yo' }] });
  const gente = [{ profile_id: 'P-yo', username: 'yo' }, { profile_id: 'P-ana', username: 'ana' }];
  const gk = app.ev(`applyQuickMatch(${JSON.stringify({ course: 'prueba', start: 10, holes: 9, people: gente, newName: 'Nueve' })})`);
  assert.deepEqual(app.json(`(()=>{const c=S.groups['${gk}'].current.cfg;return{h:c.holes,s:c.start}})()`), { h: 9, s: 10 });
  // nube.js: cfg.holes viaja; si la nube no lo trae, es de 18.
  const flat = N.flatRound({ cfg: { start: 10, holes: 9 } });
  assert.equal(flat['cfg.holes'], 9);
  const R = { cfg: { holes: 9 } };
  N.applyRound(R, { 'cfg.start': 1 });
  assert.equal(R.cfg.holes, undefined);
  N.applyRound(R, { 'cfg.holes': 9 });
  assert.equal(R.cfg.holes, 9);
});

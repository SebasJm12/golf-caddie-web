// Parte 5 de 18EDGE-calculos.md: parejas y fivesomes.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp, aPar } = require('./escenario');

const app = nuevaApp();
const T1 = { id: 't1', players: ['p1', 'p2'] }, T2 = { id: 't2', players: ['p3', 'p4'] };

function parejas({ hp = [0, 0, 0, 0], scores, cfg = {}, extra = {} }) {
  app.montar({
    players: ['p1', 'p2', 'p3', 'p4'].map((id, i) => ({ id, name: id, hp: hp[i] })),
    scores,
    units: {},
    cfg,
    extra: Object.assign({ teams: [T1, T2], teamBets: {}, teamHoyeses: {} }, extra),
  });
}
const duelo = () => app.json("(()=>{const R=curRound();const r=teamDuelCalc(R.teams[0],R.teams[1],R.teamBets,R.teamHoyeses);return{m:r.m,diff:r.diff,altas:r.altas,bajas:r.bajas,pu:r.pu,frontSum:r.frontSum,backSum:r.backSum,medal:r.medal}})()");

// Ejemplo 5.2 en el hoyo 2 (par 4): netos pareja 1 = 4 y 5; pareja 2 = 4 y 6.
const EJEMPLO = { p1: aPar({ 1: 4 }), p2: aPar({ 1: 5 }), p3: aPar({ 1: 4 }), p4: aPar({ 1: 6 }) };

test('5.2 altas = 0, bajas = +1 → la pareja 1 gana 1 raya', () => {
  parejas({ scores: EJEMPLO });
  const r = duelo();
  assert.equal(r.altas[1], 0);
  assert.equal(r.bajas[1], 1);
  assert.equal(r.pu[1], 1);
});

test('5.3 vueltas, Medal y dinero: frontSum 2, backSum 0, medal +1 → m = $60', () => {
  parejas({ scores: EJEMPLO });
  const r = duelo();
  assert.equal(r.frontSum, 2);
  assert.equal(r.backSum, 0);
  assert.equal(r.medal, 1);
  assert.equal(r.m, 60);
});

test('5.3 calcTeams: cada integrante de la pareja 1 cobra m y cada uno de la 2 paga m', () => {
  parejas({ scores: EJEMPLO, cfg: { playPar: true } });
  assert.deepEqual(app.json('calcTeams().playerTeamTotal'), { p1: 60, p2: 60, p3: -60, p4: -60 });
});

test('5.1 ventaja: recibe la pareja de suma mayor, solo su jugador de mayor HJ', () => {
  // suma 1 = 10 + 20 = 30; suma 2 = 12 + 8 = 20 → diff 10, recibe p2 (20)
  parejas({ hp: [10, 20, 12, 8], scores: { p1: aPar(), p2: aPar(), p3: aPar(), p4: aPar() } });
  const r = app.json("(()=>{const R=curRound();const r=teamDuelCalc(R.teams[0],R.teams[1],R.teamBets,R.teamHoyeses);return{diff:r.diff,p2v1:r.netOf('p2',5),p2v18:r.netOf('p2',11),p1v1:r.netOf('p1',5),p3v1:r.netOf('p3',5)}})()");
  assert.equal(r.diff, 10);
  assert.equal(r.p2v1, 3); // hoyo 6 (ventaja 1), par 4 − 1
  assert.equal(r.p2v18, 3); // hoyo 12 (ventaja 18), par 3 sin golpe
  assert.equal(r.p1v1, 4);
  assert.equal(r.p3v1, 4);
});

test('5.2 oyes de parejas en par 3: el más cerca de la pareja 2 → −1', () => {
  parejas({ scores: { p1: aPar(), p2: aPar(), p3: aPar(), p4: aPar() }, extra: { teamHoyeses: { 't1|t2': { 2: 'p3' } } } });
  const r = duelo();
  assert.equal(r.pu[2], -1);
  assert.equal(r.m, -20); // solo la 1a vuelta: −1 × 20
});

test('5.3 fivesomes: mismas fórmulas, solo entre sus parejas, y entran a archiveTotals', () => {
  const scores = Object.assign({}, EJEMPLO, { p5: aPar(), p6: aPar() });
  app.montar({
    players: ['p1', 'p2', 'p3', 'p4', 'p5', 'p6'].map(id => ({ id, name: id, hp: 0 })),
    scores,
    units: {},
    extra: { teams: [], fivesomes: { f1: { teams: [T1, T2], teamBets: {}, teamHoyeses: {} } } },
  });
  const t = app.json('archiveTotals()');
  assert.equal(t.p1.amount, 60);
  assert.equal(t.p2.amount, 60);
  assert.equal(t.p3.amount, -60);
  assert.equal(t.p4.amount, -60);
  assert.equal(t.p5.amount, 0);
});

test('5.3 parejas que comparten jugador no se enfrentan', () => {
  parejas({ scores: EJEMPLO, cfg: { playPar: true }, extra: { teams: [T1, { id: 't3', players: ['p1', 'p3'] }] } });
  assert.equal(app.json('calcTeams().matches.length'), 0);
});

test('Presiones de parejas usan T=3 y máximo 8 apuestas', () => {
  // la pareja 1 gana las altas y las bajas de los 9 hoyos de la 1a vuelta (base +2 por hoyo)
  const gana = aPar(); const pierde = aPar(Object.fromEntries([...Array(9).keys()].map(h => [h, aPar()[h] + 1])));
  parejas({ scores: { p1: gana, p2: gana, p3: pierde, p4: pierde }, cfg: { mode: 'presiones' } });
  const fin = app.json("(()=>{const R=curRound();return teamDuelCalc(R.teams[0],R.teams[1],R.teamBets,R.teamHoyeses).pr[0].finals})()");
  // +2 por hoyo: abre una nueva cada 2 hoyos (al llegar a ≥3)
  assert.deepEqual(fin, [18, 14, 10, 6, 2]);
});

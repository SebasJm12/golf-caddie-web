// Fase 3: totales completos al archivar y errores conocidos corregidos.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const app = nuevaApp();
const birdies = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] - 1])));
const suma = o => Object.values(o).reduce((s, x) => s + x, 0);

function rondaCompleta() {
  app.montar({
    players: ['juan', 'pedro', 'luis', 'beto'].map((id, i) => ({ id, name: id, hp: [10, 14, 8, 12][i] })),
    scores: { juan: birdies([0, 1, 9]), pedro: aPar({ 3: 6, 12: 6 }), luis: birdies([5, 14]), beto: aPar({ 7: 7 }) },
    cfg: { playInd: true, playPar: true },
    poya: { enabled: true },
    games: { skins: { on: true }, stable: { on: true }, bb: { on: true, teams: [{ id: 'A', players: ['juan', 'beto'] }, { id: 'B', players: ['pedro', 'luis'] }] } },
    extra: { teams: [{ id: 't1', players: ['juan', 'pedro'] }, { id: 't2', players: ['luis', 'beto'] }], teamBets: {}, teamHoyeses: {}, poyaHoyeses: { 2: 'luis' } },
  });
}

test('archiveTotals incluye Skins, Stableford y Best Ball (riesgo A) y el cuadre da cero', () => {
  rondaCompleta();
  const t = app.json('archiveTotals()');
  const juegos = app.json('gamesMoney()');
  assert.ok(Object.values(juegos).some(x => x !== 0), 'la ronda de prueba sí mueve dinero en juegos');
  for (const id of ['juan', 'pedro', 'luis', 'beto']) {
    const d = t[id].detail;
    assert.equal(d.games, juegos[id]);
    assert.ok(Math.abs(t[id].amount - (d.indiv + d.teams + d.five + d.poya + d.games)) < 1e-9);
  }
  const poyaRepartida = app.json('calcPoya().distributed') - app.json('calcPoya().pot');
  assert.ok(Math.abs(suma(Object.fromEntries(Object.entries(t).map(([k, v]) => [k, v.amount]))) - poyaRepartida) < 1e-9);
});

test('archiveTotals: el detalle trae ganancias, pérdidas, premio y entrada de Poya y fondo', () => {
  rondaCompleta();
  const t = app.json('archiveTotals()');
  const rec = app.json('roundRecord()');
  for (const id of ['juan', 'pedro']) {
    assert.equal(t[id].detail.gains, rec.gains[id]);
    assert.equal(t[id].detail.losses, rec.losses[id]);
    assert.equal(t[id].detail.poyaPrize, rec.pG[id]);
    assert.equal(t[id].detail.poyaEntry, rec.pL[id]);
    assert.equal(t[id].detail.fund, rec.fund[id]);
  }
});

test('Poya saliendo por el 10: la 1a vuelta son los primeros 9 jugados (10–18)', () => {
  const players = ['m1', 'm2', 'm3'].map(id => ({ id, name: id, hp: 0 }));
  const montar = start => app.montar({
    players,
    scores: { m1: birdies([0]), m2: birdies([9, 10]), m3: aPar() },
    cfg: { start },
    poya: { enabled: true },
  });
  montar(10);
  let r = app.json('(()=>{const r=calcPoya();return{front:r.frontW.winners.map(p=>p.id),back:r.backW.winners.map(p=>p.id)}})()');
  assert.deepEqual(r.front, ['m2']); // hoyos 10–18 se juegan primero
  assert.deepEqual(r.back, ['m1']);
  montar(1); // saliendo por el 1 no cambia nada
  r = app.json('(()=>{const r=calcPoya();return{front:r.frontW.winners.map(p=>p.id),back:r.backW.winners.map(p=>p.id)}})()');
  assert.deepEqual(r.front, ['m1']);
  assert.deepEqual(r.back, ['m2']);
});

test('Texto de Presiones: individuales hasta 5 apuestas por vuelta', () => {
  const html = require('node:fs').readFileSync(require('node:path').join(__dirname, '..', 'index.html'), 'utf8');
  assert.ok(!html.includes('hasta 7 por vuelta (A–G).'));
  assert.ok(html.includes('hasta 5 por vuelta en individuales (A–D) y 8 en parejas (A–G)'));
});

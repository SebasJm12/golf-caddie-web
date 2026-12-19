// Parte 6 de 18EDGE-calculos.md: Poya.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const app = nuevaApp();
const birdies = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] - 1])));
const bogeys = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] + 1])));

// 10 miembros + 2 invitados, entrada $500, 20/20/20/10; El Bosque tiene 4 par 3.
function poya(poyaCfg = {}, extraPlayers = []) {
  const ids = ['m1', 'm2', 'm3', 'm4', 'm5', 'm6', 'm7', 'm8', 'm9', 'm10'];
  const players = ids.map(id => ({ id, name: id, hp: 0 }))
    .concat([{ id: 'g1', name: 'g1', hp: 0, guest: true }, { id: 'g2', name: 'g2', hp: 0, guest: true }])
    .concat(extraPlayers.map(p => p.player));
  const scores = {};
  players.forEach(p => (scores[p.id] = aPar()));
  scores.m1 = birdies([0, 1, 3]); // 1a −3
  scores.m2 = birdies([0, 1, 3, 4]); // 1a −4
  scores.m3 = birdies([0, 1, 3, 4, 5]); // 1a −5 (Medal −5)
  scores.m4 = birdies([9]); // 2a −1, solo
  scores.m10 = bogeys([9, 10]); // peor neto +2
  scores.g1 = birdies([0, 1, 3, 4, 5, 7, 8, 9, 10]); // invitado: no gana vueltas ni Medal
  extraPlayers.forEach(p => (scores[p.player.id] = p.scores));
  app.montar({
    players,
    scores,
    poya: Object.assign({ enabled: true, entry: 500, frontPct: 20, backPct: 20, medalPct: 20, hoyPct: 10 }, poyaCfg),
    extra: { poyaHoyeses: { 2: 'g1', 6: 'm5' } },
  });
  return app.json('(()=>{const r=calcPoya();return{pot:r.pot,pools:r.pools,guestCost:r.guestCost,moneyMap:r.moneyMap,front:r.frontW.winners.map(p=>p.id),frontV:r.frontW.value,back:r.backW.winners.map(p=>p.id),medal:r.medalW.winners.map(p=>p.id),mp:r.mpWorst.map(p=>p.id),distributed:r.distributed,res:r.results.map(x=>({id:x.p.id,hp:x.hp}))}})()');
}

test('6.2 bolsas: entra $5,400; 1a/2a/Medal $1,000; oyes $600 por par 3; invitado $200', () => {
  const r = poya();
  assert.equal(r.pot, 5400);
  assert.deepEqual(r.pools, { front: 1000, back: 1000, medal: 1000, hoy: 600 });
  assert.equal(r.guestCost, 200);
  assert.equal(r.pools.front + r.pools.back + r.pools.medal + 4 * r.pools.hoy, 5400);
});

test('6.3 tope de la 1a vuelta (−3): 3 empatados en −3 → $333.33 cada uno', () => {
  const r = poya();
  assert.deepEqual(r.front, ['m1', 'm2', 'm3']);
  assert.equal(r.frontV, -3);
  assert.ok(Math.abs(r.moneyMap.m1 - (1000 / 3 - 500)) < 1e-9);
  assert.ok(Math.abs(r.moneyMap.m2 - (1000 / 3 - 500)) < 1e-9);
});

test('6.3 2a vuelta y Medal: un solo ganador se lleva la bolsa; neto = premios − entrada', () => {
  const r = poya();
  assert.deepEqual(r.back, ['m4']);
  assert.deepEqual(r.medal, ['m3']); // Medal sin tope: −5
  assert.equal(r.moneyMap.m4, 1000 - 500);
  assert.ok(Math.abs(r.moneyMap.m3 - (1000 / 3 + 1000 - 500)) < 1e-9);
});

test('6.3 oyeses: el elegido en cada par 3 gana $600 (también el invitado)', () => {
  const r = poya();
  assert.equal(r.moneyMap.m5, 600 - 500);
  assert.equal(r.moneyMap.g1, 600 - 200);
  assert.equal(r.moneyMap.g2, -200);
  assert.equal(r.distributed, 1000 * 3 + 600 * 2); // 2 oyeses sin ganador no se reparten
});

test('6.3 sin tope en la 1a vuelta: gana solo el mejor (−5)', () => {
  const r = poya({ frontCap: null });
  assert.deepEqual(r.front, ['m3']);
});

test('6.4 MP: el miembro con el peor neto se identifica; no toca el neto entre jugadores', () => {
  const sinMp = poya();
  const r = poya({ mpOn: true, mpAmt: 100 });
  assert.deepEqual(r.mp, ['m10']);
  assert.deepEqual(r.moneyMap, sinMp.moneyMap);
});

test('6.1 tope de handicap de la Poya: HP_poya = min(HJ, tope); tope 0 = sin tope', () => {
  assert.equal(app.ev('poyaHp(28,23)'), 23);
  assert.equal(app.ev('poyaHp(14,23)'), 14);
  assert.equal(app.ev('poyaHp(28,0)'), 28);
  const r = poya({ cap: 23 }, [{ player: { id: 'x', name: 'x', hp: 28 }, scores: aPar() }]);
  assert.equal(r.res.find(x => x.id === 'x').hp, 23);
});

test('6.1 solo entran a la Poya los que tienen al menos un score', () => {
  const r = poya({}, [{ player: { id: 'y', name: 'y', hp: 0 }, scores: Array(18).fill(0) }]);
  assert.equal(r.pot, 5400);
  assert.equal(r.moneyMap.y, 0);
});

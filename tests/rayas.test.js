// Parte 3 de 18EDGE-calculos.md: rayas de premio (units).
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const app = nuevaApp();
const units = (scores, start = 1) => app.json(`autoBonusArray(${JSON.stringify(scores)},${JSON.stringify(BOSQUE_PAR)},${start})`);

test('birdies en el 3, 4 y 5 → 1 + 2 + 3 = 6 rayas; par en el 6 corta la racha', () => {
  const u = units(aPar({ 2: 2, 3: 3, 4: 3, 6: 2 }));
  assert.deepEqual(u.slice(2, 7), [1, 2, 3, 0, 1]);
  assert.equal(u[2] + u[3] + u[4], 6);
});

test('hoyo en uno 3, albatros 3, águila 2; el águila corta la racha', () => {
  // hoyo 3 (par 3) en 1; hoyo 1 (par 5) en 2 = albatros; hoyo 8 (par 5) en 3 = águila tras birdie en 7
  const u = units(aPar({ 2: 1, 0: 2, 6: 2, 7: 3, 8: 3 }));
  assert.equal(u[2], 3);
  assert.equal(u[0], 3);
  assert.equal(u[6], 1); // birdie
  assert.equal(u[7], 2); // águila: no extiende la racha
  assert.equal(u[8], 1); // birdie: racha empieza de nuevo
});

test('saliendo por el 10, la racha cruza del 18 al 1', () => {
  const u = units(aPar({ 17: 4, 0: 4 }), 10); // birdie en 18 (par 5) y en 1 (par 5)
  assert.equal(u[17], 1);
  assert.equal(u[0], 2);
  const u1 = units(aPar({ 17: 4, 0: 4 }), 1); // saliendo por el 1 no hay racha
  assert.equal(u1[0], 1);
  assert.equal(u1[17], 1);
});

test('manuales: Sandy + Hole out + Paraguas suman +1 cada uno sobre las automáticas', () => {
  app.montar({ players: [{ id: 'a', name: 'A', hp: 0 }], scores: { a: aPar({ 1: 3 }) } });
  app.ev("curRound().bonusFlags={a:Array(18).fill(null).map(()=>({}))};curRound().bonusFlags.a[1]={sandy:true,holeout:true};curRound().bonusFlags.a[5]={paraguas:true}");
  const u = app.json("recalcUnits('a')");
  assert.equal(u[1], 1 + 2); // birdie + sandy + hole out
  assert.equal(u[5], 1);
  assert.equal(u.reduce((s, x) => s + x, 0), 4);
});

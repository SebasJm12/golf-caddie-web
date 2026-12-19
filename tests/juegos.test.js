// Parte 8 de 18EDGE-calculos.md: Skins, Stableford y Best Ball.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const app = nuevaApp();
const IDS = ['juan', 'pedro', 'luis', 'beto'];
const birdies = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] - 1])));

function montar(scores, games, hp = [0, 0, 0, 0]) {
  app.montar({ players: IDS.map((id, i) => ({ id, name: id, hp: hp[i] })), scores, games });
}

test('8.1 Skins: 4 jugadores, $100, 8 skins; Juan ganó 3 → +$400; cuadre en 0', () => {
  // hoyos 1–8 con un solo ganador; del 9 al 18 empates (el acumulado no se cobra)
  montar(
    { juan: birdies([0, 1, 2]), pedro: birdies([3, 4]), luis: birdies([5, 6]), beto: birdies([7]) },
    { skins: { on: true } },
  );
  const r = app.json('skinsCalc()');
  assert.equal(r.total, 8);
  assert.equal(r.wins.juan, 3);
  assert.equal(r.money.juan, 400);
  assert.equal(Object.values(r.money).reduce((s, x) => s + x, 0), 0);
});

test('8.1 Skins con acumulado: empate en el 1 y ganador en el 2 → gana 2 skins', () => {
  montar({ juan: birdies([1]), pedro: aPar(), luis: aPar(), beto: aPar() }, { skins: { on: true } });
  const r = app.json('skinsCalc()');
  assert.equal(r.wins.juan, 2);
  montar({ juan: birdies([1]), pedro: aPar(), luis: aPar(), beto: aPar() }, { skins: { on: true, carry: false } });
  assert.equal(app.json('skinsCalc()').wins.juan, 1);
});

test('8.1 Skins ventaja respecto al mejor: HJ 10 vs mejor 4 → recibe 6', () => {
  montar({ juan: aPar(), pedro: aPar(), luis: aPar(), beto: aPar() }, { skins: { on: true } }, [4, 10, 4, 4]);
  assert.deepEqual(app.json("gStrokes(PL(),'low')"), { juan: 0, pedro: 6, luis: 0, beto: 0 });
  assert.deepEqual(app.json("gStrokes(PL(),'full')"), { juan: 4, pedro: 10, luis: 4, beto: 4 });
  assert.deepEqual(app.json("gStrokes(PL(),'none')"), { juan: 0, pedro: 0, luis: 0, beto: 0 });
});

test('8.2 Stableford: 4 a $100 con un solo ganador → +$300 y −$100', () => {
  montar({ juan: birdies([4]), pedro: aPar(), luis: aPar(), beto: aPar() }, { stable: { on: true } });
  const r = app.json('stableCalc()');
  assert.equal(r.tot.juan, 37);
  assert.equal(r.tot.pedro, 36);
  assert.deepEqual(r.money, { juan: 300, pedro: -100, luis: -100, beto: -100 });
});

test('8.2 Stableford: puntos par 2, birdie 3, águila 4, bogey 1, doble bogey 0', () => {
  montar({ juan: aPar({ 0: 4, 1: 2, 3: 5, 4: 6, 5: 9 }), pedro: aPar(), luis: aPar(), beto: aPar() }, { stable: { on: true } });
  assert.deepEqual(app.json('stableCalc().pts.juan.slice(0,6)'), [3, 4, 2, 1, 0, 0]);
});

test('8.2 Stableford solo paga con los 18 hoyos de todos', () => {
  const corto = aPar(); corto[17] = 0;
  montar({ juan: birdies([4]), pedro: aPar(), luis: aPar(), beto: corto }, { stable: { on: true } });
  assert.deepEqual(app.json('stableCalc().money'), { juan: 0, pedro: 0, luis: 0, beto: 0 });
});

const BB = { on: true, teams: [{ id: 'A', players: ['juan', 'pedro'] }, { id: 'B', players: ['luis', 'beto'] }] };

test('8.3 Best Ball Match: el equipo A gana 2 hoyos y pierde 1 → cada integrante ±$100', () => {
  montar({ juan: birdies([0]), pedro: birdies([1]), luis: birdies([2]), beto: aPar() }, { bb: BB });
  const r = app.json('bbCalc()');
  assert.equal(r.matches[0].up, 1);
  assert.deepEqual(r.money, { juan: 100, pedro: 100, luis: -100, beto: -100 });
});

test('8.3 Best Ball Medal: gana la menor suma de mejores bolas', () => {
  // Match: A gana 2 hoyos, B gana 1 (pero por 3 golpes) → en Medal gana B
  montar({ juan: birdies([0]), pedro: birdies([1]), luis: aPar({ 4: 1 }), beto: aPar() }, { bb: Object.assign({}, BB, { type: 'medal' }) });
  const r = app.json('bbCalc()');
  assert.deepEqual(r.money, { juan: -100, pedro: -100, luis: 100, beto: 100 });
});

test('Juegos apagados no suman dinero (gamesMoney)', () => {
  montar({ juan: birdies([0, 1, 2]), pedro: aPar(), luis: aPar(), beto: aPar() }, {});
  assert.deepEqual(app.json('gamesMoney()'), { juan: 0, pedro: 0, luis: 0, beto: 0 });
});

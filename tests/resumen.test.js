// Resumen al terminar + Reabrir (Golf Caddy): posiciones, golpes por vuelta,
// neto, dinero del día (el mismo que se archiva) y premios de la Poya.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const app = nuevaApp();
// caddie.js va en su propio <script src>, que jsdom no carga.
app.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
const birdies = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] - 1])));
const bogeys = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] + 1])));

function jugada(cfg = {}, scores) {
  app.montar({
    players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }, { id: 'luis', name: 'Luis', hp: 0 }],
    scores: scores || { juan: birdies([0, 10]), pedro: aPar(), luis: bogeys([1, 2, 11]) },
    cfg: Object.assign({ playInd: true }, cfg),
    poya: { enabled: true, entry: 300 },
    // Oyeses asignados en los 4 par 3 (si no, esa parte de la bolsa no se reparte).
    extra: { poyaHoyeses: { 2: 'pedro', 6: 'pedro', 11: 'luis', 14: 'luis' } },
  });
}

test('resumen: posición por neto, golpes por vuelta y el mismo dinero que se archiva', () => {
  jugada();
  const r = app.json('roundSummary()');
  assert.deepEqual(r.rows.map(x => [x.name, x.pos]), [['Juan', '1'], ['Pedro', '2'], ['Luis', '3']]);
  const juan = r.rows[0];
  assert.equal(juan.front, 35);
  assert.equal(juan.back, 35);
  assert.equal(juan.gross, 70);
  assert.equal(juan.toParNet, -2);
  const arch = app.json('archiveTotals()');
  r.rows.forEach(x => assert.equal(x.amount, arch[x.id].amount, x.name));
  assert.equal(r.balance, 0, 'cuadre en 0');
  assert.equal(r.holes, 18);
  assert.equal(r.done, false, 'nadie ha terminado');
  // Premios de la Poya: Juan gana 1a, 2a y Medal ($300 × 3 × 20 %).
  const juanPrizes = r.prizes.filter(p => p.who === 'Juan').map(p => [p.what, p.amt]);
  assert.deepEqual(juanPrizes, [['Poya · 1a vuelta', 180], ['Poya · 2a vuelta', 180], ['Poya · Medal', 180]]);
});

test('resumen de 9 hoyos: una vuelta y la bolsa única', () => {
  const N9 = a => a.map((v, i) => (i < 9 ? v : null));
  jugada({ holes: 9, start: 1 }, { juan: N9(birdies([0])), pedro: N9(aPar()), luis: N9(bogeys([1])) });
  const r = app.json('roundSummary()');
  assert.equal(r.holes, 9);
  assert.equal(r.rows[0].back, null);
  assert.equal(r.rows[0].gross, 35);
  assert.deepEqual(r.prizes.map(p => p.what), ['Poya · 9 hoyos', 'Oyeses hoyo 3', 'Oyeses hoyo 7'], 'solo los par 3 de la vuelta');
  assert.equal(r.balance, 0);
});

test('al terminar todos sale el resumen solo una vez; Reabrir quita "terminado" a todos', () => {
  jugada();
  app.ev("finishPlayers(['juan','pedro'])");
  app.ev('maybeAutoSummary()');
  assert.equal(app.ev("!!document.getElementById('sumOvl')"), false, 'falta Luis');
  app.ev("finishPlayers(['luis'])");
  app.ev('maybeAutoSummary()');
  assert.equal(app.ev("!!document.getElementById('sumOvl')"), true);
  const txt = app.ev("document.getElementById('sumOvl').textContent");
  assert.match(txt, /Resumen de la jugada/);
  assert.match(txt, /Reabrir jugada/);
  app.ev("document.getElementById('sumClose').click()");
  app.ev('maybeAutoSummary()');
  assert.equal(app.ev("!!document.getElementById('sumOvl')"), false, 'no vuelve a salir solo');
  assert.equal(app.ev('canReopenRound()'), true);
  app.ev('reopenRound()');
  assert.deepEqual(app.json('curRound().cfg.finished'), {});
  assert.equal(app.ev('allFinished()'), false);
  assert.equal(app.ev('canReopenRound()'), false, 'ya no hay nada que reabrir');
  // Al terminar otra vez, el resumen vuelve a salir solo.
  app.ev('maybeAutoSummary()');
  app.ev("finishPlayers(['juan','pedro','luis'])");
  app.ev('maybeAutoSummary()');
  assert.equal(app.ev("!!document.getElementById('sumOvl')"), true, 'sale otra vez tras reabrir y terminar');
  // Si otro celular reabre mientras está abierto, se cierra solo.
  app.ev('curRound().cfg.finished={}');
  app.ev('maybeAutoSummary()');
  assert.equal(app.ev("!!document.getElementById('sumOvl')"), false);
  // El resumen no pausa el refresco de la nube (es de solo lectura).
  app.ev("finishPlayers(['juan','pedro','luis'])");
  app.ev('maybeAutoSummary()');
  assert.equal(app.ev("document.getElementById('sumOvl').dataset.live"), '1');
  app.ev("document.getElementById('sumOvl').remove()");
});

test('resumen avisa lo que falta repartir de la Poya (oyeses sin ganador)', () => {
  jugada();
  app.ev('curRound().poyaHoyeses={}');
  const r = app.json('roundSummary()');
  assert.equal(r.unpaid, 360, '4 oyeses × 3 jugadores × $300 × 10 %');
  assert.equal(r.balance, -360);
  app.ev('showRoundSummary()');
  assert.match(app.ev("document.getElementById('sumOvl').textContent"), /Falta repartir \$360/);
  app.ev("document.getElementById('sumOvl').remove()");
});

test('observador: resumen sin dinero y sin Reabrir', () => {
  jugada();
  app.ev("finishPlayers(['juan','pedro','luis'])");
  app.ev('window.EDGE18={isObserver:true}');
  try {
    const r = app.json('roundSummary()');
    assert.equal(r.rows[0].amount, null);
    assert.ok(r.prizes.every(p => p.amt == null));
    assert.equal(app.ev('canReopenRound()'), false);
    app.ev('showRoundSummary()');
    const txt = app.ev("document.getElementById('sumOvl').textContent");
    assert.doesNotMatch(txt, /Reabrir|\$/);
  } finally {
    app.ev("delete window.EDGE18;const o=document.getElementById('sumOvl');if(o)o.remove()");
  }
});

// Fase 4: funciones de Golf Caddy (27 hoyos, simbología, OUT/IN/TOT,
// leaderboard con empates, putts, registro) sin tocar el dinero.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../caddie.js');
const N = require('../nube.js');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const CADDIE_SRC = fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8');
const app = nuevaApp();
app.ev(CADDIE_SRC); // jsdom no carga scripts externos: se inyecta como lo haría el navegador

// Mismo ejemplo con el que se probó course_combo en la base (SQL).
const NINES = [
  { name: 'Norte', par: [4, 4, 3, 5, 4, 4, 3, 5, 4], vent: [1, 4, 7, 10, 13, 16, 19, 22, 25] },
  { name: 'Sur', par: [4, 3, 5, 4, 4, 4, 3, 5, 4], vent: [2, 5, 8, 11, 14, 17, 20, 23, 26] },
  { name: 'Este', par: [5, 4, 4, 3, 4, 4, 5, 3, 4], vent: [3, 6, 9, 12, 15, 18, 21, 24, 27] },
];
const esPermutacion = v => [...v].sort((a, b) => a - b).join() === Array.from({ length: 18 }, (_, i) => i + 1).join();

test('27 hoyos: combinación 3-1 igual que course_combo de la base', () => {
  const r = C.combo27(NINES, 3, 1);
  assert.deepEqual(r.par, [5, 4, 4, 3, 4, 4, 5, 3, 4, 4, 4, 3, 5, 4, 4, 3, 5, 4]);
  assert.deepEqual(r.vent, [2, 4, 6, 8, 10, 12, 14, 16, 18, 1, 3, 5, 7, 9, 11, 13, 15, 17]);
});

test('27 hoyos: las tres combinaciones quedan con ventaja 1-18 (riesgo 13)', () => {
  for (const [a, b] of C.COMBOS) {
    const r = C.combo27(NINES, a, b);
    assert.equal(r.par.length, 18);
    assert.ok(esPermutacion(r.vent), `combinación ${a}-${b}: ${r.vent}`);
  }
  // Con la ventaja por vuelta (1-9), el empate lo gana el hoyo que se juega antes.
  const porVuelta = NINES.map(n => ({ ...n, vent: [1, 2, 3, 4, 5, 6, 7, 8, 9] }));
  const r = C.combo27(porVuelta, 2, 3);
  assert.deepEqual(r.vent, [1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18]);
});

test('simbología contra el par', () => {
  assert.equal(C.symbol(1, 3), 'ace');
  assert.equal(C.symbol(2, 5), 'albatross');
  assert.equal(C.symbol(3, 5), 'eagle');
  assert.equal(C.symbol(3, 4), 'birdie');
  assert.equal(C.symbol(4, 4), 'par');
  assert.equal(C.symbol(5, 4), 'bogey');
  assert.equal(C.symbol(6, 4), 'double');
  assert.equal(C.symbol(9, 4), 'triple');
  assert.equal(C.symbol(0, 4), null);
  assert.equal(C.symbol(null, 4), null);
});

test('OUT / IN / TOT suman lo que va; en putts el 0 cuenta', () => {
  const g = [4, 5, 3, null, 4, 4, 3, 5, 4, 0, 4, 4, null, null, null, null, null, null];
  assert.deepEqual(C.cardTotals(g), { out: 32, in: 8, tot: 40 });
  assert.deepEqual(C.cardTotals(Array(18).fill(null)), { out: null, in: null, tot: null });
  const p = [2, 1, 0, null, 2, 2, 1, 2, 2, 2, 0, null, null, null, null, null, null, null];
  assert.deepEqual(C.cardTotals(p, true), { out: 12, in: 2, tot: 14 });
});

test('leaderboard bruto: contra par de lo jugado, con empates y sin hoyos al final', () => {
  const par = BOSQUE_PAR, vent = Array.from({ length: 18 }, (_, i) => i + 1);
  const rows = C.leaderboard([
    { id: 'a', name: 'Ana', scores: aPar({ 0: par[0] - 1 }), hcp: 0 }, // -1
    { id: 'b', name: 'Beto', scores: aPar({ 3: par[3] - 1 }), hcp: 10 }, // -1
    { id: 'c', name: 'Caro', scores: aPar({}).map((v, h) => (h < 9 ? v : null)), hcp: 0 }, // E en 9
    { id: 'd', name: 'Dani', scores: [], hcp: 0 },
    { id: 'e', name: 'Eli', scores: aPar({ 5: par[5] + 2 }), hcp: 0 }, // +2
  ], par, vent, 'gross');
  assert.deepEqual(rows.map(r => [r.id, r.pos, r.toPar, r.thru]), [
    ['a', 'T1', -1, 18], ['b', 'T1', -1, 18], ['c', '3', 0, 9], ['e', '4', 2, 18], ['d', '—', null, 0],
  ]);
});

test('leaderboard neto: resta los golpes de ventaja por hoyo', () => {
  const par = BOSQUE_PAR, vent = Array.from({ length: 18 }, (_, i) => i + 1);
  const rows = C.leaderboard([
    { id: 'a', name: 'Ana', scores: aPar({}), hcp: 0 },
    { id: 'b', name: 'Beto', scores: aPar({ 0: par[0] + 1, 1: par[1] + 1 }), hcp: 20 },
  ], par, vent, 'net');
  // Beto: +2 bruto, 20 golpes de ventaja -> -18 neto.
  assert.deepEqual(rows.map(r => [r.id, r.pos, r.toPar]), [['b', '1', -18], ['a', '2', 0]]);
  assert.equal(rows[0].toParGross, 2);
  assert.equal(C.strokesOn(20, 1), 2);
  assert.equal(C.strokesOn(20, 3), 1);
  assert.equal(C.strokesOn(-2, 1), 0);
});

test('putts: nunca más que los golpes; sin score no hay putts', () => {
  assert.equal(C.clampPutts(3, 4), 3);
  assert.equal(C.clampPutts(7, 4), 4);
  assert.equal(C.clampPutts(-1, 4), 0);
  assert.equal(C.clampPutts('', 4), null);
  assert.equal(C.clampPutts(2, 0), null);
});

test('registro: teléfono de 10 dígitos y mayor de 18 (ambos opcionales)', () => {
  assert.ok(C.validPhone(''));
  assert.ok(C.validPhone('477 123 4567'));
  assert.ok(!C.validPhone('12345'));
  assert.ok(C.validBirthdate(''));
  assert.ok(C.validBirthdate('2000-05-01', '2026-12-19'));
  assert.ok(C.validBirthdate('2008-12-19', '2026-12-19'));
  assert.ok(!C.validBirthdate('2008-12-20', '2026-12-19'));
  assert.ok(!C.validBirthdate('1899-01-01', '2026-12-19'));
});

test('putts en la nube: gana el cambio local; si no, la nube', () => {
  // Cambio local sobre la base -> se sube.
  let r = N.puttsPlan({ 'u1|1': 2 }, { 'u1|1': null }, { 'u1|1': null });
  assert.deepEqual(r.up, { 'u1|1': 2 });
  // La nube cambió y aquí no -> se adopta.
  r = N.puttsPlan({ 'u1|1': 2 }, { 'u1|1': 3 }, { 'u1|1': 2 });
  assert.deepEqual(r.up, {});
  assert.equal(r.merged['u1|1'], 3);
  // Primer sync: local con valor, nube vacía -> se sube; nube con valor y local vacío -> se adopta.
  r = N.puttsPlan({ 'u1|1': 2 }, { 'u1|1': null, 'u2|1': 1 }, null);
  assert.deepEqual(r.up, { 'u1|1': 2 });
  assert.equal(r.merged['u2|1'], 1);
  // Borrado local (había base) -> se sube null.
  r = N.puttsPlan({}, { 'u1|1': 2 }, { 'u1|1': 2 });
  assert.deepEqual(r.up, { 'u1|1': null });
  // La fila aún no existe en la nube -> se queda local, sin subir.
  r = N.puttsPlan({ 'u1|5': 1 }, {}, {});
  assert.deepEqual(r.up, {});
  assert.equal(r.merged['u1|5'], 1);
});

function ronda() {
  app.montar({
    players: ['juan', 'pedro', 'luis'].map((id, i) => ({ id, name: id, hp: [10, 14, 8][i] })),
    scores: { juan: aPar({ 0: BOSQUE_PAR[0] - 1 }), pedro: aPar({ 3: BOSQUE_PAR[3] - 1 }), luis: aPar({ 7: BOSQUE_PAR[7] + 2 }) },
    cfg: { playInd: true },
  });
}

test('modal de score: guarda los putts y los recorta a los golpes', () => {
  ronda();
  app.ev(`modalPid='juan';scoreHole=4;vS()`);
  const ok = app.ev(`!!document.getElementById('ptVal')`);
  assert.ok(ok, 'el modal tiene la casilla de putts');
  app.ev(`document.getElementById('scVal').value='5';document.getElementById('ptVal').value='9';document.getElementById('modalSave').click()`);
  assert.equal(app.json(`curRound().scores.juan[4]`), 5);
  assert.equal(app.json(`curRound().putts.juan[4]`), 5);
  app.ev(`modalPid='juan';scoreHole=4;vS();document.getElementById('ptVal').value='2';document.getElementById('modalSave').click()`);
  assert.equal(app.json(`curRound().putts.juan[4]`), 2);
});

test('los putts no cambian el dinero', () => {
  ronda();
  const antes = app.json('archiveTotals()');
  app.ev(`curRound().putts={juan:Array(18).fill(2),pedro:Array(18).fill(1),luis:Array(18).fill(3)}`);
  assert.deepEqual(app.json('archiveTotals()'), antes);
});

test('Tarjetas: leaderboard con empate y tarjeta con simbología, OUT/IN/TOT y putts', () => {
  ronda();
  app.ev(`curRound().putts={juan:[2,2,2,2,2,2,2,2,2,1,1,1,1,1,1,1,1,1]}`);
  app.ev(`tab='t';tcMode='lb';lbMode='gross';vT()`);
  // Rediseño: cada renglón trae lugar, jugador y vs par.
  const lb = app.json(`[...document.querySelectorAll('.lb-r')].map(r=>r.querySelector('.lbpos').textContent+r.querySelector('.who b').textContent+r.querySelector('.lb-s b').textContent)`);
  assert.ok(lb.includes('T1juan-1'), lb.join(' | '));
  assert.ok(lb.includes('T1pedro-1'));
  assert.ok(lb.includes('3luis+2'));
  app.ev(`tcMode='gc';gcPid='juan';vT()`);
  const html = app.ev(`document.getElementById('v').innerHTML`);
  assert.match(html, /sy sy-birdie/);
  assert.match(html, /OUT<\/th>/);
  const fila = app.ev(`[...document.querySelectorAll('#v tr')].find(tr=>tr.firstChild.textContent==='Putts').textContent`);
  assert.match(fila, /^Putts2{9}181{9}927$/); // 9 hoyos, OUT 18, 9 hoyos, IN 9, TOT 27
});

test('27 hoyos en la app: jugar una combinación crea el campo de 18 con la ventaja renumerada', () => {
  ronda();
  app.ev(`S.courses27={c27:${JSON.stringify({ name: 'Club', nines: NINES })}};c27Sel='c27';tab='c';vC()`);
  app.ev(`document.querySelector('[data-c27play="31"]').click()`);
  const c = app.json(`S.courses['c27_31']`);
  assert.equal(c.name, 'Club (Este + Norte)');
  assert.deepEqual(c.vent, C.combo27(NINES, 3, 1).vent);
  assert.equal(app.ev(`curRound().activeCourse`), 'c27_31');
  // Cambiar el par de un hoyo de la vuelta actualiza la combinación ya creada.
  app.ev(`S.courses27.c27.nines[0].par[0]=5;c27Apply('c27')`);
  assert.equal(app.json(`S.courses['c27_31'].par[9]`), 5);
});

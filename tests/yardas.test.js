// Yardas por hoyo (Golf Caddy, función 8). Se capturan por mesa en Campo,
// viajan con la jugada y cada jugador ve las de su mesa. No tocan dinero.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../caddie.js');
const N = require('../nube.js');
const { nuevaApp, aPar, BOSQUE_PAR, BOSQUE_VENT } = require('./escenario');

const AZ = [520, 380, 175, 400, 410, 395, 160, 530, 420, 540, 390, 185, 430, 405, 170, 380, 415, 545];
const BL = AZ.map(y => y - 30);

test('yardas: se limpian (entero de 30 a 800) y siempre son 18', () => {
  assert.equal(C.cleanYard('385'), 385);
  assert.equal(C.cleanYard(' 412 '), 412);
  assert.equal(C.cleanYard(450), 450);
  for (const malo of ['', '  ', 'abc', '20', '801', '1,200', '38.5', '-100', null, undefined]) assert.equal(C.cleanYard(malo), null, String(malo));
  assert.deepEqual(C.yardsArr({ yds: [400, '', 'x', 175] }), [400, null, null, 175, ...Array(14).fill(null)]);
  assert.deepEqual(C.yardsArr(null), Array(18).fill(null));
  assert.equal(C.hasYards({ yds: [null, null] }), false);
  assert.equal(C.hasYards({ yds: [null, 300] }), true);
  assert.equal(C.hasYards({}), false);
});

test('nube: una mesa sin yardas viaja igual que antes; con yardas viajan y el otro celular las adopta', () => {
  const courses = { cx: { name: 'Campestre X', par: BOSQUE_PAR, vent: BOSQUE_VENT, tees: [
    { id: 't1', name: 'Azules', cr: 72.5, slope: 130, yds: AZ.slice(0, 9).concat(Array(9).fill(null)) },
    { id: 't2', name: 'Blancas', cr: 70.1, slope: 125 },
  ] } };
  const d = N.courseData(courses, 'cx', null);
  assert.deepEqual(d.tees[1], { name: 'Blancas', cr: 70.1, slope: 125 }); // sin llave yds: los campos de antes no cambian
  assert.deepEqual(d.tees[0].yds, AZ.slice(0, 9).concat(Array(9).fill(null)));
  // Otro celular sin el campo: lo crea con las yardas.
  const otro = {};
  const k = N.courseKeyFor(otro, JSON.parse(JSON.stringify(d)));
  assert.deepEqual(otro[k].tees[0].yds, d.tees[0].yds);
  assert.equal(otro[k].tees[1].yds, undefined);
  // Ida y vuelta estable (sin subir de nuevo lo mismo).
  assert.deepEqual(N.courseData(otro, k, null), d);
  // Un celular que ya tenía el campo sin yardas las recibe sin perder su id de mesa.
  const viejo = { cx: { name: 'Campestre X', par: BOSQUE_PAR, vent: BOSQUE_VENT, tees: [{ id: 'mio', name: 'Azules', cr: 72.5, slope: 130 }, { id: 'mio2', name: 'Blancas', cr: 70.1, slope: 125 }] } };
  N.courseKeyFor(viejo, JSON.parse(JSON.stringify(d)));
  assert.equal(viejo.cx.tees[0].id, 'mio');
  assert.deepEqual(viejo.cx.tees[0].yds, d.tees[0].yds);
});

// --- App cargada en jsdom ---------------------------------------------------
const CADDIE_SRC = fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8');
const TEES = [{ id: 'ta', name: 'Azules', cr: 72.5, slope: 130, yds: AZ }, { id: 'tb', name: 'Blancas', cr: 70.1, slope: 125, yds: BL }, { id: 'tr', name: 'Rojas', cr: 68, slope: 118 }];
function app(opts = {}) {
  const a = nuevaApp();
  a.ev(CADDIE_SRC);
  a.montar({
    players: [{ id: 'p1', name: 'Ana', hp: 10, profile_id: 'yo' }, { id: 'p2', name: 'Beto', hp: 14, profile_id: 'otro' }, { id: 'p3', name: 'Caro', hp: 20 }],
    scores: opts.scores || { p1: aPar({ 0: 6 }), p2: aPar({ 1: 5 }), p3: aPar() },
    tees: opts.tees || JSON.parse(JSON.stringify(TEES)),
    extra: { teeMap: { p1: 'Azules', p2: 'Blancas', p3: 'Rojas' }, grpMap: { p1: 1, p2: 1, p3: 1 } },
  });
  a.ev(`(function(){if(!document.getElementById('v')){const d=document.createElement('div');d.id='v';document.body.appendChild(d)}
    window.EDGE18=Object.assign(window.EDGE18||{},{profile:{id:'yo',role:'player'},isObserver:${!!opts.observer}});S.unlocked=true;
})()`);
  return a;
}

test('Scores: el encabezado del hoyo trae las yardas de MI mesa; la captura de otro, las de la suya', () => {
  const a = app({ scores: {} });
  a.ev("tab='s';scoreHole=0;vS()");
  assert.match(a.ev("document.querySelector('.hp').textContent"), /Par 5 · Ventaja 7 · 520 yd \(Azules\)/);
  a.ev("scoreHole=2;vS()");
  assert.match(a.ev("document.querySelector('.hp').textContent"), /175 yd \(Azules\)/);
  // Captura de Beto (Blancas) y de Caro (Rojas, sin yardas).
  a.ev("modalPid='p2';vS()");
  assert.match(a.ev("document.querySelector('[data-myds]').textContent"), /^145 yd \(Blancas\)$/);
  a.ev("modalPid='p3';vS()");
  assert.equal(a.ev("document.querySelector('[data-myds]')"), null);
});

test('Scores: sin yardas capturadas (o si no juego) no sale nada de yardas', () => {
  const a = app({ scores: {}, tees: TEES.map(t => Object.assign({}, t, { yds: undefined })) });
  a.ev("tab='s';scoreHole=0;vS()");
  assert.doesNotMatch(a.ev("document.querySelector('.hp').textContent"), /yd/);
  // Yo no juego: se usan las de la mesa de la ronda (por defecto Blancas).
  const b = app({ scores: {} });
  b.ev("EDGE18.profile.id='nadie';tab='s';scoreHole=0;vS()");
  assert.match(b.ev("document.querySelector('.hp').textContent"), /490 yd \(Blancas\)/);
});

test('Tarjeta: fila de Yardas de la mesa del jugador con OUT/IN/TOT', () => {
  const a = app();
  const tot = AZ.reduce((s, x) => s + x, 0), out = AZ.slice(0, 9).reduce((s, x) => s + x, 0);
  a.ev("gcPid='p1';document.getElementById('v').innerHTML=gcHtml(PL())");
  const fila = a.json("[...document.querySelectorAll('#v tr')].map(tr=>[...tr.children].map(td=>td.textContent.trim())).find(r=>/^Yardas/.test(r[0]))");
  assert.equal(fila[0], 'Yardas (Azules)');
  assert.deepEqual(fila.slice(1, 10).map(Number), AZ.slice(0, 9));
  assert.equal(+fila[10], out);
  assert.equal(+fila[fila.length - 1], tot);
  // Caro (Rojas, sin yardas): no hay fila.
  a.ev("gcPid='p3';document.getElementById('v').innerHTML=gcHtml(PL())");
  assert.equal(a.ev("[...document.querySelectorAll('#v td')].some(td=>/^Yardas/.test(td.textContent))"), false);
});

test('las yardas no cambian el dinero ni los hándicaps', () => {
  const con = app(), sin = app({ tees: TEES.map(t => Object.assign({}, t, { yds: undefined })) });
  assert.deepEqual(con.json('calc().tot'), sin.json('calc().tot'));
  assert.deepEqual(con.json("PL().map(p=>effHp(p.hp,p.id))"), sin.json("PL().map(p=>effHp(p.hp,p.id))"));
});

test('Campo: se capturan por mesa, se valida el rango, se recalcula el total y se guarda', () => {
  const a = app({ tees: [{ id: 'ta', name: 'Azules', cr: 72.5, slope: 130 }, { id: 'tb', name: 'Blancas', cr: 70.1, slope: 125, yds: BL }] });
  a.ev("navZone='play';tab='c';vC()");
  assert.match(a.ev("document.getElementById('v').textContent"), /Yardas por hoyo — Prueba/);
  assert.equal(a.ev("document.querySelectorAll('[data-yd=\"ta\"]').length"), 18);
  const pon = (tee, k, v) => a.ev(`(()=>{const i=document.querySelector('[data-yd="${tee}"][data-k="${k}"]');i.value=${JSON.stringify(v)};i.onchange()})()`);
  pon('ta', 0, '520'); pon('ta', 1, ' 380 ');
  assert.deepEqual(a.json("S.courses.prueba.tees[0].yds").slice(0, 3), [520, 380, null]);
  assert.equal(a.ev("document.querySelector('[data-ydtot=\"ta\"]').textContent"), '900');
  assert.equal(a.ev("JSON.parse(localStorage.getItem(K)).courses.prueba.tees[0].yds[0]"), 520);
  // Fuera de rango: no se guarda y avisa.
  pon('ta', 2, '900');
  assert.equal(a.json("S.courses.prueba.tees[0].yds")[2], null);
  assert.match(a.ev("document.getElementById('ydErr').textContent"), /30 a 800/);
  assert.equal(a.ev("document.querySelector('[data-yd=\"ta\"][data-k=\"2\"]').value"), '');
  // Borrar todas: la mesa queda sin yardas (sin llave yds).
  pon('ta', 0, ''); pon('ta', 1, '');
  assert.equal(a.ev("'yds' in S.courses.prueba.tees[0]"), false);
  assert.equal(a.ev("document.getElementById('ydErr').textContent"), '');
});

test('observador: ve las yardas del campo en solo lectura', () => {
  const a = app({ observer: true });
  a.ev("navZone='play';tab='c';vC()");
  assert.match(a.ev("document.getElementById('v').textContent"), /Yardas por hoyo/);
  assert.equal(a.ev("document.querySelectorAll('[data-yd]').length"), 0);
  // Solo las mesas con yardas (Rojas no tiene).
  assert.doesNotMatch(a.ev("document.getElementById('v').textContent"), /Rojas/);
});

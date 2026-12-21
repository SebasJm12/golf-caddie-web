// Historial en la nube: traducción de ids entre celulares, mezcla con lo
// local, juegos en el total y lo que recibe el observador.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const H = require('../historial.js');
const { nuevaApp, aPar, BOSQUE_PAR } = require('./escenario');

const HIST_SRC = fs.readFileSync(path.join(__dirname, '..', 'historial.js'), 'utf8');
const MIGRACION = fs.readFileSync(path.join(__dirname, '..', 'supabase', 'migrations', '20261220000000_historial_nube.sql'), 'utf8');

const NOMBRES = ['juan', 'pedro', 'luis', 'dani'];
const hex = (n, i) => String(n).repeat(8) + '-0000-4000-8000-' + String(i + 1).padStart(12, '0');
const UUID = Object.fromEntries(NOMBRES.map((n, i) => [n, hex(1, i)]));   // fila de players
const PROF = Object.fromEntries(NOMBRES.map((n, i) => [n, hex(2, i)]));   // profile_id (stablePid)
const nombreDe = id => String(id).replace(/^[ab]-/, '');
const TEES = [{ id: 'az', name: 'Azules', cr: 72, slope: 113 }];
const birdies = hoyos => aPar(Object.fromEntries(hoyos.map(h => [h, BOSQUE_PAR[h] - 1])));
const bogeys = n => aPar(Object.fromEntries([...Array(n).keys()].map(h => [h, BOSQUE_PAR[h] + 1])));
const r2 = x => Math.round(x * 100) / 100;

// Un celular: mismos jugadores (mismo profile_id), ids locales con prefijo.
function celular(prefijo) {
  const app = nuevaApp();
  app.ev(HIST_SRC);
  const ids = Object.fromEntries(NOMBRES.map(n => [n, prefijo + n]));
  const jugadores = NOMBRES.map((n, i) => ({ id: ids[n], name: n, hp: [10, 14, 8, 18][i], profile_id: n === 'dani' ? undefined : PROF[n], _sbUuid: UUID[n], guest: n === 'dani' }));
  return { app, ids, jugadores, prefijo };
}

// Jugada armada en el celular A (individuales, parejas, Poya, Skins).
function montarRonda(C, date, tarjetas) {
  const k = n => C.ids[n];
  C.app.montar({
    players: C.jugadores,
    scores: Object.fromEntries(NOMBRES.map(n => [k(n), tarjetas[n]])),
    tees: TEES, teeId: 'az',
    cfg: { playInd: true, playPar: true },
    poya: { enabled: true },
    games: { skins: { on: true } },
    history: C.historial || [],
    extra: {
      date,
      teams: [{ id: 't1', players: [k('juan'), k('pedro')] }, { id: 't2', players: [k('luis'), k('dani')] }],
      teamBets: {}, teamHoyeses: {}, poyaHoyeses: { 2: k('luis') },
      adjOn: { [[PROF.juan, PROF.pedro].sort().join('|')]: true },
    },
  });
}

// Lo que hace archiveWithCloud + archiveRoundCloud + close_round, y la fila
// que después devuelve group_history() a cualquier miembro.
function archivarEnA(A, rid, date, tarjetas) {
  montarRonda(A, date, tarjetas);
  const tot = A.app.json('archiveTotals()');
  const snap = A.app.json('archiveSnapshot()');
  const results = Object.entries(tot).map(([lid, t]) => ({ player_id: UUID[nombreDe(lid)], local_id: lid, amount: t.amount, poya_amount: t.poya, detail: t.detail }));
  const ids = Object.fromEntries(results.map(r => [r.local_id, r.player_id]));
  A.app.ev(`archiveRound(${JSON.stringify(rid)})`);
  A.historial = A.app.json('S.groups.g.history');
  return {
    round_id: rid, date, course_name: 'Prueba', closed_at: date + 'T20:00:00Z',
    totals: results.map(r => ({ player_id: r.player_id, amount: r2(r.amount), poya_amount: r2(r.poya_amount) })),
    players: NOMBRES.map(n => ({ id: UUID[n], name: n, profile_id: n === 'dani' ? null : PROF[n], guest: n === 'dani' })),
    results,
    snapshot: Object.assign({ ids }, snap),
  };
}

// El otro celular baja las filas y arma su g.history con historial.js
// (resolver real de _ctxFor, con el mapa de jugadores de ese celular).
function bajarEn(C, filas) {
  C.app.ev(`(()=>{const m=${JSON.stringify(Object.fromEntries(NOMBRES.map(n => [UUID[n], C.ids[n]])))};
    window.EDGE18_NUBE={_trFor:()=>({fromCloud:u=>m[u]||u})};
    const ctx=EDGE18_HIST._ctxFor('grupo');
    const g=S.groups.g;
    g.history=EDGE18_HIST.merge(g.history||[],${JSON.stringify(filas)}.map(r=>EDGE18_HIST.entryFromRow(r,ctx)));
  })()`);
  C.historial = C.app.json('S.groups.g.history');
}

const TARJETAS = [
  { juan: birdies([0, 1, 9]), pedro: bogeys(6), luis: birdies([5]), dani: bogeys(12) },
  { juan: bogeys(4), pedro: birdies([2, 3]), luis: bogeys(2), dani: bogeys(15) },
  { juan: birdies([4]), pedro: bogeys(3), luis: bogeys(5), dani: bogeys(9) },
];

function dosCelulares() {
  const A = celular('a-'), B = celular('b-');
  const filas = TARJETAS.map((t, i) => archivarEnA(A, hex(9, i), '2026-12-0' + (i + 1), t));
  // B tiene su jugada en curso con sus propios ids y un campo con otra clave.
  montarRonda(B, '2026-12-10', TARJETAS[0]);
  B.app.ev(`(()=>{S.courses.cx=S.courses.prueba;delete S.courses.prueba;curRound().activeCourse='cx'})()`);
  bajarEn(B, filas);
  return { A, B, filas };
}
const porNombre = o => Object.fromEntries(Object.entries(o || {}).map(([k, v]) => [nombreDe(k), v]));

test('dos celulares con ids distintos: mismo dinero, misma Poya histórica y mismo WHS', () => {
  const { A, B, filas } = dosCelulares();
  assert.equal(B.historial.length, 3);
  B.historial.forEach((h, i) => {
    assert.equal(h.cloudId, filas[i].round_id);
    assert.ok(Object.keys(h.totals).every(k => k.startsWith('b-')), 'los ids son los de B');
    const a = porNombre(A.historial[i].totals), b = porNombre(h.totals);
    NOMBRES.forEach(n => assert.ok(Math.abs(a[n] - b[n]) < 0.006, `total de ${n}`));
    assert.deepEqual(porNombre(h.poyaTotals), porNombre(Object.fromEntries(Object.entries(A.historial[i].poyaTotals).map(([k, v]) => [k, r2(v)]))));
    assert.ok(h.snap.playing.every(id => id.startsWith('b-')));
    assert.equal(h.snap.activeCourse, 'cx', 'el campo se busca por nombre en este celular');
    assert.equal(h.snap.poyaHoyeses[2], 'b-luis');
    assert.deepEqual(h.snap.teams[0].players, ['b-juan', 'b-pedro']);
  });
  // Poya histórica acumulada por jugador.
  const poyaHist = C => C.app.json(`(()=>{const a={};S.groups.g.history.filter(h=>h.poyaEnabled&&h.poyaTotals).forEach(h=>Object.entries(h.poyaTotals).forEach(([k,v])=>a[k]=(a[k]||0)+v));return a})()`);
  const pa = porNombre(poyaHist(A)), pb = porNombre(poyaHist(B));
  NOMBRES.forEach(n => assert.ok(Math.abs(pa[n] - pb[n]) < 0.02, `Poya histórica de ${n}`));
  // WHS: mismo índice y mismos diferenciales.
  NOMBRES.forEach(n => {
    const wa = A.app.json(`(()=>{const x=whsReplay('a-${n}');return{hi:x.hi,d:x.recs.map(r=>[r.status,r.diff])}})()`);
    const wb = B.app.json(`(()=>{const x=whsReplay('b-${n}');return{hi:x.hi,d:x.recs.map(r=>[r.status,r.diff])}})()`);
    assert.deepEqual(wb, wa, `WHS de ${n}`);
  });
  assert.notEqual(B.app.ev("whsReplay('b-juan').hi"), null, 'con 3 rondas ya hay índice');
  // Invitado: B cuenta las jugadas de Dani aunque no archivó ninguna.
  assert.equal(B.app.ev("guestPlayed('b-dani')"), 3);
  assert.equal(B.app.ev("guestPlayed('b-dani')"), A.app.ev("guestPlayed('a-dani')"));
});

test('dos celulares: el detalle del día se recalcula igual en B (duelos, parejas, Poya)', () => {
  const { B, filas } = dosCelulares();
  const todos = filas.flatMap(f => f.results.map(r => r.detail));
  ['indiv', 'teams', 'poya', 'games'].forEach(k => assert.ok(todos.some(d => d[k] !== 0), `la prueba mueve dinero en ${k}`));
  B.historial.forEach((h, i) => {
    const r = B.app.json(`(()=>{const g=S.groups.g,h=g.history[${i}];return withSnap(g,h,()=>({ind:calc().tot,par:calcTeams().playerTeamTotal,poya:calcPoya().moneyMap}))})()`);
    filas[i].results.forEach(res => {
      const n = nombreDe(res.local_id), bid = 'b-' + n;
      assert.ok(Math.abs((r.ind[bid] || 0) - res.detail.indiv) < 1e-9, `individuales de ${n}`);
      assert.ok(Math.abs((r.par[bid] || 0) - res.detail.teams) < 1e-9, `parejas de ${n}`);
      assert.ok(Math.abs((r.poya[bid] || 0) - res.detail.poya) < 1e-9, `Poya de ${n}`);
    });
  });
});

test('al archivar se guardan adjLog y played, y la entrada local lleva cloudId', () => {
  const A = celular('a-');
  montarRonda(A, '2026-12-01', TARJETAS[0]);
  const snap = A.app.json('archiveSnapshot()');
  const tot = A.app.json('archiveTotals()');
  assert.ok(snap.adjLog.length >= 1, 'el duelo con ajuste deja bitácora');
  assert.equal(tot['a-juan'].detail.played, true);
  A.app.ev(`archiveRound('${hex(9, 0)}')`);
  const h = A.app.json('S.groups.g.history[0]');
  assert.equal(h.cloudId, hex(9, 0));
  assert.equal(h.id, hex(9, 0));
  assert.deepEqual(h.adjLog, snap.adjLog);
  assert.equal(A.app.json('S.groups.g.adjHist.length'), 1);
});

test('mezcla: sin duplicados, la local sin red se queda y lo viejo sin round_archive sale con su total', () => {
  const nube = (rid, date, extra) => Object.assign({ id: rid, cloudId: rid, src: 'cloud', date, totals: { x: 1 } }, extra);
  const local = [
    { id: 'l1', date: '2026-12-01', totals: { x: 5 }, snap: { _sbRoundId: 'R1' } }, // archivada antes (sin cloudId)
    { id: 'R2', cloudId: 'R2', date: '2026-12-02', totals: { x: 6 } },              // archivada con esta versión
    { id: 'l3', date: '2026-12-03', totals: { x: 7 } },                              // sin red
    { id: 'R9', cloudId: 'R9', src: 'cloud', date: '2026-11-01', totals: { x: 8 } }, // venía de la nube y ya no está
    { id: 'l4', date: '2026-12-04', totals: { x: 9 }, snap: { _sbRoundId: 'R2' } },  // copia repetida de R2
  ];
  const m = H.merge(local, [nube('R1', '2026-12-01'), nube('R2', '2026-12-02'), nube('R0', '2026-11-20')]);
  assert.deepEqual(m.map(h => h.id), ['R0', 'l1', 'R2', 'l3']);
  assert.equal(m[1].cloudId, 'R1', 'la de la nube gana y conserva el id local');
  assert.equal(m[1].totals.x, 1);
  assert.equal(m[3].localOnly, true);
  assert.ok(!m[0].localOnly && !m[1].localOnly && !m[2].localOnly);
  // Otra vuelta con lo mismo: no cambia nada.
  assert.deepEqual(H.merge(m, [nube('R1', '2026-12-01'), nube('R2', '2026-12-02'), nube('R0', '2026-11-20')]), m);

  // Ronda cerrada antes de la Fase 3 (sin round_archive): total y Poya.
  const B = celular('b-');
  montarRonda(B, '2026-12-10', TARJETAS[0]);
  bajarEn(B, [{
    round_id: hex(7, 0), date: '2026-03-05', course_name: 'El Bosque', closed_at: null,
    totals: [{ player_id: UUID.juan, amount: 300, poya_amount: 200 }, { player_id: UUID.pedro, amount: -300, poya_amount: -200 }],
    players: [{ id: UUID.juan, name: 'juan', profile_id: PROF.juan, guest: false }, { id: UUID.pedro, name: 'pedro', profile_id: PROF.pedro, guest: false }],
    results: null, snapshot: null,
  }]);
  const h = B.historial[0];
  assert.deepEqual(h.totals, { 'b-juan': 300, 'b-pedro': -300 });
  assert.equal(h.poyaEnabled, true, 'entra a la Poya histórica');
  assert.equal(h.snap, undefined);
  const st = B.app.json(`statEntries(S.groups.g,{start:'2026-01-01',end:'2026-12-31'},false)`);
  assert.equal(st[0].totals['b-juan'], 300);
  assert.equal(st[0].played['b-juan'], true);
  assert.equal(st[0].played['b-luis'], false);
  // El detalle del día no truena sin tarjeta.
  assert.match(B.app.ev(`dayDetail(S.groups.g,S.groups.g.history[0])`), /Sin tarjeta/);
});

test('jugador que ya no existe en este celular: id sb:<uuid> sin darlo de alta', () => {
  const B = celular('b-');
  montarRonda(B, '2026-12-10', TARJETAS[0]);
  const fantasma = hex(5, 0);
  bajarEn(B, [{ round_id: hex(7, 1), date: '2026-04-01', totals: [{ player_id: fantasma, amount: 50, poya_amount: 0 }], players: [{ id: fantasma, name: 'Ex', profile_id: null, guest: true }], results: null, snapshot: null }]);
  assert.deepEqual(Object.keys(B.historial[0].totals), ['sb:' + fantasma]);
  assert.equal(B.historial[0].playersSnap[0].name, 'Ex');
  assert.equal(B.app.ev(`S.players.some(p=>p.id==='sb:${fantasma}')`), false);
});

test('juegos en el total y cuadre en cero (sin Poya)', () => {
  const A = celular('a-');
  A.app.montar({
    players: A.jugadores,
    scores: Object.fromEntries(NOMBRES.map((n, i) => [A.ids[n], TARJETAS[i % 3][n]])),
    cfg: { playInd: true },
    games: { skins: { on: true }, stable: { on: true } },
  });
  const t = A.app.json('archiveTotals()');
  assert.ok(Object.values(t).some(x => x.detail.games !== 0), 'los juegos mueven dinero');
  Object.values(t).forEach(x => {
    const d = x.detail;
    assert.ok(Math.abs(x.amount - (d.indiv + d.teams + d.five + d.poya + d.games)) < 1e-9);
  });
  assert.ok(Math.abs(Object.values(t).reduce((s, x) => s + x.amount, 0)) < 1e-9, 'cuadre 0');
});

test('observador: group_history no le da desglose ni copia, y la app arma solo totales', () => {
  // En la base: results y snapshot solo para miembros que juegan (o admin).
  assert.match(MIGRACION, /v_full := public\.is_group_member\(p_group_id\)/);
  assert.match(MIGRACION, /case when v_full then ra\.results end/);
  assert.match(MIGRACION, /case when v_full then ra\.snapshot end/);
  // Si la fila llega así, la entrada no trae ganancias, juegos ni tarjeta.
  const e = H.entryFromRow({ round_id: 'R', date: '2026-12-19', totals: [{ player_id: 'u1', amount: 10, poya_amount: 0 }], players: [], results: null, snapshot: null }, { resolve: u => 'L' + u });
  assert.deepEqual(e.totals, { Lu1: 10 });
  assert.equal(e.gains, undefined);
  assert.equal(e.snap, undefined);
  // Y el celular del observador no la pide.
  H.install({ isObserver: true, client: {}, session: {}, profile: {} });
  return H.refresh('x').then(r => assert.equal(r, false));
});

test('traductor: claves de pareja y sb:<uuid>', () => {
  const tr = H.translator({ 'a-1': 'U1', 'a-2': 'U2' }, u => ({ U1: 'z', U2: 'b' })[u] || 'sb:' + u);
  assert.equal(tr('a-1'), 'z');
  assert.equal(tr('a-1|a-2'), 'b|z', 'se reordena como pkey');
  assert.equal(tr('P1|P2'), 'P1|P2', 'stablePid (perfil) se respeta');
  assert.equal(tr('sb:' + hex(3, 0)), 'sb:' + hex(3, 0));
  assert.equal(tr('Azules'), 'Azules');
});

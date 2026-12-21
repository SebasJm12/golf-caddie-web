// Partida rápida (Golf Caddy): foursomes automáticos, grupos que ya tienen a
// todos y la jugada que arma el asistente.
const test = require('node:test');
const assert = require('node:assert/strict');
const C = require('../caddie.js');
const { nuevaApp, aPar } = require('./escenario');

test('foursomes automáticos: hasta 6 en uno; con más, grupos parejos', () => {
  const ids = n => [...Array(n).keys()].map(i => 'p' + i);
  const tam = m => Object.values(Object.values(m).reduce((a, g) => (a[g] = (a[g] || 0) + 1, a), {}));
  assert.deepEqual(tam(C.autoFoursomes(ids(2))), [2]);
  assert.deepEqual(tam(C.autoFoursomes(ids(6))), [6]);
  assert.deepEqual(tam(C.autoFoursomes(ids(7))), [4, 3]);
  assert.deepEqual(tam(C.autoFoursomes(ids(8))), [4, 4]);
  assert.deepEqual(tam(C.autoFoursomes(ids(10))), [4, 3, 3]);
  assert.deepEqual(C.autoFoursomes([]), {});
});

test('grupos que ya tienen a todos los elegidos: el exacto primero', () => {
  const rows = [
    { group_id: 'grande', profile_id: 'a' }, { group_id: 'grande', profile_id: 'b' }, { group_id: 'grande', profile_id: 'c' }, { group_id: 'grande', profile_id: 'd' },
    { group_id: 'exacto', profile_id: 'a' }, { group_id: 'exacto', profile_id: 'b' },
    { group_id: 'otro', profile_id: 'a' }, { group_id: 'otro', profile_id: 'z' },
  ];
  assert.deepEqual(C.groupsContaining(rows, ['a', 'b']), ['exacto', 'grande']);
  assert.deepEqual(C.groupsContaining(rows, ['a', 'z', 'b']), []);
  assert.deepEqual(C.groupsContaining(rows, []), []);
  assert.equal(C.groupSize(rows, 'grande'), 4);
});

function app0() {
  const app = nuevaApp();
  app.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'P-yo' }, { id: 'dir:P-ana', name: 'Ana', hp: 12, profile_id: 'P-ana', registered: true }] });
  return app;
}
const GENTE = [
  { profile_id: 'P-yo', username: 'yo', name: 'Yo' },
  { profile_id: 'P-ana', username: 'ana', name: 'Ana' },
  { profile_id: 'P-beto', username: 'beto', name: 'Beto Prueba', hp: 14 },
];

test('partida rápida en grupo nuevo: jugadores, foursomes, salida y Poya', () => {
  const app = app0();
  const gk = app.ev(`applyQuickMatch(${JSON.stringify({ course: 'prueba', start: 10, people: GENTE, grp: { 'P-yo': 1, 'P-ana': 1, 'P-beto': 2 }, poya: { on: true, entry: '300' }, newName: 'Sábados' })})`);
  const r = app.json(`(()=>{const g=S.groups['${gk}'],R=g.current;return{name:g.name,active:S.activeGroup,playing:R.playing,grp:R.grpMap,start:R.cfg.start,course:R.activeCourse,poya:R.poya.enabled,entry:R.poya.entry,beto:S.players.find(p=>p.profile_id==='P-beto')}})()`);
  assert.equal(r.name, 'Sábados');
  assert.equal(r.active, gk);
  assert.deepEqual(r.playing, ['yo', 'dir:P-ana', 'dir:P-beto'], 'usa los jugadores que ya existen y crea al que falta');
  assert.deepEqual(r.grp, { yo: 1, 'dir:P-ana': 1, 'dir:P-beto': 2 });
  assert.equal(r.start, 10);
  assert.equal(r.course, 'prueba');
  assert.equal(r.poya, true);
  assert.equal(r.entry, 300);
  assert.deepEqual({ id: r.beto.id, hp: r.beto.hp, registered: r.beto.registered }, { id: 'dir:P-beto', hp: 14, registered: true });
  // El dinero sale con el motor de siempre: bolsa de la Poya = entrada × jugadores.
  app.ev(`(()=>{const R=curRound();R.playing.forEach(id=>R.scores[id]=${JSON.stringify(aPar())})})()`);
  assert.equal(app.ev('calcPoya().pot'), 900);
});

test('partida rápida en un grupo que ya existe: lo usa y respeta su jugada de la nube', () => {
  const app = app0();
  app.ev(`S.groups.g.current._sbRoundId='R-abierta'`);
  const gk = app.ev(`applyQuickMatch(${JSON.stringify({ course: 'prueba', start: 1, people: GENTE.slice(0, 2), grp: {}, poya: { on: false }, groupKey: 'g' })})`);
  assert.equal(gk, 'g');
  assert.equal(app.ev(`Object.keys(S.groups).length`), 1, 'no crea otro grupo');
  assert.equal(app.ev(`S.groups.g.current._sbRoundId`), 'R-abierta');
  assert.deepEqual(app.json(`S.groups.g.current.grpMap`), { yo: 1, 'dir:P-ana': 1 });
  assert.equal(app.ev(`S.groups.g.current.poya.enabled`), false);
});

test('partida rápida: no pisa una jugada con scores ni arma una partida de uno', () => {
  const app = app0();
  app.ev(`S.groups.g.current.scores={yo:${JSON.stringify(aPar())}}`);
  assert.throws(() => app.ev(`applyQuickMatch(${JSON.stringify({ course: 'prueba', people: GENTE, groupKey: 'g' })})`), /ya tiene una jugada con scores/);
  assert.throws(() => app.ev(`applyQuickMatch(${JSON.stringify({ course: 'prueba', people: GENTE.slice(0, 1), newName: 'x' })})`), /al menos a un amigo/);
  assert.throws(() => app.ev(`applyQuickMatch(${JSON.stringify({ course: 'no-existe', people: GENTE, newName: 'x' })})`), /campo/);
  assert.equal(app.ev(`Object.keys(S.groups).length`), 1);
});

// Salida por cualquier hoyo en Partida rápida (Golf Caddy, 2026-12-31). Usa la
// salida shotgun que ya existe con todos en el mismo hoyo: las vueltas siguen
// siendo los hoyos 1–9 y 10–18 y el dinero no cambia por el hoyo de salida.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, aPar } = require('./escenario');
const tick = (ms = 120) => new Promise(r => setTimeout(r, ms));

const GENTE = [
  { profile_id: 'P-yo', username: 'yo', name: 'Yo' },
  { profile_id: 'P-ana', username: 'ana', name: 'Ana' },
  { profile_id: 'P-beto', username: 'beto', name: 'Beto' },
];
function app() {
  const a = nuevaApp();
  a.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'P-yo' }, { id: 'dir:P-ana', name: 'Ana', hp: 12, profile_id: 'P-ana', registered: true }] });
  return a;
}
const crear = (a, o) => a.ev(`applyQuickMatch(${JSON.stringify(Object.assign({ course: 'prueba', people: GENTE, grp: {}, poya: { on: true, entry: 300 }, newName: 'X' }, o))})`);

test('salir del 5: todos los foursomes salen del 5 y el orden da la vuelta del 18 al 1', () => {
  const a = app();
  crear(a, { start: 5, grp: { 'P-yo': 1, 'P-ana': 1, 'P-beto': 2 } });
  assert.deepEqual(a.json('curRound().cfg.shotgun'), { 1: 5, 2: 5 });
  assert.equal(a.ev('curRound().cfg.start'), 1);
  assert.deepEqual(a.json("playOrderOf('1')"), [4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 0, 1, 2, 3]);
});

test('salir del 1 o del 10 queda como siempre (sin shotgun)', () => {
  for (const st of [1, 10]) {
    const a = app();
    crear(a, { start: st });
    assert.equal(a.ev('curRound().cfg.shotgun'), undefined);
    assert.equal(a.ev('curRound().cfg.start'), st);
  }
});

test('en 9 hoyos solo se elige la vuelta (1–9 o 10–18)', () => {
  const a = app();
  crear(a, { start: 5, holes: 9 });
  assert.equal(a.ev('curRound().cfg.shotgun'), undefined);
  assert.equal(a.ev('curRound().cfg.start'), 1);
});

test('el dinero no cambia por el hoyo de salida (mismos scores, salida 1 vs 7)', () => {
  const tot = st => {
    const a = app();
    crear(a, { start: st });
    a.ev(`(()=>{const R=curRound();R.playing.forEach((id,i)=>{const s=${JSON.stringify(aPar())}.slice();s[i]+=1;s[12-i]-=1;R.scores[id]=s})})()`);
    a.ev("curRound().cfg.playInd=true");
    return a.json('({indiv:calc().tot,poya:calcPoya().moneyMap,pot:calcPoya().pot})');
  };
  assert.deepEqual(tot(7), tot(1));
});

test('Partida rápida: cuadrícula 1–18 en 18 hoyos; en 9 hoyos vuelve a elegir vuelta', async () => {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'P-yo' }] });
  a.ev(`window.EDGE18=Object.assign(window.EDGE18||{},{client:{},session:{},profile:{id:'P-yo',username:'yo'}});CADDIE.myFriends=async()=>[];CADDIE.groupMembers=async()=>[];S.unlocked=true;showQuickMatch('prueba')`);
  await tick();
  assert.equal(a.ev("document.querySelectorAll('#qmStart [data-seg]').length"), 18);
  a.ev("document.querySelector('#qmStart [data-seg=\"7\"]').click()");
  assert.equal(a.ev("document.querySelector('#qmStart .on').dataset.seg"), '7');
  a.ev("document.querySelector('#qmHoles [data-seg=\"9\"]').click()");
  assert.equal(a.ev("document.querySelectorAll('#qmStart [data-seg]').length"), 2);
  assert.equal(a.ev("document.querySelector('#qmStart .on').dataset.seg"), '1');
});

test('Apuestas y la pantalla de hoyo dicen "Hoyo 7", no "shotgun", si todos salen del 7', () => {
  const a = app();
  crear(a, { start: 7 });
  a.ev("S.unlocked=true;goTab('a','play')");
  assert.match(a.ev("document.querySelector('#st2 option[value=\"sg\"]').textContent"), /^Hoyo 7 \(el último hoyo es el 6\)$/);
  a.ev("goTab('s','play')");
  const sub = a.ev("document.querySelector('.hh small').textContent");
  assert.match(sub, /salida del hoyo 7/);
  assert.doesNotMatch(sub, /shotgun/);
});

test('las dos vueltas se ven en dos bloques: 1 al 9 y 10 al 18, con cuál es la 1a', async () => {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'P-yo' }] });
  a.ev(`window.EDGE18=Object.assign(window.EDGE18||{},{client:{},session:{},profile:{id:'P-yo',username:'yo'}});CADDIE.myFriends=async()=>[];CADDIE.groupMembers=async()=>[];S.unlocked=true;showQuickMatch('prueba')`);
  await tick();
  const blq = () => a.json("[...document.querySelectorAll('#qmStart .hblk')].map(b=>[b.querySelector('.hbh b').textContent,b.querySelector('.hbh small').textContent,[...b.querySelectorAll('[data-seg]')].map(x=>+x.dataset.seg).join(',')])");
  assert.deepEqual(blq(), [['Hoyos 1 al 9', '1a vuelta', '1,2,3,4,5,6,7,8,9'], ['Hoyos 10 al 18', '2a vuelta', '10,11,12,13,14,15,16,17,18']]);
  a.ev("document.querySelector('#qmStart [data-seg=\"10\"]').click()");
  assert.deepEqual(blq().map(x => x[1]), ['2a vuelta', '1a vuelta'], 'saliendo por el 10, la 1a vuelta es la de 10 al 18');
});

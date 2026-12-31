// Fix 2026-12-31 (Sebastian: "no me marca las apuestas"): con Individuales
// apagado, Configurar apuestas va en línea; al marcar el primer duelo pasaba
// a su propia pantalla CERRADA y las demás casillas desaparecían. Ahora queda
// abierta para seguir marcando. El dinero no cambia.
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp, aPar } = require('./escenario');

function app() {
  const a = nuevaApp();
  a.montar({
    players: [{ id: 'a', name: 'Ana', hp: 8 }, { id: 'b', name: 'Beto', hp: 14 }, { id: 'c', name: 'Caro', hp: 20 }],
    scores: { a: aPar({ 0: 4, 3: 5 }), b: aPar({ 1: 5 }), c: aPar({ 2: 4, 4: 6 }) },
    cfg: { playInd: false, duelsOn: {} },
  });
  a.ev("S.unlocked=true;navZone='play';goTab('a','play')");
  return a;
}
const marca = (a, k) => a.ev(`(()=>{const c=[...document.querySelectorAll('[data-duelon]')].find(x=>x.dataset.duelon==='${k}'&&x.offsetParent!==null||x.dataset.duelon==='${k}');c.checked=!c.checked;c.onchange()})()`);

test('al marcar el primer duelo, Configurar apuestas sigue abierta con todas las casillas', () => {
  const a = app();
  assert.equal(a.ev("!!document.querySelector('[data-pgo=\"cfgAll\"]')"), false, 'sin duelos va en línea');
  marca(a, 'a|b');
  assert.equal(a.ev('!!PG_OPEN.cfgAll'), true);
  assert.equal(a.ev("document.getElementById('cfgAll').classList.contains('overlay')"), true, 'abierta como pantalla');
  assert.equal(a.ev("document.querySelectorAll('#cfgAll [data-duelon]').length"), 3);
  assert.equal(a.ev("document.querySelector('#cfgAll [data-duelon=\"a|b\"]').checked"), true);
  marca(a, 'b|c');
  assert.deepEqual(a.json('curRound().cfg.duelsOn'), { 'a|b': true, 'b|c': true });
  assert.deepEqual(a.json("[...document.querySelectorAll('[data-duel]')].map(c=>c.dataset.duel)"), ['a|b', 'b|c']);
});

test('el dinero es el de los duelos marcados (igual que antes)', () => {
  const a = app();
  marca(a, 'a|b');
  const t = a.json('calc().tot');
  assert.equal(t.c, 0, 'Caro no juega ningún duelo marcado');
  assert.equal(t.a + t.b, 0);
});

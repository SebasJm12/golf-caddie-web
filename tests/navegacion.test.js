// UX nativa (2026-12-29): historial y botón atrás. El atrás del celular
// regresa a la pantalla anterior o cierra la ventana abierta, en vez de
// salirse de la app. Solo navegación: no cambia datos ni cálculos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, aPar } = require('./escenario');

const tick = (ms = 40) => new Promise(r => setTimeout(r, ms));

function app() {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({
    players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }],
    scores: { juan: aPar(), pedro: aPar() },
  });
  a.ev("S.activeGroup=null;S.unlocked=true;NAV.cur=null;navZone='main';tab='m';render()");
  a.atras = async () => { a.ev('history.back()'); await tick(); };
  a.tab = () => a.ev('tab');
  a.entradas = () => a.ev('history.length');
  return a;
}

test('una subpantalla se apila y el atrás regresa a la de antes', async () => {
  const a = app();
  a.ev("goTab('hi','main')");
  assert.equal(a.tab(), 'hi');
  await a.atras();
  assert.equal(a.tab(), 'm');
});

test('las pestañas de la barra no se apilan: atrás vuelve a la primera, no recorre todas', async () => {
  const a = app();
  a.ev("goTab('ft','main')"); await tick();
  a.ev("goTab('am','main')"); await tick();
  a.ev("goTab('hc','main')"); await tick();
  assert.equal(a.tab(), 'hc');
  await a.atras();
  assert.equal(a.tab(), 'm', 'regresa a la primera pantalla, no a Amigos ni a Totales');
});

test('regresar a la primera pestaña no deja entradas repetidas', async () => {
  const a = app();
  const n = a.entradas();
  a.ev("goTab('ft','main')"); await tick();
  a.ev("goTab('m','main')"); await tick();
  assert.equal(a.tab(), 'm');
  a.ev("goTab('hi','main')"); await tick();
  await a.atras();
  assert.equal(a.tab(), 'm');
  assert.ok(a.ev('NAV.cur') <= a.ev('NAV.base') + 1, 'la pila no crece con idas y vueltas');
  assert.ok(a.entradas() >= n);
});

test('una ventana abierta se cierra con el atrás y la pantalla se queda', async () => {
  const a = app();
  a.ev('showGroupPicker()'); await tick(0);
  assert.ok(a.ev("!!document.getElementById('grpOvl')"));
  assert.equal(a.ev('NAV.stack[NAV.cur].ov'), 1);
  assert.ok(a.ev("document.body.classList.contains('ovopen')"), 'el fondo no se desplaza');
  await a.atras();
  assert.equal(a.ev("!!document.getElementById('grpOvl')"), false);
  assert.equal(a.tab(), 'm');
  assert.equal(a.ev("document.body.classList.contains('ovopen')"), false);
});

test('cerrar la ventana con su botón no deja un atrás "muerto"', async () => {
  const a = app();
  a.ev("goTab('hi','main')"); await tick();
  a.ev('showGroupPicker()'); await tick(0);
  a.ev("document.getElementById('grpPickCancel').click()"); await tick();
  assert.equal(a.ev('!!NAV.stack[NAV.cur].ov'), false);
  await a.atras();
  assert.equal(a.tab(), 'm', 'un solo atrás regresa a la pantalla anterior');
});

test('"Regresar" dentro de la pantalla usa el mismo historial; sin historial va a la de origen', async () => {
  const a = app();
  a.ev("goTab('hi','main')"); await tick();
  a.ev("document.getElementById('phBack').click()"); await tick();
  assert.equal(a.tab(), 'm', 'vuelve a donde estaba, no a Inicio');
  const b = app();
  b.ev("goTab('hi','main')"); b.ev('NAV.base=NAV.cur');
  b.ev("document.getElementById('phBack').click()");
  assert.equal(b.tab(), 'ini');
});

test('en la jugada: atrás recorre Scores → Hoy → la pantalla de antes de entrar', async () => {
  const a = app();
  a.ev("openGroup('g')"); await tick();
  assert.equal(a.ev('navZone'), 'play');
  a.ev("goTab('s','play')"); await tick();
  a.ev("goTab('t','play')"); await tick();
  await a.atras();
  assert.equal(a.tab(), 'h', 'Tarjetas → la primera pantalla de la jugada');
  await a.atras();
  assert.equal(a.tab(), 'm');
  assert.equal(a.ev('navZone'), 'main');
});

test('"Salir" de la jugada quita sus pantallas del historial', async () => {
  const a = app();
  a.ev("openGroup('g')"); await tick();
  a.ev("goTab('s','play')"); await tick();
  a.ev("document.getElementById('backGroups').click()"); await tick();
  assert.equal(a.ev('navZone'), 'main');
  assert.equal(a.tab(), 'ini');
  const z = a.ev('NAV.stack.slice(NAV.base,NAV.cur+1).map(s=>s.z).join()');
  assert.ok(!z.includes('play'), 'no quedan pantallas de la jugada abajo: ' + z);
});

test('la misma ventana repintada en vivo no vuelve a animarse', async () => {
  const a = app();
  a.ev("S.activeGroup='g';showRoundSummary()"); await tick(0);
  assert.equal(a.ev("document.getElementById('sumOvl').classList.contains('noanim')"), false);
  a.ev('showRoundSummary()'); await tick(0);
  assert.equal(a.ev("document.getElementById('sumOvl').classList.contains('noanim')"), true);
  await a.atras();
  assert.equal(a.ev("!!document.getElementById('sumOvl')"), false, 'el atrás también lo cierra');
});

test('con la sesión cerrada el historial no se mete con las pantallas de acceso', async () => {
  const a = app();
  a.ev("S.unlocked=false;render()");
  assert.equal(a.ev('NAV.cur'), null);
  a.ev("document.getElementById('lgForgot').click()");
  await a.atras();
  assert.equal(a.ev("document.getElementById('lgBox').style.display"), 'block');
});

// UX nativa (2026-12-29): lo que antes se plegaba y desplegaba en la misma
// pantalla ahora se abre como subpantalla (entra desde la derecha) o como
// hoja (sube desde abajo). Mismo contenido, mismos ids y mismos botones.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, aPar } = require('./escenario');

const tick = (ms = 80) => new Promise(r => setTimeout(r, ms));

function app(players = [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }]) {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players, scores: Object.fromEntries(players.map(p => [p.id, aPar()])), cfg: { playInd: true } });
  a.ev("S.unlocked=true;NAV.cur=null;navZone='play';tab='a';render()");
  a.abierta = id => a.ev(`(function(){const e=document.getElementById('${id}');return !!e&&e.classList.contains('overlay')&&!e.classList.contains('pg-off')})()`);
  a.atras = async () => { a.ev('history.back()'); await tick(150); };
  return a;
}

test('Configurar apuestas: renglón que abre una subpantalla; el atrás la cierra', async () => {
  const a = app();
  assert.ok(a.ev("!!document.querySelector('[data-pgo=\"cfgAll\"]')"), 'hay renglón para entrar');
  assert.equal(a.abierta('cfgAll'), false, 'cerrada no se ve');
  a.ev("document.querySelector('[data-pgo=\"cfgAll\"]').click()"); await tick(0);
  assert.equal(a.abierta('cfgAll'), true);
  assert.ok(a.ev("!!document.querySelector('#cfgAll #modeSel')"), 'adentro están los mismos controles');
  assert.equal(a.ev('NAV.stack[NAV.cur].ov'), 1, 'cuenta como ventana para el atrás');
  await a.atras();
  assert.equal(a.abierta('cfgAll'), false);
  assert.equal(a.ev('tab'), 'a', 'se queda en Apuestas');
});

test('la subpantalla abierta sigue abierta cuando la vista se vuelve a pintar, sin re-animarse', async () => {
  const a = app();
  a.ev("document.querySelector('[data-pgo=\"cfgAll\"]').click()"); await tick(0);
  a.ev('render()'); await tick(0);
  assert.equal(a.abierta('cfgAll'), true);
  assert.equal(a.ev("document.getElementById('cfgAll').classList.contains('noanim')"), true);
});

test('cambiar de pestaña cierra la subpantalla', async () => {
  const a = app();
  a.ev("document.querySelector('[data-pgo=\"cfgAll\"]').click()"); await tick(0);
  a.ev("goTab('t','play')"); await tick();
  a.ev("goTab('a','play')"); await tick();
  assert.equal(a.abierta('cfgAll'), false);
});

test('sin duelos todavía, la configuración se queda a la vista (no hay que entrar)', () => {
  const a = app([{ id: 'juan', name: 'Juan', hp: 0 }]);
  assert.equal(a.ev("!!document.querySelector('[data-pgo=\"cfgAll\"]')"), false);
  assert.ok(a.ev("!!document.querySelector('#cfgAll #modeSel')"));
  assert.equal(a.ev("document.getElementById('cfgAll').classList.contains('pg-off')"), false);
});

test('Poya: "Montos, porcentajes y topes" es subpantalla', async () => {
  const a = app();
  a.ev("goTab('y','play')"); await tick();
  a.ev("document.querySelector('[data-pgo=\"pyCfg\"]').click()"); await tick(0);
  assert.equal(a.abierta('pyCfg'), true);
  a.ev("document.querySelector('#pyCfg [data-pgx]').click()"); await tick();
  assert.equal(a.abierta('pyCfg'), false);
});

test('Más opciones de la jugada: hoja fuera de la barra oscura, con la fecha y Borrar jugada', async () => {
  const a = app();
  assert.equal(a.ev("!!document.querySelector('.gb #gMore')"), false, 'no hereda los colores de la barra');
  assert.ok(a.ev("!!document.querySelector('#gbar #gMore #roundDate')"));
  a.ev("document.querySelector('[data-pgo=\"gMore\"]').click()"); await tick(0);
  assert.equal(a.abierta('gMore'), true);
  a.ev("document.getElementById('gMore').click()"); await tick(); // tocar el fondo
  assert.equal(a.abierta('gMore'), false);
});

test('Instalar app: los pasos salen en una hoja, no desplegados en la tarjeta', async () => {
  const a = app();
  a.ev('showInstallSteps()'); await tick(0);
  assert.ok(a.ev("!!document.getElementById('instOvl')"));
  await a.atras();
  assert.equal(a.ev("!!document.getElementById('instOvl')"), false);
});

test('Handicap WHS: pantalla completa; el detalle de un jugador regresa a la lista con el atrás', async () => {
  const a = app();
  a.ev('showHcpCalc()'); await tick(0);
  assert.ok(a.ev("document.getElementById('hcOvl').classList.contains('page')"));
  a.ev("document.querySelector('#hcOvl [data-pl]').click()"); await tick(0);
  assert.ok(a.ev("!!document.getElementById('hcB')"), 'en el detalle');
  await a.atras();
  assert.ok(a.ev("!!document.getElementById('hcOvl')"), 'sigue abierta');
  assert.equal(a.ev("!!document.getElementById('hcB')"), false, 'regresó a la lista');
  await a.atras();
  assert.equal(a.ev("!!document.getElementById('hcOvl')"), false);
});

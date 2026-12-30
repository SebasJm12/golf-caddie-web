// UX nativa (2026-12-29): los avisos grises del navegador (confirm) se
// cambiaron por el aviso de la app (askConfirm). Misma pregunta y mismo
// efecto: aceptar hace lo de antes; cancelar, tocar fuera o el atrás, nada.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, aPar } = require('./escenario');

const tick = (ms = 80) => new Promise(r => setTimeout(r, ms));

function app() {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({
    players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }],
    scores: { juan: aPar(), pedro: aPar() },
  });
  // Si algo todavía usara el aviso del navegador, la prueba lo detecta.
  a.ev("window.confirm=()=>{throw new Error('confirm() nativo')};S.unlocked=true;NAV.cur=null;navZone='play';tab='s';render()");
  a.aviso = () => a.ev("(document.getElementById('cfmOvl')||{}).textContent||''");
  a.toca = id => a.ev(`document.querySelector('#cfmOvl #${id}').click()`);
  return a;
}

test('el código ya no llama al confirm() del navegador', () => {
  const src = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
  const llamadas = src.split('\n').filter(l => /(^|[^a-zA-Z.])confirm\(/.test(l) && !/askConfirm|\/\/|\/\*/.test(l));
  assert.deepEqual(llamadas, []);
});

test('Emergencia: aceptar la marca igual que antes; cancelar no cambia nada', async () => {
  const a = app();
  a.ev("setExit('juan','emergencia')");
  assert.match(a.aviso(), /¿Marcar Emergencia\?/);
  assert.match(a.aviso(), /Juan deja \$600 al fondo/);
  assert.equal(a.ev("document.getElementById('cfmOk').className"), 'danger');
  a.toca('cfmNo'); await tick(0);
  assert.equal(a.ev("!!(curRound().cfg.exit&&Object.keys(curRound().cfg.exit).length)"), false);
  a.ev("setExit('juan','emergencia')");
  a.toca('cfmOk'); await tick(0);
  assert.match(a.ev("Object.values(curRound().cfg.exit).join()"), /^emergencia\|/);
  a.ev("setExit('juan',null)");
  assert.match(a.aviso(), /¿Quitar la marca de/);
  a.toca('cfmOk'); await tick(0);
  assert.equal(a.ev("Object.keys(curRound().cfg.exit).length"), 0);
});

test('el atrás del celular cierra el aviso como "Cancelar"', async () => {
  const a = app();
  a.ev("window.__r='pendiente';askReopenRound().then(v=>window.__r=v)");
  await tick(0);
  assert.match(a.aviso(), /¿Reabrir la jugada\?/);
  a.ev('history.back()'); await tick();
  assert.equal(a.ev('window.__r'), false);
  assert.equal(a.aviso(), '');
  assert.equal(a.ev('tab'), 's', 'la pantalla no cambia');
});

test('tocar fuera del aviso también es "Cancelar"', async () => {
  const a = app();
  a.ev("window.__r='pendiente';askConfirm({title:'¿Seguro?',ok:'Sí'}).then(v=>window.__r=v)");
  a.ev("document.getElementById('cfmOvl').click()"); await tick(0);
  assert.equal(a.ev('window.__r'), false);
});

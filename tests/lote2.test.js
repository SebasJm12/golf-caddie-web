// Lote 2 de la revisión UX (2026-12-30): pantalla de hoyo compacta. Solo
// presentación: mismos botones (ids) y mismo guardado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp } = require('./escenario');

function app() {
  const players = [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }, { id: 'luis', name: 'Luis', hp: 0 }];
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players, scores: { juan: Array(18).fill(0), pedro: Array(18).fill(0), luis: Array(18).fill(0) }, cfg: { playInd: true } });
  a.ev("S.unlocked=true;NAV.cur=null;navZone='play';window.EDGE18=Object.assign(window.EDGE18||{},{isAdmin:true});curRound().grpMap={juan:1,pedro:1,luis:1};scoreGrp='1';scoreGrpSet=true;scoreHole=0;goTab('s','play')");
  return a;
}

test('Más opciones es el botón ⋯ del encabezado y hay uno solo', () => {
  const a = app();
  assert.equal(a.ev("document.querySelectorAll('[data-pgo=\"gMore\"]').length"), 1);
  assert.equal(a.ev("!!document.querySelector('.gb .gdots[data-pgo=\"gMore\"]')"), true);
});

test('el encabezado del hoyo conserva sus controles; el mapa es un ícono con nombre', () => {
  const a = app();
  for (const id of ['holeJump', 'mapGo', 'holePrev', 'holeNext']) assert.ok(a.ev(`!!document.getElementById('${id}')`), id);
  assert.equal(a.ev("document.getElementById('mapGo').getAttribute('aria-label')"), 'Mapa de hoyos');
  a.ev("document.getElementById('mapGo').click()");
  assert.equal(a.ev("document.getElementById('mapGo').getAttribute('aria-expanded')"), 'true');
});

test('la línea de avance cuenta los capturados del foursome en el hoyo', () => {
  const a = app();
  assert.match(a.ev("document.querySelector('.hnav span').textContent"), /0 de 3 capturados/);
  a.ev("curRound().scores.juan[0]=4;vS()");
  assert.match(a.ev("document.querySelector('.hnav span').textContent"), /1 de 3 capturados/);
});

test('el botón dice "Guardar y siguiente" si queda alguien, y "Guardar puntaje" con el último', () => {
  const a = app();
  a.ev("modalPid='juan';vS()");
  assert.equal(a.ev("document.getElementById('modalSave').textContent"), 'Guardar y siguiente');
  a.ev("curRound().scores.juan[0]=4;curRound().scores.pedro[0]=4;modalPid='luis';vS()");
  assert.equal(a.ev("document.getElementById('modalSave').textContent"), 'Guardar puntaje');
});

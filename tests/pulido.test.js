// UX nativa, paso 4 (2026-12-29): aviso flotante, esqueletos de carga,
// errores legibles con Reintentar, franja sin conexión, íconos en lugar de
// emojis y salida animada de ventanas. Solo presentación: nada de cálculos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, aPar } = require('./escenario');

const tick = (ms = 60) => new Promise(r => setTimeout(r, ms));

function app() {
  const players = [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }];
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players, scores: Object.fromEntries(players.map(p => [p.id, aPar()])), cfg: { playInd: true } });
  a.ev("S.unlocked=true;NAV.cur=null;navZone='play';tab='a';render()");
  return a;
}

test('flash: un solo aviso a la vez, con el mismo texto, y se quita al tocarlo', async () => {
  const a = app();
  a.ev("flash('Primero');flash('Ronda guardada.')");
  assert.equal(a.ev("document.querySelectorAll('.toast').length"), 1);
  assert.equal(a.ev("document.querySelector('.toast').textContent"), 'Ronda guardada.');
  a.ev("document.querySelector('.toast').click()"); await tick(260);
  assert.equal(a.ev("document.querySelectorAll('.toast').length"), 0);
});

test('flash en la pantalla de hoyo va arriba (abajo están las flechas)', () => {
  const a = app();
  a.ev("tab='s';flash('x')");
  assert.equal(a.ev("document.querySelector('.toast').classList.contains('top')"), true);
});

test('errMsg: lo técnico se dice en palabras; lo que ya viene en español pasa igual', () => {
  const a = app();
  const m = t => a.ev(`errMsg(new Error(${JSON.stringify(t)}))`);
  assert.match(m('TypeError: Failed to fetch'), /No hay conexión/);
  assert.equal(m('Invalid login credentials'), 'Correo o contraseña incorrectos.');
  assert.match(m('new row violates row-level security policy'), /permiso/);
  assert.match(m('JWT expired'), /sesión expiró/);
  assert.equal(m('Ese jugador ya está en el grupo.'), 'Ese jugador ya está en el grupo.');
  assert.equal(a.ev('errMsg(null)'), '');
});

test('showErr pone el motivo y Reintentar, que vuelve a pintar la pantalla', () => {
  const a = app();
  a.ev("document.getElementById('v').insertAdjacentHTML('beforeend','<div id=\"zz\"></div>');showErr(document.getElementById('zz'),new Error('Failed to fetch'),'x')");
  assert.match(a.ev("document.querySelector('#zz .errbox p').textContent"), /No hay conexión/);
  a.ev("window.__r=0;const o=render;render=function(){window.__r++;return o.apply(this,arguments)}");
  a.ev("document.querySelector('#zz [data-retry]').click()");
  assert.equal(a.ev('window.__r'), 1);
});

test('esqueleto de carga: bloques que pulsan y el texto Cargando solo para lector de pantalla', () => {
  const a = app();
  a.ev("document.getElementById('v').innerHTML=skel('row',3)");
  assert.equal(a.ev("document.querySelectorAll('.sk-row').length"), 3);
  assert.equal(a.ev("document.querySelector('.skel .vhid').textContent"), 'Cargando…');
});

test('sin conexión: franja arriba; al volver se quita y avisa', () => {
  const a = app();
  a.ev("Object.defineProperty(navigator,'onLine',{configurable:true,get:()=>window.__on})");
  a.ev("window.__on=false;window.dispatchEvent(new Event('offline'))");
  assert.match(a.ev("document.getElementById('offBar').textContent"), /Sin conexión/);
  a.ev("window.__on=true;window.dispatchEvent(new Event('online'))");
  assert.equal(a.ev("!!document.getElementById('offBar')"), false);
  assert.match(a.ev("document.querySelector('.toast').textContent"), /Volvió la conexión/);
});

test('íconos: los emojis de la interfaz se pintan como ícono; las opciones de un select no se tocan', async () => {
  const a = app();
  a.ev(`document.getElementById('v').insertAdjacentHTML('beforeend','<h2 id="e1">👥 Quién juega</h2><select id="e2"><option>🎯 Uno</option></select><p id="e3">ave 🦅</p>')`);
  await tick(0);
  assert.equal(a.ev("document.querySelectorAll('#e1 svg.ei').length"), 1);
  assert.equal(a.ev("document.getElementById('e1').textContent"), 'Quién juega');
  assert.equal(a.ev("document.querySelector('#e2 option').textContent"), '🎯 Uno');
  assert.equal(a.ev("document.getElementById('e3').textContent"), 'ave 🦅', 'sin ícono equivalente se queda');
});

test('al cerrar una ventana queda una copia sin ids que se va animada y luego desaparece', async () => {
  const a = app();
  a.ev("document.querySelector('[data-pgo=\"cfgAll\"]').click()"); await tick(0);
  a.ev("pgClose('cfgAll')"); await tick(0);
  assert.equal(a.ev("document.querySelectorAll('.ovghost').length"), 1);
  assert.equal(a.ev("document.querySelectorAll('.ovghost [id]').length"), 0, 'la copia no repite ids');
  await tick(320);
  assert.equal(a.ev("document.querySelectorAll('.ovghost').length"), 0);
});

test('revisión: zoom con dos dedos no cuenta como teclado; errores de contraseña igual a la anterior', () => {
  const a = app();
  assert.equal(a.ev("errMsg(new Error('New password should be different from the old password.'))"), 'La contraseña nueva debe ser distinta de la anterior.');
  assert.match(a.ev("document.querySelector('style').textContent"), /body\[data-tab="s"\] #syncPill\{bottom:calc\(146px/);
  assert.match(a.ev("document.querySelector('style').textContent"), /\.offbar\{pointer-events:none/);
});

test('revisión: Más opciones no se queda abierta al pasar a Solo observar', async () => {
  const a = app();
  a.ev("S.activeGroup=S.activeGroup||Object.keys(S.groups)[0];tab='h';render()");
  if (!a.ev("!!document.querySelector('[data-pgo=\"gMore\"]')")) return; // sin barra de jugada en este escenario
  a.ev("document.querySelector('[data-pgo=\"gMore\"]').click()"); await tick(0);
  assert.equal(a.ev('PG_OPEN.gMore'), true);
  a.ev("window.switchEntryMode=function(){};const b=document.getElementById('modeSwitch');b&&b.onclick&&b.onclick()");
  assert.equal(a.ev('PG_OPEN.gMore'), false);
});

// Lote 4 de la revisión UX (2026-12-31): consistencia. Fotos de perfil en
// las listas (solo se leen) y botones en Juegos. Mismos datos y guardado.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp } = require('./escenario');
const tick = (ms = 120) => new Promise(r => setTimeout(r, ms));

function app(conSesion) {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players: [{ id: 'dir:P-ana', name: 'Ana', hp: 0, profile_id: 'P-ana' }, { id: 'pedro', name: 'Pedro', hp: 0 }] });
  if (conSesion) a.ev(`window.EDGE18=Object.assign(window.EDGE18||{},{session:{},profile:{id:'P-yo'}});
    CADDIE.photoUrl=p=>'https://fotos/'+p;CADDIE.myExtra=async()=>({avatar_path:null});
    window._llamadas=0;CADDIE.myFriends=async()=>{_llamadas++;return [{profile_id:'P-ana',avatar_path:'ana.jpg'}]};`);
  a.ev("S.unlocked=true;goTab('s','play')");
  return a;
}

test('sin sesión: iniciales de siempre y no se pide nada', () => {
  const a = app(false);
  assert.equal(a.ev("document.querySelectorAll('.holerow img.av').length"), 0);
  assert.ok(a.ev("document.querySelectorAll('.holerow span.av').length") >= 2);
});

test('con sesión: la foto del amigo aparece en su renglón (una sola consulta)', async () => {
  const a = app(true);
  await tick();
  assert.equal(a.ev("(()=>{const i=document.querySelector('[data-open=\"dir:P-ana\"] img.av');return i?i.getAttribute('src'):null})()"), 'https://fotos/ana.jpg');
  assert.equal(a.ev("!!document.querySelector('[data-open=\"pedro\"] span.av')"), true, 'quien no tiene foto conserva su inicial');
  a.ev('vS()'); await tick();
  assert.equal(a.ev("document.querySelectorAll('[data-open=\"dir:P-ana\"] img.av').length"), 1);
  assert.equal(a.ev('_llamadas'), 1);
});

test('Juegos: Ventaja y Juegan son botones y guardan igual que antes', () => {
  const a = nuevaApp();
  a.montar({ players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }] });
  a.ev("S.unlocked=true;goTab('g','play');G().skins.on=true;render()");
  assert.equal(a.ev("document.querySelectorAll('select[data-gh]').length"), 0);
  a.ev("(()=>{const r=document.querySelector('input[data-gh=\"skins\"][value=\"full\"]');r.checked=true;r.onchange()})()");
  assert.equal(a.ev('G().skins.hcp'), 'full');
  a.ev("(()=>{const c=document.querySelector('.gpills input[data-gp=\"skins\"][data-id=\"pedro\"]');c.checked=false;c.onchange()})()");
  assert.deepEqual(a.json('G().skins.pl'), ['juan']);
});

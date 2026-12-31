// Partida rápida (Golf Caddy, 2026-12-31): la Poya se reparte en montos (1a
// vuelta, 2a vuelta, Medal y cada oyes) que se guardan en los mismos
// porcentajes de siempre; los foursomes empiezan todos en el 1 y otro solo
// se agrega con el botón (máximo 6).
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp } = require('./escenario');
const tick = (ms = 120) => new Promise(r => setTimeout(r, ms));

async function qm(nAmigos = 2) {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'P-yo' }] });
  const amigos = [...Array(nAmigos).keys()].map(i => ({ relation: 'friend', profile_id: 'P-' + i, username: 'a' + i, name: 'Amigo ' + i }));
  a.ev(`window.EDGE18=Object.assign(window.EDGE18||{},{client:{},session:{},profile:{id:'P-yo',username:'yo'}});
    CADDIE.myFriends=async()=>${JSON.stringify(amigos)};CADDIE.groupMembers=async()=>[];S.unlocked=true;showQuickMatch('prueba')`);
  await tick();
  return a;
}
const next = a => a.ev("document.getElementById('qmNext').click()");
const marcar = (a, ids) => a.ev(`${JSON.stringify(ids)}.forEach(id=>{const i=document.querySelector('[data-qp="'+id+'"]');i.checked=true;i.onchange()})`);
const err = a => a.ev("(()=>{const e=document.querySelector('.qm-body > p.neg');return e?e.textContent:''})()");
const pon = (a, k, v) => a.ev(`(()=>{const i=document.querySelector('[data-qa="${k}"]');i.value='${v}';i.oninput()})()`);

test('Poya: muestra 1a vuelta, 2a vuelta, Medal y oyeses en pesos con el reparto de siempre', async () => {
  const a = await qm();
  next(a); marcar(a, ['P-0']); next(a);
  const v = a.json("Object.fromEntries([...document.querySelectorAll('[data-qa]')].map(i=>[i.dataset.qa,+i.value]))");
  assert.deepEqual(v, { front: 100, back: 100, medal: 100, hoy: 50 });
  assert.match(a.ev("document.getElementById('qmSum').textContent"), /Suma \$500 = entrada/);
});

test('Poya: si los montos no suman la entrada no deja seguir; al cuadrar se guardan como porcentajes', async () => {
  const a = await qm();
  next(a); marcar(a, ['P-0']); next(a);
  pon(a, 'front', 150);
  assert.match(a.ev("document.getElementById('qmSum').textContent"), /deben sumar \$500 \(llevas \$550\)/);
  next(a);
  assert.match(err(a), /deben sumar \$500/);
  pon(a, 'medal', 50);
  next(a); // → Foursomes
  next(a); // → Grupo
  next(a); // crear
  assert.deepEqual(a.json('(()=>{const p=curRound().poya;return [p.entry,p.frontPct,p.backPct,p.medalPct,p.hoyPct]})()'), [500, 30, 20, 10, 10]);
});

test('Poya: cambiar la entrada mantiene el reparto proporcional', async () => {
  const a = await qm();
  next(a); marcar(a, ['P-0']); next(a);
  a.ev("document.querySelector('[data-qe=\"200\"]').click()");
  const v = a.json("Object.fromEntries([...document.querySelectorAll('[data-qa]')].map(i=>[i.dataset.qa,+i.value]))");
  assert.deepEqual(v, { front: 40, back: 40, medal: 40, hoy: 20 });
});

test('Foursomes: todos empiezan en el 1; con 7 no deja seguir hasta agregar otro y pasar a alguien', async () => {
  const a = await qm(6);
  next(a); marcar(a, ['P-0', 'P-1', 'P-2', 'P-3', 'P-4', 'P-5']); next(a); next(a);
  assert.equal(a.ev("document.querySelectorAll('.qm-fs').length"), 1, 'no crea dos de golpe');
  assert.match(a.ev("document.querySelector('.qm-fsh').textContent"), /7 de 6/);
  next(a);
  assert.match(err(a), /Máximo 6/);
  a.ev("document.getElementById('qmAddG').click()");
  assert.equal(a.ev("document.querySelectorAll('.qm-fs').length"), 2);
  a.ev("document.querySelector('[data-qmv=\"P-5\"][data-g=\"2\"]').click()");
  assert.deepEqual(a.json("[...document.querySelectorAll('.qm-fsh span')].map(s=>s.textContent)"), ['6 de 6', '1 de 6']);
  assert.equal(a.ev("document.querySelector('[data-qmv=\"P-5\"][data-g=\"1\"]').disabled"), true, 'el 1 ya está lleno');
  next(a); next(a);
  assert.deepEqual(a.json("(()=>{const R=curRound(),c={};Object.values(R.grpMap).forEach(g=>c[g]=(c[g]||0)+1);return c})()"), { 1: 6, 2: 1 });
});

test('Foursomes: el foursome vacío se puede quitar', async () => {
  const a = await qm(2);
  next(a); marcar(a, ['P-0', 'P-1']); next(a); next(a);
  a.ev("document.getElementById('qmAddG').click()");
  assert.equal(a.ev("!!document.getElementById('qmDelG')"), true);
  a.ev("document.getElementById('qmDelG').click()");
  assert.equal(a.ev("document.querySelectorAll('.qm-fs').length"), 1);
});

test('Poya: saliendo por el 10, la 1a vuelta dice hoyos 10 al 18', async () => {
  const a = await qm();
  a.ev("document.querySelector('#qmStart [data-seg=\"10\"]').click()");
  next(a); marcar(a, ['P-0']); next(a);
  assert.match(a.ev("document.querySelector('[data-qa=\"front\"]').closest('.qm-am').textContent"), /hoyos 10 al 18/);
});

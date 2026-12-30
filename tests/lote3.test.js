// Lote 3 de la revisión UX (2026-12-30): menos texto en pantalla, una sola
// palabra ("jugada") y Partida rápida más corta. Solo presentación: el texto
// completo sigue en la app (detrás de "?") y la jugada se arma igual.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp } = require('./escenario');

const tick = (ms = 120) => new Promise(r => setTimeout(r, ms));
const html = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

test('el "?" abre una hoja con el texto completo y se cierra con Listo', () => {
  const a = nuevaApp();
  a.montar({ players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }] });
  a.ev("S.unlocked=true;goTab('s','play')");
  const b = a.ev("(()=>{const q=document.querySelector('.qhelp');return q?q.dataset.help:null})()");
  assert.equal(b, 'Terminar jugada');
  assert.equal(a.ev("document.querySelector('.qhelp').closest('.hlp').querySelector('.hlpf').hidden"), true, 'el texto largo no se ve en la pantalla');
  a.ev("document.querySelector('.qhelp').click()");
  assert.match(a.ev("document.querySelector('#helpOvl .sh-body').textContent"), /termina la jugada para que\s+nadie pueda cambiar los scores/);
  a.ev("document.getElementById('helpX').click()");
  assert.equal(a.ev("!!document.getElementById('helpOvl')"), false);
});

test('una sola palabra: el botón y los avisos dicen "jugada", no "ronda" ni "partida"', () => {
  assert.doesNotMatch(html, />Archivar ronda<|'Archivar ronda'/);
  assert.doesNotMatch(html, /Crear partida|Partida lista en|ver tus partidas/);
  assert.match(html, />Archivar jugada</);
});

async function qm(groupHasScores) {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'P-yo' }, { id: 'dir:P-ana', name: 'Ana', hp: 12, profile_id: 'P-ana', registered: true }] });
  a.ev(`window.EDGE18=Object.assign(window.EDGE18||{},{client:{},session:{},profile:{id:'P-yo',username:'yo',federation_name:'Yo Mismo'},_groupUuidOf:k=>k==='g'?'U1':null});
    CADDIE.myFriends=async()=>[{relation:'friend',profile_id:'P-ana',username:'ana',name:'Ana Torres'}];
    CADDIE.groupMembers=async()=>[{group_id:'U1',profile_id:'P-yo'},{group_id:'U1',profile_id:'P-ana'}];
    S.unlocked=true;${groupHasScores ? "S.groups.g.current.scores={yo:Array(18).fill(4)};" : ''}showQuickMatch('prueba')`);
  await tick();
  return a;
}
const next = a => a.ev("document.getElementById('qmNext').click()");

test('Partida rápida: Continuar se apaga hasta que eliges a un amigo', async () => {
  const a = await qm(false);
  next(a); // Salida → Jugadores
  assert.equal(a.ev("document.getElementById('qmNext').disabled"), true);
  a.ev("(()=>{const i=document.querySelector('[data-qp=\"P-ana\"]');i.checked=true;i.onchange()})()");
  assert.equal(a.ev("document.getElementById('qmNext').disabled"), false);
});

test('Partida rápida: con un solo grupo libre se crea desde Foursomes, con nombres completos', async () => {
  const a = await qm(false);
  next(a);
  a.ev("(()=>{const i=document.querySelector('[data-qp=\"P-ana\"]');i.checked=true;i.onchange()})()");
  next(a); next(a); // Poya → Foursomes
  assert.match(a.ev("document.querySelector('.qm-body').textContent"), /Ana Torres/);
  assert.equal(a.ev("document.getElementById('qmNext').textContent"), 'Crear jugada');
  assert.ok(a.ev("!!document.getElementById('qmOther')"), 'se puede elegir otro grupo');
  next(a);
  assert.equal(a.ev('S.activeGroup'), 'g');
  assert.equal(a.ev("!!document.getElementById('qmOvl')"), false);
});

test('Partida rápida: "Otro grupo" lleva al paso Grupo; con scores en el grupo no hay atajo', async () => {
  const a = await qm(false);
  next(a);
  a.ev("(()=>{const i=document.querySelector('[data-qp=\"P-ana\"]');i.checked=true;i.onchange()})()");
  next(a); next(a);
  a.ev("document.getElementById('qmOther').click()");
  assert.match(a.ev("document.querySelector('.qm-top b').textContent"), /^Grupo/);
  const b = await qm(true);
  next(b);
  b.ev("(()=>{const i=document.querySelector('[data-qp=\"P-ana\"]');i.checked=true;i.onchange()})()");
  next(b); next(b);
  assert.equal(b.ev("document.getElementById('qmNext').textContent"), 'Continuar');
});

// Partida rápida, paso Apuestas (2026-12-31, Sebastian): además de la Poya
// pregunta si juegan individuales (con el monto por duelo) y parejas, para que
// las apuestas cuenten desde el primer hoyo.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp } = require('./escenario');
const tick = (ms = 150) => new Promise(r => setTimeout(r, ms));

async function qm() {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players: [{ id: 'yo', name: 'Yo', hp: 10, profile_id: 'ME' }] });
  a.ev(`window.EDGE18=Object.assign(window.EDGE18||{},{client:{},session:{},profile:{id:'ME',username:'yo'},isPlayerAllowed:()=>true});
    CADDIE.myFriends=async()=>[{relation:'friend',profile_id:'F0',username:'ana',name:'Ana'},{relation:'friend',profile_id:'F1',username:'beto',name:'Beto'}];CADDIE.groupMembers=async()=>[];
    S.groups={};S.activeGroup=null;S.unlocked=true;showQuickMatch('prueba')`);
  await tick();
  return a;
}
const next = a => a.ev("document.getElementById('qmNext').click()");
const aApuestas = a => { next(a); a.ev("['F0','F1'].forEach(id=>{const i=document.querySelector('[data-qp=\"'+id+'\"]');i.checked=true;i.onchange()})"); next(a); };
const crear = a => { next(a); next(a); next(a); };

test('el paso se llama Apuestas y trae individuales (Sí, $20/$20/$20), parejas (No) y Poya', async () => {
  const a = await qm();
  aApuestas(a);
  assert.match(a.ev("document.querySelector('.qm-top b').textContent"), /^Apuestas/);
  assert.equal(a.ev("document.querySelector('#qmInd .on').dataset.seg"), '1');
  assert.equal(a.ev("document.querySelector('#qmPar .on').dataset.seg"), '0');
  assert.deepEqual(a.json("[...document.querySelectorAll('[data-qi]')].map(i=>+i.value)"), [20, 20, 20]);
  assert.ok(a.ev("!!document.getElementById('qmPoya')"));
});

test('individuales con montos: quedan prendidos y cada duelo con ese monto', async () => {
  const a = await qm();
  aApuestas(a);
  a.ev("(()=>{const i=document.querySelector('[data-qi=\"u3\"]');i.value='50';i.oninput()})()");
  a.ev("document.querySelector('#qmPar [data-seg=\"1\"]').click()");
  crear(a);
  const R = a.json('(()=>{const R=curRound();return{ind:R.cfg.playInd,par:R.cfg.playPar,bets:R.bets}})()');
  assert.equal(R.ind, true);
  assert.equal(R.par, true);
  assert.equal(Object.keys(R.bets).length, 3, '3 duelos entre 3 jugadores');
  for (const b of Object.values(R.bets)) assert.deepEqual([b.u1, b.u2, b.u3], [20, 20, 50]);
  assert.equal(a.ev("curRound().playing.every((x,i,arr)=>arr.slice(i+1).every(y=>duelOn(pkey(PL().find(p=>p.id===x),PL().find(p=>p.id===y)))))"), true, 'todos los duelos cuentan');
});

test('individuales en No: quedan apagados (como antes)', async () => {
  const a = await qm();
  aApuestas(a);
  a.ev("document.querySelector('#qmInd [data-seg=\"0\"]').click()");
  assert.equal(a.ev("document.querySelectorAll('[data-qi]').length"), 0);
  crear(a);
  assert.equal(a.ev('curRound().cfg.playInd'), false);
  assert.equal(a.ev('curRound().cfg.playPar'), false);
});

test('sin monto en una vuelta no deja seguir', async () => {
  const a = await qm();
  aApuestas(a);
  a.ev("(()=>{const i=document.querySelector('[data-qi=\"u1\"]');i.value='';i.oninput()})()");
  next(a);
  assert.match(a.ev("document.querySelector('.qm-body > p.neg').textContent"), /monto de cada vuelta/);
});

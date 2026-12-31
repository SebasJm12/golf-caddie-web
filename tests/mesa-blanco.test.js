// 2026-12-31 (Sebastian): la mesa de cada jugador se elige en Partida rápida
// y se guarda, así que al crear la jugada ya no se vuelve a preguntar mesa y
// foursome; y Guardar con el score en blanco no guarda nada (queda null).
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
  a.ev(`S.courses.prueba.tees=[{id:'t1',name:'Blancas',cr:70.1,slope:120},{id:'t2',name:'Azules',cr:72.3,slope:128}];
    window.EDGE18=Object.assign(window.EDGE18||{},{client:{},session:{},profile:{id:'ME',username:'yo'},isAdmin:true,
      myPlayerId:()=>{const p=S.players.find(p=>p.profile_id==='ME'||p._sbProfileId==='ME');return p?p.id:null},
      getEntryMode:()=>null,setEntryMode:()=>{},touchPresence:()=>{}});
    CADDIE.myFriends=async()=>[{relation:'friend',profile_id:'F0',username:'ana',name:'Ana Torres'}];CADDIE.groupMembers=async()=>[];
    S.groups={};S.activeGroup=null;S.unlocked=true;showQuickMatch('prueba')`);
  await tick();
  return a;
}
const next = a => a.ev("document.getElementById('qmNext').click()");

test('Partida rápida: elige la mesa de cada jugador, la guarda y ya no vuelve a preguntar', async () => {
  const a = await qm();
  next(a);
  a.ev("(()=>{const i=document.querySelector('[data-qp=\"F0\"]');i.checked=true;i.onchange()})()");
  next(a); next(a);
  assert.deepEqual(a.json("[...document.querySelectorAll('[data-qtee=\"ME\"] option')].map(o=>o.textContent)"), ['Azules', 'Blancas']);
  assert.equal(a.ev("document.querySelector('[data-qtee=\"ME\"]').value"), 'Blancas', 'por omisión, Blancas');
  a.ev("(()=>{const s=document.querySelector('[data-qtee=\"F0\"]');s.value='Azules';s.onchange()})()");
  next(a); // → Grupo
  next(a); // crear
  await tick(600);
  const R = a.json("(()=>{const R=curRound(),id=p=>S.players.find(x=>x.profile_id===p).id;return{me:R.teeMap[id('ME')],ana:R.teeMap[id('F0')],qm:R.cfg._qm}})()");
  assert.deepEqual(R, { me: 'Blancas', ana: 'Azules', qm: true });
  assert.equal(a.ev("!!document.getElementById('myTeeOvl')"), false, 'no sale «Ya estás en la jugada» otra vez');
  assert.equal(a.ev("!!document.getElementById('entryModeOvl')"), false);
});

function juego() {
  const a = nuevaApp();
  a.montar({ players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }], scores: { juan: Array(18).fill(null), pedro: Array(18).fill(null) } });
  a.ev("S.unlocked=true;curRound().grpMap={juan:1,pedro:1};curRound().scores.pedro[0]=5;scoreHole=0;scoreGrp='1';scoreGrpSet=true;window.EDGE18=Object.assign(window.EDGE18||{},{isAdmin:true});goTab('s','play')");
  return a;
}

test('Guardar con el score en blanco no guarda nada y no pasa al siguiente', () => {
  const a = juego();
  a.ev("modalPid='juan';vS()");
  a.ev("document.getElementById('scVal').value='';document.getElementById('modalSave').click()");
  assert.equal(a.ev("curRound().scores.juan[0]"), null, 'el hoyo queda en null');
  assert.equal(a.ev('modalPid'), null, 'la ventana se cierra');
  assert.equal(a.ev('scoreHole'), 0, 'no cambia de hoyo');
});

test('Guardar en blanco sobre un score que ya estaba lo deja igual', () => {
  const a = juego();
  a.ev("modalPid='pedro';vS()");
  a.ev("document.getElementById('scVal').value='';document.getElementById('modalSave').click()");
  assert.equal(a.ev("curRound().scores.pedro[0]"), 5);
});

test('Con score sí guarda y pasa al siguiente (como siempre)', () => {
  const a = juego();
  a.ev("modalPid='juan';vS()");
  a.ev("document.getElementById('scVal').value='4';document.getElementById('modalSave').click()");
  assert.equal(a.ev("curRound().scores.juan[0]"), 4);
});

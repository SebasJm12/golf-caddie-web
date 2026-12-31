// Perfil de un amigo (Golf Caddy, función 7). Quién puede verlo lo decide
// la base (friend_profile / friend_round_history, solo amigos aceptados);
// aquí se prueban los números del perfil y que la pantalla enseña al
// amigo (no a mí, que era el error de Golf Caddy) y nada de dinero.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const C = require('../caddie.js');
const { nuevaApp, aPar } = require('./escenario');

const R = (date, holes, gross, par, putts, course) => ({ date, holes, gross, par, putts: putts === undefined ? null : putts, course_name: course || 'El Bosque' });

test('números: promedio, mejor ronda y putts solo con rondas de 18 hoyos', () => {
  const st = C.profileStats([
    R('2026-12-10', 9, 40, 36, 15),
    R('2026-12-08', 18, 92, 72, 36),
    R('2026-12-05', 18, 85, 72, null, 'Chapultepec'),
    R('2026-12-01', 18, 88, 71, 32),
  ]);
  assert.equal(st.rounds, 4);
  assert.equal(st.full, 3);
  assert.equal(st.avgGross, 88.3);
  assert.equal(st.avgToPar, 16.7);
  assert.deepEqual(st.best, { gross: 85, toPar: 13, date: '2026-12-05', course: 'Chapultepec' });
  assert.equal(st.avgPutts, 34); // la ronda sin putts no cuenta
  assert.equal(st.last, '2026-12-10');
});

test('números: empate en la mejor ronda gana la más reciente; sin rondas todo vacío', () => {
  const st = C.profileStats([R('2026-11-01', 18, 80, 72), R('2026-12-01', 18, 80, 70)]);
  assert.equal(st.best.date, '2026-12-01');
  assert.equal(st.best.toPar, 10);
  assert.deepEqual(C.profileStats([]), { rounds: 0, full: 0, avgGross: null, avgToPar: null, best: null, avgPutts: null, last: null });
  // Solo de 9 hoyos: cuenta la ronda, pero no hay promedio de 18.
  const nueve = C.profileStats([R('2026-12-01', 9, 42, 36)]);
  assert.equal(nueve.rounds, 1);
  assert.equal(nueve.avgGross, null);
  assert.equal(nueve.best, null);
});

// --- Pantalla (app cargada en jsdom, nube falsa) ---------------------------
const CADDIE_SRC = fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8');
const tick = () => new Promise(r => setTimeout(r, 0));
const BETO = { profile_id: 'b', username: 'beto', name: 'Beto Ramírez', avatar_path: null, handicap_index: '12.4', is_observer: false, friends_since: '2026-12-19T18:00:00Z', common_groups: ['Los del Bosque', 'Roles E2E'] };
const HIST = [R('2026-12-20', 18, 90, 72, 34), R('2026-12-15', 9, 44, 36, 17)];

function app(opts) {
  const a = nuevaApp();
  a.ev(CADDIE_SRC);
  a.montar({ players: [{ id: 'p1', name: 'Ana', hp: 10 }], scores: { p1: aPar() } });
  a.ev(`(function(o){
    if(!document.getElementById('v')){const d=document.createElement('div');d.id='v';document.body.appendChild(d)}
    window.__ll=[];S.unlocked=true;
    window.EDGE18={client:{},session:{user:{id:'yo'}},profile:{id:'yo',role:'player',username:'ana',federation_name:'Ana'},isAdmin:false};
    CADDIE.friendProfile=pid=>{window.__ll.push(['perfil',pid]);return o.err?Promise.reject(new Error(o.err)):Promise.resolve(o.perfil)};
    CADDIE.friendHistory=(pid,n)=>{window.__ll.push(['hist',pid,n]);return o.err?Promise.reject(new Error(o.err)):Promise.resolve(o.hist)};
    CADDIE.myFriends=()=>Promise.resolve(o.amigos||[]);
    CADDIE.myExtra=()=>Promise.resolve({});
    CADDIE.searchPeople=()=>Promise.resolve([]);
  })(${JSON.stringify(opts)})`);
  return a;
}

test('desde Amigos, "Perfil" abre la ficha del amigo (no la mía)', async () => {
  const a = app({ perfil: BETO, hist: HIST, amigos: [{ friendship_id: 'f1', profile_id: 'b', username: 'beto', name: 'Beto Ramírez', relation: 'friend' }, { friendship_id: 'f2', profile_id: 's', username: 'sol', name: 'Sol', relation: 'sent' }] });
  a.ev("tab='am';vAmigos()");
  await tick();
  // Solo los amigos aceptados tienen botón de perfil.
  assert.deepEqual(a.json("[...document.querySelectorAll('[data-fp]')].map(b=>b.dataset.fp)"), ['b']);
  a.ev("document.querySelector('[data-fp=\"b\"]').click()");
  await tick();
  assert.equal(a.ev('tab'), 'fa');
  assert.deepEqual(a.json('window.__ll'), [['perfil', 'b'], ['hist', 'b', 100]]);
  const txt = a.ev("document.getElementById('v').textContent");
  assert.match(txt, /Beto Ramírez/);
  assert.match(txt, /@beto/);
  assert.match(txt, /Índice 12\.4/);
  assert.match(txt, /Amigos desde el 2026-12-19/);
  assert.match(txt, /Los del Bosque/);
  assert.match(txt, /Roles E2E/);
  assert.doesNotMatch(txt, /@ana\b/);
  // Números y rondas.
  const stats = a.ev("document.getElementById('faStats').textContent");
  assert.match(stats, /Rondas\s*2/);
  assert.match(stats, /1 de 18 hoyos/);
  assert.match(stats, /\+18 vs par/);
  // Rediseño: cada ronda es una tarjeta (score, vs par, putts y campo).
  const tarjetas = a.json("[...document.querySelectorAll('#faHist .rcard')].map(c=>c.textContent.replace(/\\s+/g,' ').trim())");
  assert.equal(tarjetas.length, 2);
  assert.match(tarjetas[0], /20 dic\.? 2026 .*Score\s*90 \+18 Putts\s*34 ⚑ El Bosque/);
  assert.match(tarjetas[1], /15 dic\.? 2026 .*Score\s*44 \+8 Putts\s*17 ⚑ El Bosque · 9 hoyos/);
  // Nada de dinero.
  assert.doesNotMatch(a.ev("document.getElementById('faHist').innerHTML"), /\$|Dinero|Poya|Units/);
});

test('sin jugadas archivadas y sin grupos en común lo dice; "← Amigos" regresa', async () => {
  const a = app({ perfil: Object.assign({}, BETO, { common_groups: [], handicap_index: null }), hist: [] });
  a.ev("faPid='b';tab='fa';vPerfilAmigo()");
  await tick();
  const txt = a.ev("document.getElementById('v').textContent");
  assert.match(txt, /Sin handicap/);
  assert.match(txt, /Ninguno todavía/);
  assert.match(txt, /Todavía no tiene jugadas archivadas/);
  a.ev("document.getElementById('faBack').click()");
  assert.equal(a.ev('tab'), 'am');
});

test('si la base dice que no es tu amigo, se enseña el aviso y nada más', async () => {
  const a = app({ err: 'Solo puedes ver el perfil de tus amigos.' });
  a.ev("faPid='z';tab='fa';vPerfilAmigo()");
  await tick();
  assert.match(a.ev("document.getElementById('faBox').textContent"), /Solo puedes ver el perfil de tus amigos/);
  assert.equal(a.ev("document.getElementById('faHist').textContent"), '');
});

test('la pestaña del perfil se abre aunque no haya grupo elegido ni jugadores', async () => {
  const a = app({ perfil: BETO, hist: HIST });
  a.ev("S.unlocked=true;S.activeGroup=null;faPid='b';tab='fa';render()");
  await tick();
  assert.match(a.ev("document.getElementById('v').textContent"), /Beto Ramírez/);
});

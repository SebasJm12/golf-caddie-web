// Rediseño Golf Caddy (2026-12-29): solo cambió el acomodo. Estas pruebas
// cuidan que los caminos nuevos lleven a las mismas funciones de antes.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, aPar } = require('./escenario');

const app = nuevaApp();
app.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));

function jugada(cfg = {}) {
  app.montar({
    players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }],
    scores: { juan: aPar({ 0: 4 }), pedro: aPar() },
    cfg: Object.assign({ playInd: true }, cfg),
  });
}

test('Jugar: primero "Comenzar un nuevo juego"; "Comenzar juego" abre la lista de campos', () => {
  app.ev("S.activeGroup=null;navZone='main';campWelcome=true;tab='c';vCampos()");
  assert.ok(app.ev("!!document.getElementById('wlGo')"));
  assert.equal(app.ev("document.querySelectorAll('[data-qm]').length"), 0);
  app.ev("document.getElementById('wlGo').click()");
  assert.ok(app.ev("document.querySelectorAll('[data-qm]').length") > 0);
  assert.equal(app.ev('campWelcome'), false);
});

test('Ir a otra pestaña apaga la bienvenida', () => {
  app.ev("campWelcome=true;goTab('ini','main')");
  assert.equal(app.ev('campWelcome'), false);
});

test('Apuestas: una tarjeta por duelo con el mismo dinero de calc(); tocarla abre su detalle', () => {
  jugada();
  app.ev("S.activeGroup='g';navZone='play';tab='a';vA()");
  const m = app.json('calc().pairs[0].m');
  const t = app.ev("document.querySelector('[data-duel]').textContent");
  assert.ok(t.includes(app.ev(`money(${m})`)), t);
  app.ev("document.querySelector('[data-duel]').click()");
  assert.equal(app.ev('tab'), 't');
  assert.equal(app.ev('tcMode'), 'ind');
  assert.deepEqual([app.ev('tcA'), app.ev('tcB')].sort(), ['juan', 'pedro']);
});

test('Apuestas: hoyos, salida y 80 % a la vista antes del primer score', () => {
  app.montar({ players: [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }], scores: {}, cfg: { playInd: true } });
  app.ev("S.activeGroup='g';navZone='play';tab='a';vA()");
  assert.equal(app.ev("!!document.querySelector('#cfgAll #nh2')"), false, 'no queda escondido en la sección plegada');
});

test('Resumen: el deslizador para archivar solo sale con todo terminado y sin Poya por repartir', () => {
  jugada();
  app.ev("S.activeGroup='g';showRoundSummary()");
  assert.equal(app.ev("!!document.getElementById('sumSlide')"), false, 'aún no terminan');
  app.ev("document.getElementById('sumOvl').remove()");
});

test('Registro: un error de nombre, teléfono o nacimiento regresa al paso 1', () => {
  app.ev("S.courses={eb:{name:'El Bosque',par:"+JSON.stringify(require('./escenario').BOSQUE_PAR)+",vent:"+JSON.stringify(require('./escenario').BOSQUE_VENT)+"}}");
  assert.ok(app.ev("!!dbTeesFor('El Bosque')"), 'El Bosque está en el catálogo');
  app.ev("S.unlocked=false;window.EDGE18=Object.assign(window.EDGE18||{},{configured:true,signUp:async()=>{throw new Error('No debe llegar al servidor')}});vLogin()");
  app.ev("document.getElementById('lgSignup').click()");
  app.ev(`(function(){const k=Object.keys(S.courses).find(k=>dbTeesFor(S.courses[k].name));const c=document.getElementById('suCourse');c.value=k;c.onchange();document.getElementById('suTee').value='0';document.getElementById('suCh').value='14';document.getElementById('suFed').value='Ana López';document.getElementById('suNext').click()})()`);
  assert.equal(app.ev("document.getElementById('suStep2').style.display"), 'block');
  app.ev("document.getElementById('suPhone').value='123'"); // cambió después (atrás y adelante)
  return app.ev("document.getElementById('suGo').onclick()").then(() => {
    assert.equal(app.ev("document.getElementById('suStep1').style.display"), 'block');
    assert.match(app.ev("document.getElementById('suErr1').textContent"), /teléfono/);
  });
});

test('Attest %: solo cuentan rondas con más de un jugador', () => {
  const pct = rows => app.ev(`CADDIE.attestPct(${JSON.stringify(rows)})`);
  assert.equal(pct([]), null);
  assert.equal(pct([{ players: 1, holes: 18 }]), null, 'jugando solo no hay quién confirme');
  assert.equal(pct([{ players: 4, holes: 18, attested_by: 'Beto' }, { players: 3, holes: 9 }, { players: 1, holes: 18 }]), 50);
});

test('Inicio: tarjeta de Golf Caddy con score, putts, units, campo y quién confirmó', () => {
  const html = app.ev(`homeCard({round_id:'r1',date:'2026-12-28',course_name:'El Bosque',holes:18,gross:82,par:77,putts:28,units:12,players:4,attested_by:'Beto Ruiz'},{av:'',name:'Ricardo González',idx:8.2})`);
  const d = app.w.document.createElement('div'); d.innerHTML = html;
  const t = d.textContent.replace(/\s+/g, ' ');
  assert.match(t, /Ricardo González • 8\.2/);
  assert.match(t, /28 Dic, 2026/);
  assert.match(t, /Score82\+5/);
  assert.match(t, /Putts28Units12/);
  assert.match(t, /Beto Ruiz confirmó el cierre/);
  assert.equal(d.querySelector('[data-rc]').dataset.rc, 'r1', 'el botón lima abre la tarjeta de esa ronda');
  assert.ok(!/\$/.test(t), 'el Inicio no enseña dinero');
});

test('Tarjeta de la ronda: golpes por hoyo y botón para confirmar (Attest)', async () => {
  app.ev(`window.EDGE18=Object.assign(window.EDGE18||{},{session:{user:{id:'u'}}});window._att=0;
   CADDIE.roundCard=async()=>({round_id:'r1',date:'2026-12-28',status:'closed',course_name:'El Bosque',group_name:'Bosque',par:[5,4,3,4,4,4,3,5,4,5,4,3,4,4,3,4,4,5],can_attest:true,
    players:[{player_id:'a',name:'Ana',me:true,holes:[{h:1,g:5,p:2},{h:2,g:4,p:2}],attested_by:null},{player_id:'b',name:'Beto',me:false,holes:[{h:1,g:6},{h:2,g:3}],attested_by:['Ana']}]});
   CADDIE.attestRound=async()=>{window._att++;return 1};
   rcId='r1';navZone='main';tab='rc';vRondaCard()`);
  await new Promise(r => setTimeout(r, 20));
  const t = app.ev("document.getElementById('v').textContent");
  assert.match(t, /Scorecard/);
  assert.match(t, /Sin confirmar/);
  assert.match(t, /✓ Ana/);
  assert.equal(app.ev("[...document.querySelectorAll('.rcsc tr')].find(tr=>tr.firstChild.textContent==='Beto').textContent"), 'Beto6399', 'golpes, OUT y total');
  app.ev("document.getElementById('rcAtt').click()");
  await new Promise(r => setTimeout(r, 20));
  assert.equal(app.ev('window._att'), 1);
});

test('Tarjeta de la ronda: 9 hoyos de vuelta (10–18) solo trae IN y Total; total 0 se ve', async () => {
  app.ev(`window.EDGE18=Object.assign(window.EDGE18||{},{session:{user:{id:'u'}}});
   CADDIE.roundCard=async()=>({round_id:'r9',date:'2026-12-28',status:'closed',course_name:'El Bosque',group_name:'Bosque',par:[5,4,3,4,4,4,3,5,4,5,4,3,4,4,3,4,4,5],can_attest:false,
    players:[{player_id:'a',name:'Ana',me:true,holes:[10,11,12,13,14,15,16,17,18].map(h=>({h,g:4,p:0})),attested_by:null}]});
   rcId='r9';navZone='main';tab='rc';vRondaCard()`);
  await new Promise(r => setTimeout(r, 20));
  const head = app.ev("[...document.querySelectorAll('.rcsc tr')][0].textContent");
  assert.equal(head, 'Hoyo101112131415161718INTotal');
  assert.equal(app.ev("[...document.querySelectorAll('.rcsc tr')].find(tr=>tr.firstChild.textContent==='Putts').textContent"), 'Putts00000000000', 'putts en 0 se ven, no en blanco');
  assert.ok(!app.ev("!!document.getElementById('rcAtt')"), 'sin botón si ya no puede confirmar');
});

test('Tarjeta de la ronda: sin jugada elegida no truena y ofrece regresar', () => {
  app.ev("rcId=null;navZone='main';tab='rc';vRondaCard()");
  assert.match(app.ev("document.getElementById('v').textContent"), /Elige una jugada en Inicio/);
});

test('Inicio: Mis grupos sigue a la mano (el aviso de grupo nuevo manda ahí)', () => {
  app.ev(`S.groups={g1:{id:'g1',name:'Los Legos',history:[],current:freshRound(Object.keys(S.courses)[0])}};S.activeGroup=null;
   window.EDGE18=Object.assign(window.EDGE18||{},{session:null,profile:{federation_name:'Ana'}});navZone='main';tab='ini';vInicio()`);
  assert.equal(app.ev("document.querySelector('[data-ig]').dataset.ig"), 'g1');
  assert.ok(app.ev("!!document.getElementById('iniHist')"), 'Historial siempre alcanzable');
});

test('Attest %: rondas sin golpes capturados no cuentan', () => {
  assert.equal(app.ev(`CADDIE.attestPct([{players:3,holes:18,attested_by:'B'},{players:3,holes:0}])`), 100);
});

test('Acceso: "¿Olvidaste tu contraseña?" y "Regístrate" abren su propia pantalla y la flecha regresa al login', () => {
  app.ev("window.EDGE18=Object.assign(window.EDGE18||{},{configured:true,profile:null,session:null});vLogin()");
  const vis = id => app.ev(`document.getElementById('${id}').style.display`);
  assert.equal(vis('fpBox'), 'none');
  app.ev("document.getElementById('lgEmail').value='ana@x.com';document.getElementById('lgForgot').click()");
  assert.equal(vis('lgBox'), 'none', 'el login se va');
  assert.equal(vis('fpBox'), 'block');
  assert.equal(app.ev("document.getElementById('fpBox').querySelectorAll('input').length"), 1, 'solo el correo');
  assert.equal(app.ev("document.getElementById('rpEmail').value"), 'ana@x.com', 'trae el correo que ya escribiste');
  app.ev("history.replaceState(null,'');document.getElementById('fpBack').click()");
  assert.equal(vis('lgBox'), 'block');
  app.ev("document.getElementById('lgSignup').click()");
  assert.equal(vis('lgBox'), 'none');
  assert.equal(vis('suBox'), 'block');
  assert.equal(vis('fpBox'), 'none');
});

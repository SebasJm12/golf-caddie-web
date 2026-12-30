// Mapa de hoyos y avance solo (Golf Caddy). Solo cambian la pantalla de
// Scores: ningún monto se toca (las demás pruebas cuidan el dinero).
const test = require('node:test');
const assert = require('node:assert/strict');
const { nuevaApp, BOSQUE_PAR } = require('./escenario');

const app = nuevaApp();
app.ev("if(!document.getElementById('v')){const d=document.createElement('div');d.id='v';document.body.appendChild(d)}");
const PLAYERS = [
  { id: 'ana', name: 'Ana', hp: 10 }, { id: 'beto', name: 'Beto', hp: 14 },
  { id: 'caro', name: 'Caro', hp: 8 }, { id: 'dani', name: 'Dani', hp: 18 },
];
const GRP = { ana: 1, beto: 1, caro: 2, dani: 2 };
const vacia = () => Array(18).fill(null);
function montar(cfg, scores) {
  app.montar({ players: PLAYERS, scores: Object.assign({ ana: vacia(), beto: vacia(), caro: vacia(), dani: vacia() }, scores || {}), cfg, extra: { grpMap: GRP } });
  app.ev("S.autoAdv=undefined;_advPrev='';_mapOpen=false;_sgKey='';_sgHad=false;modalPid=null;scoreGrpSet=true");
}
// Ya dentro de Scores (si no, al entrar se va al hoyo actual del foursome).
const ver = (g, h) => { app.ev(`scoreGrp='${g}';_sgKey=sgEntryKey('${g}');scoreHole=${h};vS()`); return app.ev('scoreHole'); };
const anota = (id, h, v) => app.ev(`curRound().scores['${id}'][${h}]=${v}`);
// Avisos flotantes de flash() (toast de la app).
const avisos = () => app.ev("[...document.querySelectorAll('.toast')].map(d=>d.textContent).join(' | ')");

test('estado de cada hoyo y siguiente hoyo pendiente en el orden del foursome', () => {
  montar({ start: 1 }, {});
  anota('ana', 0, 5); anota('beto', 0, 4); anota('ana', 1, 4);
  assert.equal(app.ev("holeStatus(advIds('1'),0)"), 'done');
  assert.equal(app.ev("holeStatus(advIds('1'),1)"), 'part');
  assert.equal(app.ev("holeStatus(advIds('1'),2)"), '');
  assert.equal(app.ev("holeStatus(advIds('2'),0)"), '', 'el foursome 2 no lleva nada');
  assert.equal(app.ev("nextOpenHole('1',0)"), 1);
  anota('beto', 1, 4);
  assert.equal(app.ev("nextOpenHole('1',0)"), 2, 'se salta el hoyo que ya está completo');
  // Un jugador que se fue no frena el avance de su foursome.
  app.ev("curRound().cfg.exit={beto:'castigo|2'}");
  anota('ana', 2, 3);
  assert.equal(app.ev("holeStatus(advIds('1'),2)"), 'done');
});

test('avance solo: al completarse el hoyo en pantalla (llega el último score) pasa al siguiente', () => {
  montar({ start: 1 }, {});
  anota('ana', 0, 5);
  assert.equal(ver('1', 0), 0, 'falta Beto: se queda');
  anota('beto', 0, 4); // llega de otro celular
  app.ev('vS()');
  assert.equal(app.ev('scoreHole'), 1);
  assert.match(avisos(), /Hoyo 1 completo: pasas al hoyo 2/);
  // Entrar a un hoyo que ya estaba completo no te saca de ahí.
  assert.equal(ver('1', 0), 0);
  app.ev('vS()');
  assert.equal(app.ev('scoreHole'), 0);
});

test('avance solo apagado en Ajustes: no se mueve', () => {
  montar({ start: 1 }, {});
  app.ev("vAjustes()");
  app.ev("const c=document.getElementById('ajAdv');c.checked=false;c.onchange({target:c})");
  assert.equal(app.ev('S.autoAdv'), false);
  anota('ana', 0, 5);
  ver('1', 0);
  anota('beto', 0, 4);
  app.ev('vS()');
  assert.equal(app.ev('scoreHole'), 0);
});

test('salida del 10: del 18 pasa al 1; en el último hoyo (el 9) se queda y avisa', () => {
  montar({ start: 10 }, {});
  anota('ana', 17, 5);
  ver('1', 17);
  anota('beto', 17, 5);
  app.ev('vS()');
  assert.equal(app.ev('scoreHole'), 0);
  // Todo completo salvo el 9: al completarlo no hay a dónde ir.
  app.ev("for(let h=0;h<18;h++){curRound().scores.ana[h]=4;if(h!==8)curRound().scores.beto[h]=4}");
  ver('1', 8);
  anota('beto', 8, 4);
  app.ev('vS()');
  assert.equal(app.ev('scoreHole'), 8);
  assert.match(avisos(), /ya están todos los hoyos/);
});

test('shotgun: el foursome que sale del 5 pasa del 18 al 1; en "Todos" no hay avance', () => {
  montar({ start: 1, shotgun: { 1: 1, 2: 5 } }, {});
  anota('caro', 17, 5);
  ver('2', 17);
  anota('dani', 17, 5);
  app.ev('vS()');
  assert.equal(app.ev('scoreHole'), 0);
  assert.deepEqual(app.json("playOrderOf('2').slice(0,3)"), [4, 5, 6]);
  // Con "Todos" cada foursome va en otro hoyo: no se mueve solo.
  anota('caro', 0, 5);
  app.ev("scoreGrp='';scoreHole=0;_advPrev='';vS()");
  anota('dani', 0, 5); anota('ana', 0, 5); anota('beto', 0, 5);
  app.ev('vS()');
  assert.equal(app.ev('scoreHole'), 0);
});

test('9 hoyos: el avance se queda dentro de la vuelta jugada', () => {
  montar({ start: 10, holes: 9 }, {});
  assert.deepEqual(app.json("playOrderOf('1')"), [9, 10, 11, 12, 13, 14, 15, 16, 17]);
  anota('ana', 17, 5);
  ver('1', 17);
  anota('beto', 17, 5);
  app.ev('vS()');
  assert.equal(app.ev('scoreHole'), 17, 'el 18 es el último de esa vuelta');
});

test('al guardar el último score que llevo, pasa al siguiente hoyo EN ORDEN (salida del 10: del 18 al 1)', () => {
  montar({ start: 10 }, {});
  app.ev('S.autoAdv=false'); // solo el avance al guardar, sin el avance solo
  ver('1', 17);
  for (const id of ['ana', 'beto']) {
    app.ev(`modalPid='${id}';vS();document.getElementById('scVal').value='5';document.getElementById('modalSave').click()`);
  }
  assert.deepEqual(app.json("[curRound().scores.ana[17],curRound().scores.beto[17]]"), [5, 5]);
  assert.equal(app.ev('scoreHole'), 0, 'antes se quedaba atorado en el 18');
  assert.equal(app.ev('modalPid'), null);
});

test('mapa de hoyos: cuadrícula con el estado del foursome; tocar un hoyo lleva a él', () => {
  montar({ start: 1 }, {});
  anota('ana', 0, 5); anota('beto', 0, 4); anota('ana', 1, 4);
  ver('1', 2);
  assert.equal(app.ev("document.querySelectorAll('.hmap').length"), 0, 'cerrado por omisión');
  app.ev("document.getElementById('mapGo').click()");
  const celdas = app.json("[...document.querySelectorAll('[data-mh]')].map(b=>({k:+b.dataset.mh,c:b.className,t:b.textContent}))");
  assert.equal(celdas.length, 18);
  assert.match(celdas[0].c, /done/);
  assert.match(celdas[1].c, /part/);
  assert.match(celdas[2].c, /cur/);
  assert.match(celdas[0].t, /sale/, 'marca el hoyo de salida');
  assert.equal(celdas[3].t, '4P' + BOSQUE_PAR[3]);
  assert.match(app.ev("document.querySelector('.hmap p').textContent"), /1 de 18 hoyos completos del foursome 1/);
  app.ev("document.querySelector('[data-mh=\"13\"]').click()");
  assert.equal(app.ev('scoreHole'), 13);
  assert.equal(app.ev("document.querySelectorAll('.hmap').length"), 0, 'se cierra al elegir');
  // En 9 hoyos solo salen los 9 que se juegan.
  montar({ start: 10, holes: 9 }, {});
  app.ev("_mapOpen=true");
  ver('1', 9);
  assert.equal(app.ev("document.querySelectorAll('[data-mh]').length"), 9);
});

test('al entrar a Scores abre en el hoyo actual del foursome (salida del 10 → el 10), nunca con la ventana abierta', () => {
  montar({ start: 10 }, {});
  // render() limpia la marca al salir de Scores (en la prueba no hay sesión: muestra el login).
  const entrar = g => { app.ev(`tab='a';render();tab='s';scoreGrp='${g}';vS()`); return app.ev('scoreHole'); };
  assert.equal(entrar('1'), 9, 'jugada vacía: el hoyo de salida');
  anota('ana', 9, 5);
  assert.equal(entrar('1'), 9, 'a Beto le falta el 10');
  anota('beto', 9, 5); anota('ana', 10, 4);
  assert.equal(entrar('1'), 10);
  assert.equal(entrar('2'), 9, 'el foursome 2 no ha empezado');
  // Navegar a mano no se pierde al redibujar.
  app.ev("scoreGrp='1';vS()"); // cambiar de foursome también lleva a su hoyo actual
  assert.equal(app.ev('scoreHole'), 10);
  app.ev("scoreHole=3;vS();vS()");
  assert.equal(app.ev('scoreHole'), 3);
  // Con la ventana de score abierta nunca se mueve.
  app.ev("tab='a';render();tab='s';modalPid='ana';scoreHole=5;vS()");
  assert.equal(app.ev('scoreHole'), 5);
  app.ev('modalPid=null');
  // Jugada nueva (se vacía): de vuelta al hoyo de salida.
  app.ev("scoreHole=15;vS();Object.keys(curRound().scores).forEach(k=>curRound().scores[k]=Array(18).fill(null));vS()");
  assert.equal(app.ev('scoreHole'), 9);
});

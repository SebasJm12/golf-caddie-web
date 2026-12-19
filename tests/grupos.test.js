// Golf Caddie: sin los grupos de Paco precargados y contador de rondas
// archivadas que también cuenta las cerradas en la nube.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');
const { cargarApp } = require('./cargar-app');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');
const PACO = ['Legos', 'LIV Golf', 'One Dígit'];

// Carga la app con un estado ya guardado en el celular (localStorage).
function appConGuardado(S) {
  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously',
    url: 'https://golf-caddie-web.test/',
    virtualConsole: new VirtualConsole(),
    pretendToBeVisual: true,
    beforeParse(w) { w.localStorage.setItem('golfbets.v3', JSON.stringify(S)); },
  });
  return expr => JSON.parse(dom.window.eval('JSON.stringify(' + expr + ')'));
}

test('celular nuevo: no aparecen los grupos de Paco', () => {
  const app = cargarApp();
  const nombres = JSON.parse(app.ev('JSON.stringify(Object.values(S.groups).map(g=>g.name))'));
  for (const n of PACO) assert.ok(!nombres.includes(n), `aparece ${n}`);
});

test('celular con los grupos de Paco guardados: se quitan los vacíos y se conservan los usados', () => {
  const vacio = (id, name, weekday) => ({ id, name, weekday, history: [], current: { scores: {} } });
  const S = {
    groups: {
      a: vacio('a', 'Legos', 'Jueves'),
      b: vacio('b', 'LIV Golf', 'Sábado'),
      c: { id: 'c', name: 'One Dígit', weekday: 'Domingo', history: [{ id: 'h1', date: '2026-12-01' }], current: { scores: {} } },
      d: vacio('d', 'Legos', ''), // grupo propio con el mismo nombre: no se toca
    },
  };
  const ev = appConGuardado(S);
  const quedan = ev('Object.keys(S.groups).sort()');
  assert.deepEqual(quedan, ['c', 'd']);
});

test('contador de archivadas: usa la nube cuando el celular no archivó', () => {
  const app = cargarApp();
  app.ev(`S.groups={g:{id:'g',name:'Prueba',history:[],current:freshRound(Object.keys(S.courses)[0])}};
    window.EDGE18=window.EDGE18||{};window.EDGE18._groupUuidOf=k=>k==='g'?'uuid-g':null;
    cloudClosed={'uuid-g':{n:2,last:'2026-12-19'}};`);
  assert.deepEqual(JSON.parse(app.ev("JSON.stringify(archCount(S.groups.g,'g'))")), { n: 2, last: '2026-12-19' });
  // El celular que archivó tiene el historial completo: manda el mayor.
  app.ev(`S.groups.g.history=[{date:'2026-12-01'},{date:'2026-12-08'},{date:'2026-12-15'}];`);
  assert.deepEqual(JSON.parse(app.ev("JSON.stringify(archCount(S.groups.g,'g'))")), { n: 3, last: '2026-12-15' });
});

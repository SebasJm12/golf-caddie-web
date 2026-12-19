// Carga index.html tal cual en jsdom (sin red, sin Supabase) y devuelve
// un helper para evaluar en el ámbito global del script de la app.
// No modifica ninguna lógica: las pruebas llaman a las mismas funciones
// (duelCalc, calcPoya, whsCourseHcp, ...) que usa la app en el navegador.
const fs = require('node:fs');
const path = require('node:path');
const { JSDOM, VirtualConsole } = require('jsdom');

const HTML = fs.readFileSync(path.join(__dirname, '..', 'index.html'), 'utf8');

function cargarApp() {
  const vc = new VirtualConsole(); // silencia la consola de la app
  const errores = [];
  vc.on('jsdomError', e => errores.push(e));
  const dom = new JSDOM(HTML, {
    runScripts: 'dangerously',
    url: 'https://golf-caddie-web.test/',
    virtualConsole: vc,
    pretendToBeVisual: true,
  });
  const w = dom.window;
  // eval indirecto: ve las declaraciones let/const de nivel superior (S, curRound, ...).
  const ev = src => w.eval(src);
  return { dom, w, ev, errores };
}

module.exports = { cargarApp };

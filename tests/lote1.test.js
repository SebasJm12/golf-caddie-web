// Lote 1 de la revisión UX (2026-12-30): cambios de presentación; los
// botones y sus ids siguen siendo los mismos.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp, aPar } = require('./escenario');

function app() {
  const players = [{ id: 'juan', name: 'Juan', hp: 0 }, { id: 'pedro', name: 'Pedro', hp: 0 }, { id: 'luis', name: 'Luis', hp: 0 }];
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.montar({ players, scores: Object.fromEntries(players.map(p => [p.id, aPar()])), cfg: { playInd: true } });
  a.ev("S.unlocked=true;NAV.cur=null;navZone='play';tab='h';window.EDGE18=Object.assign(window.EDGE18||{},{isAdmin:true});render()");
  return a;
}
const dentro = (a, sel) => a.ev(`(function(){const b=document.getElementById('archiveRound');return !!b&&!!b.closest('${sel}')})()`);

test('Archivar ronda: mientras la jugada sigue vive en Más opciones, no en el encabezado', () => {
  const a = app();
  assert.equal(a.ev("document.querySelectorAll('#archiveRound').length"), 1, 'un solo botón');
  assert.equal(dentro(a, '#gMore'), true);
  assert.equal(dentro(a, '.gb'), false);
});

test('Archivar ronda: cuando todos terminaron sale arriba', () => {
  const a = app();
  a.ev("finishPlayers(PL().map(p=>p.id))");
  assert.equal(a.ev("document.querySelectorAll('#archiveRound').length"), 1);
  assert.equal(dentro(a, '.gb'), true);
  assert.equal(dentro(a, '#gMore'), false);
});

test('el encabezado dice en palabras si estás en la jugada', () => {
  const a = app();
  assert.match(a.ev("document.querySelector('.gb .gn span').textContent"), /^(Ya estás|Aún no estás) en la jugada( · \d{1,2} [a-z]{3})?$/);
});

test('Tarjetas abre ya con un duelo elegido (antes: "Elige dos jugadores distintos")', () => {
  const a = app();
  a.ev("tcMode='ind';tcA='';tcB='';goTab('t','play')");
  const [x, y] = [a.ev('tcA'), a.ev('tcB')];
  assert.ok(x && y && x !== y);
  assert.equal(a.ev("document.getElementById('v').textContent.includes('Elige dos jugadores distintos')"), false);
  assert.equal(a.ev("document.getElementById('tcAsel').value"), x);
});

test('Tarjetas respeta el duelo que ya habías elegido', () => {
  const a = app();
  a.ev("tcMode='ind';tcA='luis';tcB='pedro';goTab('t','play')");
  assert.deepEqual([a.ev('tcA'), a.ev('tcB')], ['luis', 'pedro']);
});

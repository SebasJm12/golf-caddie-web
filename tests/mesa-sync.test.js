// Mesa de cada jugador entre celulares (bugs vistos 2026-12-22 en la E2E de
// yardas): 1) en Campo, regresar a un jugador a "Automática" no se quedaba
// (la nube le volvía a poner su mesa) y 2) un cambio de mesa hecho justo
// después de una bajada de la nube se perdía.
// Se usan las funciones reales de supabase.js (subida _writePlayingIdsOnce y
// bajada _mergeCloudRoundInto) con una nube falsa en memoria compartida por
// dos "celulares" (dos jsdom). El id local de Caro (sb:OTRO, de otro grupo)
// es distinto de su uuid en este grupo (UC), como pasa en la vida real.
const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const { nuevaApp } = require('./escenario');

const SUPA_SRC = fs.readFileSync(path.join(__dirname, '..', 'supabase.js'), 'utf8');
const CADDIE_SRC = fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8');
const G = 'G1', RID = 'R1';
const TEES = [{ id: 'ta', name: 'Azules', cr: 72.5, slope: 130 }, { id: 'tb', name: 'Blancas', cr: 70.1, slope: 125 }, { id: 'tr', name: 'Rojas', cr: 68, slope: 118 }];
const UUID_DE = { 'sb:XA': 'UA', 'sb:OTRO': 'UC' };
const LOCAL_DE = { UA: 'sb:XA', UC: 'sb:OTRO' };
const copia = o => JSON.parse(JSON.stringify(o));

function nubeNueva(cfg) { return { cfg: copia(cfg), v: 1 }; }
// Cliente de Supabase falso: solo lo que usan la lectura y la escritura del cfg de la jugada.
function cliente(nube) {
  return {
    from() {
      const q = {
        _upd: null,
        select() { return q; },
        eq() { return q; },
        update(v) { q._upd = v; return q; },
        maybeSingle: async () => ({ data: { cfg: copia(nube.cfg), updated_at: 't' + nube.v }, error: null }),
        then(res, rej) {
          if (q._upd) { nube.cfg = copia(q._upd.cfg); nube.v++; }
          return Promise.resolve({ data: [{ id: RID }], error: null }).then(res, rej);
        },
      };
      return q;
    },
  };
}

// Un celular: la app + supabase.js, con Ana y Caro en la jugada.
function celular(nube, { caroTeeName, teeMap } = {}) {
  const a = nuevaApp();
  a.w.localStorage.setItem('edge18.sbmap.v1', JSON.stringify({ players: { 'sb:XA': { [G]: 'UA' }, 'sb:OTRO': { [G]: 'UC' } } }));
  a.ev(SUPA_SRC);
  a.ev(CADDIE_SRC); // como en la app: Campo usa CADDIE (p. ej. la tarjeta de yardas)
  a.montar({
    players: [{ id: 'sb:XA', name: 'Ana', hp: 10, profile_id: 'yo' }, { id: 'sb:OTRO', name: 'Caro', hp: 20, ...(caroTeeName ? { teeName: caroTeeName } : {}) }],
    tees: copia(TEES),
    extra: { teeMap: copia(teeMap || {}), grpMap: { 'sb:XA': 1, 'sb:OTRO': 1 }, _sbRoundId: RID },
  });
  a.ev(`(function(){if(!document.getElementById('v')){const d=document.createElement('div');d.id='v';document.body.appendChild(d)}
    S.unlocked=true;navZone='play';})()`);
  const E = a.w.EDGE18;
  E.client = cliente(nube);
  const R = () => a.ev('curRound()');
  return {
    a,
    sube: () => E._writePlayingIdsOnce(R(), RID, G),
    baja: () => {
      const g = a.ev('S.groups[S.activeGroup]');
      const r = { id: RID, date: R().date, group_id: G, course_name: 'Prueba', cfg: copia(nube.cfg) };
      E._mergeCloudRoundInto(g, r, [], null, ['prueba'], u => LOCAL_DE[u] || null);
    },
    // Mesa con la que este celular calcula a Caro (nombre).
    mesaCaro: () => a.ev("(()=>{const R=curRound(),c=S.courses[R.activeCourse];const id=whsTeeIdFor(R,c,'sb:OTRO');return (c.tees.find(t=>t.id===id)||{}).name})()"),
    // Elegir en Campo la mesa de Caro como lo hace la persona ('' = Automática).
    eligeEnCampo: v => a.ev(`(()=>{tab='c';vC();const s=document.querySelector('[data-pt="sb:OTRO"]');s.value=${JSON.stringify(v)};s.onchange()})()`),
    seleccionCampo: () => a.ev(`(()=>{tab='c';vC();return document.querySelector('[data-pt="sb:OTRO"]').value})()`),
  };
}

test('Campo: el selector muestra la mesa que tiene el jugador (no siempre "Automática")', () => {
  const nube = nubeNueva({ playingIds: ['UA', 'UC'], teeMap: { UC: 'Azules' } });
  const ana = celular(nube, { teeMap: { 'sb:OTRO': 'Azules' } });
  assert.equal(ana.seleccionCampo(), 'ta');
  ana.eligeEnCampo('tr');
  assert.equal(ana.seleccionCampo(), 'tr');
  assert.equal(ana.mesaCaro(), 'Rojas');
});

test('"Automática" se queda: en el celular que la eligió y en los demás, aunque haya bajadas de la nube en medio', async () => {
  const nube = nubeNueva({ playingIds: ['UA', 'UC'], teeMap: { UC: 'Azules' } });
  const ana = celular(nube, { teeMap: { 'sb:OTRO': 'Azules' }, caroTeeName: 'Azules' });
  // Beto tiene a Caro con mesa habitual Azules guardada en SU celular.
  const beto = celular(nube, { teeMap: { 'sb:OTRO': 'Azules' }, caroTeeName: 'Azules' });
  for (const c of [ana, beto]) { await c.sube(); c.baja(); }
  assert.equal(ana.mesaCaro(), 'Azules');

  ana.eligeEnCampo('');            // Automática
  assert.equal(ana.mesaCaro(), 'Blancas');
  ana.baja();                      // llega una bajada antes de subir (Realtime)
  assert.equal(ana.mesaCaro(), 'Blancas', 'la bajada no debe regresar a Caro a Azules');
  await ana.sube();
  ana.baja();
  assert.equal(ana.mesaCaro(), 'Blancas');
  assert.equal(ana.seleccionCampo(), '');

  // Beto adopta la Automática aunque en su celular Caro tenga mesa habitual Azules,
  // y al subir no la vuelve a poner.
  beto.baja();
  assert.equal(beto.mesaCaro(), 'Blancas');
  await beto.sube();
  beto.baja();
  assert.equal(beto.mesaCaro(), 'Blancas');
  ana.baja();
  assert.equal(ana.mesaCaro(), 'Blancas');
});

test('un cambio de mesa justo antes de una bajada no se pierde y llega al otro celular', async () => {
  const nube = nubeNueva({ playingIds: ['UA', 'UC'], teeMap: { UC: 'Azules' } });
  const ana = celular(nube, { teeMap: { 'sb:OTRO': 'Azules' } });
  const beto = celular(nube, { teeMap: { 'sb:OTRO': 'Azules' } });
  // Lo último que hizo cada celular fue subir (como al abrir la app y sincronizar).
  for (const c of [ana, beto]) { c.baja(); await c.sube(); }

  ana.eligeEnCampo('tb');          // Caro a Blancas
  ana.baja();                      // bajada antes de subir: la nube aún dice Azules
  assert.equal(ana.mesaCaro(), 'Blancas', 'el cambio local no debe perderse');
  await ana.sube();
  assert.equal(nube.cfg.teeMap.UC, 'Blancas');
  beto.baja();
  assert.equal(beto.mesaCaro(), 'Blancas');
  await beto.sube();               // Beto no la regresa
  assert.equal(nube.cfg.teeMap.UC, 'Blancas');
});

test('lo último visto de la nube se guarda siempre con claves de la nube (uuid), también al bajar', async () => {
  const nube = nubeNueva({ playingIds: ['UA', 'UC'], teeMap: { UC: 'Azules' } });
  const ana = celular(nube, { teeMap: { 'sb:OTRO': 'Azules' } });
  await ana.sube();
  assert.deepEqual(copia(ana.a.ev('curRound()._sbFmt.teeMap')), { UC: 'Azules' });
  ana.baja();
  assert.deepEqual(copia(ana.a.ev('curRound()._sbFmt.teeMap')), { UC: 'Azules' });
});

test('oyes de la Poya cambiado en otro celular: el que no lo tocó lo adopta al bajar y no lo regresa', async () => {
  const nube = nubeNueva({ playingIds: ['UA', 'UC'], poyaHoyeses: { 2: 'UC' } });
  const ana = celular(nube), beto = celular(nube);
  for (const c of [ana, beto]) { c.a.ev("curRound().poyaHoyeses={2:'sb:OTRO'}"); c.baja(); await c.sube(); }
  ana.a.ev("curRound().poyaHoyeses[2]='sb:XA'"); // el oyes del 3 era de Ana, no de Caro
  await ana.sube();
  assert.equal(nube.cfg.poyaHoyeses[2], 'UA');
  beto.baja();
  assert.equal(beto.a.ev('curRound().poyaHoyeses[2]'), 'sb:XA');
  await beto.sube();
  assert.equal(nube.cfg.poyaHoyeses[2], 'UA');
});

// Catálogo de campos: qué se publica, qué se pregunta y que nunca se mueva
// un campo que ya usan. GolfCore y la base son de mentira (en memoria).
const test = require('node:test');
const assert = require('node:assert/strict');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const fs = require('node:fs');
const C = require('../campos.js');
const { nuevaApp, aPar, BOSQUE_PAR, BOSQUE_VENT } = require('./escenario');
const mod = f => import(pathToFileURL(path.join(__dirname, '..', 'supabase/functions/sync-campos', f)).href);
const copia = o => JSON.parse(JSON.stringify(o));

const PAR = [4, 4, 3, 5, 4, 4, 3, 4, 5, 4, 3, 4, 5, 4, 4, 3, 4, 5];
const VENT = [1, 3, 5, 7, 9, 11, 13, 15, 17, 2, 4, 6, 8, 10, 12, 14, 16, 18];
const hoyos = (par = PAR, vent = VENT, yds = 380) => par.map((p, i) => ({ position: i + 1, par: p, stroke_index: vent[i], yards: yds }));
const mesa = (name, gender, rating, slope, extra) => ({ name, gender, rating, slope, holes: hoyos(), ...extra });
const curso = (slug, name, region, lay = {}) => ({ slug, name, city: 'Ciudad', region, url: `https://www.golfcore.org/courses/${slug}/`, coverage: { scorecard: true }, status: 'open',
  layouts: [{ name: null, holes: hoyos(), tees: [mesa('Blue', 'M', 72.1, 128), mesa('White', 'M', 70.2, 124)], ...lay }] });

function mundo(cursos, { restantes = 100, courses = [] } = {}) {
  const m = { cursos, fuentes: [], courses: copia(courses), runs: {}, pedidos: [], restantes, version: {} };
  let n = 0;
  m.db = {
    async tomarCorrida(mes, ahora) { const r = m.runs[mes] ||= { requests: 0, regions_done: [], notes: [] }; if (r.locked_until && new Date(r.locked_until) > ahora) return null; r.locked_until = new Date(+ahora + 1e5).toISOString(); return copia(r); },
    async soltarCorrida(mes, c) { Object.assign(m.runs[mes], copia(c)); },
    fuentes: async () => copia(m.fuentes),
    guardarFuente: async (s, c) => { Object.assign(m.fuentes.find(x => x.slug === s), copia(c)); },
    async descubrir(l) { for (const c of l) if (!m.fuentes.some(s => s.slug === c.slug)) m.fuentes.push({ allowed: true, needs_fetch: c.has_card, status: c.has_card ? 'pendiente' : 'incompleto', proposals: [], dismissed: [], checked_month: null, scorecard_version: null, ...c }); },
    courses: async () => copia(m.courses).reverse(),
    insertarCourse: async c => { assert.ok(!m.courses.some(x => x.name === c.name), 'nombre repetido ' + c.name); m.courses.push({ id: 'id' + ++n, ...copia(c) }); },
    cambiarCourse: async (id, c) => { Object.assign(m.courses.find(x => x.id === id), copia(c)); },
  };
  m.gc = {
    restantes: async () => m.restantes,
    async get(ruta) {
      m.pedidos.push(ruta); m.restantes--;
      const u = new URL('http://x' + ruta);
      if (m.falla) return { status: m.falla, body: {} };
      if (u.pathname === '/courses') { const l = m.cursos; return { status: 200, body: { total: l.length, courses: l.map(({ layouts, ...r }) => r) } }; }
      if (u.pathname === '/courses/versions') return { status: 200, body: { versions: Object.fromEntries(u.searchParams.get('slugs').split(',').map(s => [s, { scorecard_version: m.version[s] || 'v1' }])) } };
      const c = m.cursos.find(x => '/courses/' + x.slug === u.pathname); return c ? { status: 200, body: copia(c) } : { status: 404, body: {} };
    },
  };
  return m;
}
const EL_BOSQUE = { id: 'eb', name: 'El Bosque', par: BOSQUE_PAR, vent: BOSQUE_VENT, active: true, source_slug: null };
async function hasta0(m, fecha, regiones = ['Jalisco']) {
  const { lote } = await mod('sincronizar.mjs');
  for (let i = 0; i < 40; i++) { const r = await lote(m.db, m.gc, new Date(fecha), regiones); if (!r.falta || r.error) return r; }
  assert.fail('no terminó');
}

test('normalizar: exige 18 hoyos, par y ventajas reales; no usa ratings ni yardas estimados', async () => {
  const { normalizar } = await mod('logica.mjs');
  const n = l => normalizar({ layouts: [l] });
  assert.equal(n({ holes: hoyos(), tees: [] }).opciones.length, 1);
  assert.match(n({ holes: hoyos().slice(0, 9) }).problemas[0], /18 hoyos/);
  assert.match(n({ holes: hoyos(PAR, Array(18).fill(1)) }).problemas[0], /ventajas/);
  assert.match(n({ holes: hoyos([null, ...PAR.slice(1)]) }).problemas[0], /par/);
  assert.match(normalizar({}).problemas[0], /tarjeta/);
  const t = n({ holes: hoyos(), tees: [mesa('Blue', 'M', 72, 130, { rating_estimated: true }), mesa('White', 'M', 70, 120, { yards_estimated: true }), mesa('Gold', 'M', 68, 118, { rating_estimated: true, yards_estimated: true })] }).opciones[0].tees;
  assert.deepEqual(t.map(x => [x.name, x.cr, x.slope, !!x.yds]), [['Azules', '', '', true], ['Blancas', 70, 120, false]]);
});

test('normalizar: una mesa por color; Rojas usa el rating de damas y las demás el de caballeros', async () => {
  const { normalizar } = await mod('logica.mjs');
  const t = normalizar({ layouts: [{ holes: hoyos(), tees: [mesa('White', 'F', 75, 135), mesa('White', 'M', 70, 120), mesa('Red', 'M', 66, 110), mesa('Red', 'F', 71, 122)] }] }).opciones[0].tees;
  assert.deepEqual(t.map(x => [x.name, x.cr]), [['Blancas', 70], ['Rojas', 71]]);
});

test('primer mes: publica lo completo, no toca los que ya estaban y pregunta por los parecidos', async () => {
  const m = mundo([
    curso('nuevo', 'Atlas Country Club', 'Jalisco'), curso('bosque', 'El Bosque Country Club', 'Jalisco'),
    curso('monarca', 'Altozano Golf Bosque Monarca', 'Jalisco'), curso('nueve', 'Nueve Hoyos Golf', 'Jalisco', { holes: hoyos().slice(0, 9), tees: [] }),
    { ...curso('sin', 'Sin Tarjeta', 'Jalisco'), coverage: { scorecard: false } }, { ...curso('cerrado', 'Cerrado', 'Jalisco'), status: 'closed' },
  ], { courses: [EL_BOSQUE] });
  const r = await hasta0(m, '2027-01-01T10:00:00Z');
  assert.equal(r.falta, 0);
  assert.deepEqual(Object.fromEntries(m.fuentes.map(s => [s.slug, s.status])), { nuevo: 'publicado', bosque: 'ya_cargado', monarca: 'revisar', nueve: 'incompleto', sin: 'incompleto' });
  assert.deepEqual(m.courses.map(c => c.name), ['El Bosque', 'Atlas Country Club']);
  assert.deepEqual(m.courses[0], EL_BOSQUE); // intacto, aunque GolfCore traiga otro par
  assert.match(m.fuentes.find(s => s.slug === 'bosque').note, /par distinto en hoyo/);
  assert.equal(m.pedidos.length, 1 + 1 + 4); // lista + versiones + 4 tarjetas; "sin" y "cerrado" no gastan
  await hasta0(m, '2027-01-01T10:02:00Z');
  assert.equal(m.pedidos.length, 6); // otra vuelta el mismo mes: cero consultas
});

test('mes siguiente: solo baja lo que cambió, y el cambio se propone sin tocar el campo publicado', async () => {
  const { aceptar } = await mod('logica.mjs');
  const m = mundo([curso('a', 'Atlas', 'Jalisco'), curso('b', 'Chapala', 'Jalisco')]);
  await hasta0(m, '2027-01-01T10:00:00Z');
  const antes = copia(m.courses), n = m.pedidos.length;
  const par2 = [5, ...PAR.slice(1)];
  m.cursos[0].layouts[0].holes = hoyos(par2); m.version.a = 'v2';
  await hasta0(m, '2027-02-01T10:00:00Z');
  assert.deepEqual(m.pedidos.slice(n).map(p => p.split('?')[0]), ['/courses', '/courses/versions', '/courses/a']);
  assert.deepEqual(m.courses, antes);
  const s = m.fuentes.find(x => x.slug === 'a');
  assert.equal(s.status, 'cambio');
  assert.equal(s.proposals[0].nota, 'par distinto en hoyo 1');
  const ac = aceptar(s, s.proposals[0], m.courses, 2027);
  assert.deepEqual(ac.jubilar, [antes.find(c => c.name === 'Atlas').id]);
  assert.equal(ac.insertar.name, 'Atlas (2027)');
  assert.deepEqual(ac.insertar.par, par2);
});

test('descartar un cambio: no lo vuelve a preguntar', async () => {
  const { firma, decidir, normalizar } = await mod('logica.mjs');
  const c = curso('a', 'Atlas', 'Jalisco'); const src = { slug: 'a', name: 'Atlas', dismissed: [] };
  const pub = { id: '1', active: true, ...decidir(src, normalizar(c), []).insertar[0] };
  c.layouts[0].tees[0].slope = 131;
  const p = decidir(src, normalizar(c), [pub]).propuestas[0];
  assert.match(p.nota, /ratings/);
  assert.equal(decidir({ ...src, dismissed: [firma(p)] }, normalizar(c), [pub]).propuestas.length, 0);
  // Solo yardas: no mueve dinero, se actualiza sola.
  const y = curso('a', 'Atlas', 'Jalisco'); y.layouts[0].tees.forEach(t => { t.holes = hoyos(PAR, VENT, 400); });
  const d = decidir(src, normalizar(y), [pub]);
  assert.equal(d.propuestas.length, 0); assert.equal(d.yardas.length, 1);
});

test('cupo: no pasa de 8 consultas por lote, respeta la reserva y sigue el mes siguiente', async () => {
  const { lote } = await mod('sincronizar.mjs');
  const l = Array.from({ length: 30 }, (_, i) => curso('c' + i, 'Campo' + i + 'x', 'Jalisco', { holes: hoyos(i < 18 ? PAR : [...PAR].reverse(), VENT.map((_, k) => VENT[(k + i) % 18])) }));
  const m = mundo(l, { restantes: 20 });
  const r1 = await lote(m.db, m.gc, new Date('2027-01-01T10:00:00Z'), ['Jalisco']);
  assert.equal(r1.usadas, 8); assert.equal(r1.error, null);
  let r = await hasta0(m, '2027-01-01T10:02:00Z');
  assert.match(r.error, /consultas gratis/); assert.equal(m.restantes, 5);
  assert.ok(r.falta > 0); assert.equal(m.runs['2027-01'].requests, 15);
  m.restantes = 100;
  r = await hasta0(m, '2027-02-01T10:00:00Z');
  assert.equal(r.falta, 0); assert.equal(m.courses.length, 30);
});

test('fallas: llave mala o GolfCore caído no pierden nada; dos lotes a la vez no se pisan', async () => {
  const { lote } = await mod('sincronizar.mjs');
  const m = mundo([curso('a', 'Atlas', 'Jalisco')]);
  m.falla = 401;
  const f = new Date('2027-01-01T10:00:00Z');
  assert.match((await lote(m.db, m.gc, f, ['Jalisco'])).error, /llave/);
  m.falla = 503;
  assert.match((await lote(m.db, m.gc, f, ['Jalisco'])).error, /503/);
  m.falla = null;
  const [x, y] = await Promise.all([lote(m.db, m.gc, f, ['Jalisco']), lote(m.db, m.gc, f, ['Jalisco'])]);
  assert.ok(x.ocupado !== y.ocupado);
  assert.equal(m.courses.length, 1);
  assert.equal(m.runs['2027-01'].last_error, null);
});

test('nombres: no repite el club cuando el recorrido se llama igual', async () => {
  const { nombreBase, normalizar } = await mod('logica.mjs');
  const n = (name, ruta) => nombreBase({ name }, { ruta });
  assert.equal(n('Alamo Country Club', 'Alamo Country Club'), 'Alamo Country Club');
  assert.equal(n('Atlas', ''), 'Atlas');
  assert.equal(n('La Hacienda', 'Lagos'), 'La Hacienda – Lagos');
  assert.equal(n('Santa Anita', 'Old Course'), 'Santa Anita – Old Course');
  assert.equal(normalizar({ layouts: [{ holes: hoyos(), tees: [mesa('White', 'M', 52.4219, 79)] }] }).opciones[0].tees[0].cr, 52.4);
});

test('misma tarjeta con otro nombre: se pregunta, no se publica', async () => {
  const { decidir, normalizar } = await mod('logica.mjs');
  const d = decidir({ slug: 'n', name: 'Club Norte', dismissed: [] }, normalizar(curso('n', 'Club Norte', 'Jalisco')), [{ id: '1', name: 'Campestre Sur', par: PAR, vent: VENT, active: true, source_slug: null }]);
  assert.equal(d.insertar.length, 0); assert.match(d.propuestas[0].nota, /misma tarjeta que «Campestre Sur»/);
});

test('estados: reconoce acentos, claves y nombres oficiales, y deja fuera los demás', async () => {
  const { estadoDe } = await mod('logica.mjs');
  const e = r => estadoDe({ region: r });
  for (const [r, x] of [['Queretaro', 'Querétaro'], ['MX-GUA', 'Guanajuato'], ['Gto.', 'Guanajuato'], ['S.L.P.', 'San Luis Potosí'], ['Michoacán de Ocampo', 'Michoacán'], ['JAL', 'Jalisco']]) assert.equal(e(r), x, r);
  for (const r of ['Nuevo León', '', null, 'Quintana Roo']) assert.equal(e(r), null);
  const m = mundo([curso('a', 'Atlas', 'JAL'), curso('b', 'Cancun', 'Quintana Roo')]);
  await hasta0(m, '2027-01-01T10:00:00Z');
  assert.deepEqual(m.fuentes.map(s => [s.slug, s.region]), [['a', 'Jalisco']]);
  assert.ok(m.runs['2027-01'].notes.some(n => /Quintana Roo 1/.test(n)));
});

test('slugDe: acepta el enlace o el nombre corto', async () => {
  const { slugDe } = await mod('logica.mjs');
  assert.equal(slugDe('https://www.golfcore.org/courses/pebble-beach/'), 'pebble-beach');
  assert.equal(slugDe('https://www.golfcore.app/courses/pebble-beach?ref=x'), 'pebble-beach');
  assert.equal(slugDe(' pebble-beach '), 'pebble-beach');
  for (const malo of ['', 'a b', '../x', null]) assert.equal(slugDe(malo), null);
});

const FILA = { id: 'u-nuevo', name: 'Atlas Prueba', par: PAR, vent: VENT, tees: [{ name: 'Blancas', cr: 70.2, slope: 124 }], city: 'Zapopan', region: 'Jalisco', active: true, source_slug: 'atlas', source_url: 'https://www.golfcore.org/courses/atlas/' };

test('app: agrega el campo nuevo y no mueve un campo capturado ni su dinero', () => {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'campos.js'), 'utf8'));
  a.montar({ players: [{ id: 'x', name: 'Ana', hp: 10 }, { id: 'y', name: 'Beto', hp: 18 }], scores: { x: aPar(), y: aPar({ 0: 6, 4: 5 }) }, tees: [{ id: 't', name: 'Blancas', cr: 70, slope: 120 }], cfg: {} });
  const calc = () => a.json(`[effHp(10,'x'),effHp(18,'y'),curCourse().par,curCourse().vent,curCourse().tees]`);
  const antes = calc();
  a.w.rows = null;
  a.ev(`var _r=${JSON.stringify([{ id: 'u-prueba', name: 'Prueba', par: PAR, vent: VENT, tees: [{ name: 'Azules', cr: 74, slope: 140 }], active: true, source_slug: null }, FILA])}`);
  assert.equal(a.ev('EDGE18_CAMPOS.applyCatalog(S.courses,_r)'), true);
  assert.deepEqual(calc(), antes);
  assert.equal(a.ev('S.courses.prueba.cloudId'), 'u-prueba');
  assert.deepEqual(a.json("S.courses['cat_u-nuevo'].par"), PAR);
  assert.equal(a.ev('EDGE18_CAMPOS.applyCatalog(S.courses,_r)'), false); // estable
});

test('app: un campo oculto deja de ofrecerse, salvo donde ya se está jugando', () => {
  const cs = {};
  C.applyCatalog(cs, [FILA, { ...FILA, id: 'u2', name: 'Otro' }]);
  C.applyCatalog(cs, [{ ...FILA, active: false }]);
  assert.deepEqual(C.visibles(cs).map(x => x[1].name), ['Otro']);
  assert.equal(C.visibles(cs, 'cat_u-nuevo').length, 2);
  assert.deepEqual(cs['cat_u-nuevo'].par, PAR); // el historial lo sigue teniendo
  const otro = {}; C.applyCatalog(otro, [{ ...FILA, active: false }]);
  assert.deepEqual(otro, {});
});

test('app: Campos, Campo y Handicaps se dibujan con el catálogo, con crédito y sin GPS', () => {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'caddie.js'), 'utf8'));
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'campos.js'), 'utf8'));
  a.montar({ players: [{ id: 'x', name: 'Ana', hp: 10 }], tees: [] });
  a.ev(`EDGE18_CAMPOS.applyCatalog(S.courses,[${JSON.stringify(FILA)}]);S.unlocked=true;curRound().activeCourse='cat_u-nuevo'`);
  a.ev("campWelcome=false;vCampos()");
  let h = a.ev("$('v').innerHTML");
  assert.match(h, /Atlas Prueba/); assert.match(h, /Zapopan/); assert.match(h, /golfcore\.org/); assert.doesNotMatch(h, /gpsFind/);
  a.ev("navZone='play';tab='c';render()"); h = a.ev("$('v').innerHTML");
  assert.match(h, /courses\/atlas/); assert.doesNotMatch(h, /gpsFind/);
  a.ev("hcCourse='cat_u-nuevo';tab='hc';render()"); assert.match(a.ev("$('v').innerHTML"), /Datos del campo/);
  assert.deepEqual(a.errores.map(String), []);
});

test('app: las mesas de la asociación mandan sobre las de GolfCore, pero conservan las yardas', () => {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'campos.js'), 'utf8'));
  const yds = Array(18).fill(390);
  a.ev(`EDGE18_CAMPOS.applyCatalog(S.courses,[${JSON.stringify({ ...FILA, name: 'Atlas Country Club', tees: [{ name: 'Azules', cr: 60, slope: 60, yds }] })}]);autoTees()`);
  const t = a.json("S.courses['cat_u-nuevo'].tees.filter(t=>teeKey(t.name)==='azules')");
  assert.equal(t.length, 1); assert.equal(t[0].src, 'GHAP'); assert.notEqual(t[0].cr, 60); assert.deepEqual(t[0].yds, yds);
});

test('app: un campo con salidas de la asociación no ofrece las de GolfCore, ni en un celular que ya las tenía', () => {
  const a = nuevaApp();
  a.ev(fs.readFileSync(path.join(__dirname, '..', 'campos.js'), 'utf8'));
  a.montar({ players: [{ id: 'x', name: 'Ana', hp: 10 }], tees: [] });
  const tee = (name, slope) => ({ name, cr: 74, slope });
  a.ev(`EDGE18_CAMPOS.applyCatalog(S.courses,[${JSON.stringify({ ...FILA, name: 'Campo de Golf Valle Imperial', tees: [tee('Negras', 144), tee('Azules', 137)] })},${JSON.stringify({ ...FILA, id: 'u-solo', name: 'Marina Prueba', tees: [tee('Negras', 144)] })}]);autoTees()`);
  const de = k => a.json(`S.courses['${k}'].tees.map(t=>[t.name,t.src])`);
  assert.deepEqual(de('cat_u-nuevo').map(t => t[0]), ['Azules', 'Blancas', 'Doradas', 'Rojas']);
  assert.ok(de('cat_u-nuevo').every(t => t[1] === 'GHAP'));
  assert.deepEqual(de('cat_u-solo'), [['Negras', 'GolfCore']]); // sin asociación se queda lo de GolfCore
  // Celular de antes: ya marcado, con Negras guardada y una salida puesta a mano.
  a.ev(`S.courses['cat_u-nuevo'].tees.push({id:'vieja',name:'Negras',cr:75.2,slope:144,adj:'',src:'GolfCore'},{id:'mia',name:'Verdes',cr:70,slope:110,adj:''});Object.assign(curRound(),{activeCourse:'cat_u-nuevo',teeId:'vieja'});autoTees()`);
  assert.deepEqual(de('cat_u-nuevo').map(t => t[0]), ['Azules', 'Blancas', 'Doradas', 'Rojas', 'Verdes']);
  assert.equal(a.ev("whsTeeOf(curRound(),null).name"), 'Blancas'); // la jugada no se queda sin salida
  a.ev(`S.courses['cat_u-nuevo'].tees.splice(0,1);autoTees()`);
  assert.equal(de('cat_u-nuevo').length, 4); // una salida borrada a mano no regresa
});

test('panel: escapa los textos que vienen de fuera', () => {
  const mal = '<img src=x onerror=alert(1)>"';
  const h = C.adminHtml([{ slug: 's', name: mal, city: mal, region: mal, allowed: true, status: 'cambio', note: mal, proposals: [{ ruta: mal, tipo: 'cambio', nota: mal }] }, { slug: 't', name: mal, allowed: false, status: 'publicado', note: mal, proposals: [] }], { requests: 1, last_error: mal });
  assert.doesNotMatch(h, /<img/);
  assert.match(C.credito({ srcUrl: 'javascript:alert(1)' }), /href="https:\/\/www\.golfcore\.org\/"/);
});

// Reglas del catálogo de campos (sin red ni base): las usa la Edge Function
// y las prueba tests/campos-catalogo.test.js.

export const REGIONES = ['Guanajuato', 'Aguascalientes', 'Querétaro', 'San Luis Potosí', 'Jalisco', 'Michoacán'];

const plano = (t) => String(t ?? '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase();
const CLAVES = { Guanajuato: ['gto', 'gua'], Aguascalientes: ['ags', 'agu'], 'Querétaro': ['qro', 'que', 'queretaro de arteaga'], 'San Luis Potosí': ['slp', 's l p'], Jalisco: ['jal'], 'Michoacán': ['mich', 'mic', 'michoacan de ocampo'] };
// Estado de la lista al que pertenece un campo, con o sin acentos o por clave.
export function estadoDe(c, regiones = REGIONES) {
  const r = plano(c.region).replace(/^mx-/, '').replace(/[^a-z]+/g, ' ').trim();
  return (r && regiones.find((x) => plano(x) === r || (CLAVES[x] || []).includes(r))) || null;
}
const VACIAS = new Set(['club', 'de', 'del', 'la', 'las', 'los', 'el', 'golf', 'country', 'campo', 'course', 'resort', 'spa', 'hotel', 'y', 'and', 'campestres']);
// Mismas palabras que dbTokens() de index.html.
export const palabras = (n) => [...new Set(plano(n).replace(/[^a-z0-9 ]+/g, ' ').split(/\s+/).filter((w) => w && !VACIAS.has(w)))].sort();
// Campos ya cargados cuyo nombre oficial es distinto (PRE_ALIAS de index.html).
const ALIAS = { 'El Campanario': ['Club Campestre El Campanario'], 'Campestre de San Luis Potosí': ['Club Campestre de San Luis'] };

export function parecido(nombre, campo) {
  const a = palabras(nombre);
  let cerca = false;
  for (const n of [campo, ...(ALIAS[campo] || [])]) {
    const b = palabras(n);
    if (!a.length || !b.length) continue;
    if (a.join(' ') === b.join(' ')) return 'igual';
    if (a.every((w) => b.includes(w)) || b.every((w) => a.includes(w))) cerca = true;
  }
  return cerca ? 'parecido' : null;
}

const COLOR = { black: 'Negras', blue: 'Azules', white: 'Blancas', gold: 'Doradas', yellow: 'Amarillas', silver: 'Plateadas', red: 'Rojas', green: 'Verdes',
  negras: 'Negras', negro: 'Negras', azules: 'Azules', azul: 'Azules', blancas: 'Blancas', blanco: 'Blancas', doradas: 'Doradas', dorado: 'Doradas', oro: 'Doradas',
  amarillas: 'Amarillas', plateadas: 'Plateadas', plata: 'Plateadas', rojas: 'Rojas', rojo: 'Rojas', verdes: 'Verdes' };
const nombreMesa = (n) => { const t = String(n ?? '').replace(/\(.*?\)/g, '').trim(); return COLOR[plano(t).replace(/ tees?$/, '')] || t.slice(0, 40) || 'Salida'; };
const entero = (v) => (v !== null && v !== '' && Number.isInteger(+v) ? +v : null);

const parOk = (a) => a.length === 18 && a.every((p) => p >= 3 && p <= 6);
const ventOk = (a) => a.length === 18 && [...a].sort((x, y) => x - y).every((v, i) => v === i + 1);
function hoyos18(holes) {
  if (!Array.isArray(holes) || holes.length !== 18) return null;
  const h = [...holes].sort((a, b) => a.position - b.position);
  return h.every((x, i) => +x.position === i + 1) ? h : null;
}

// Una mesa por color: Rojas toma el rating de damas; las demás, el de
// caballeros. Un rating o una yarda "estimated" no se usa: no se inventa nada.
function mesas(lay) {
  const por = new Map();
  for (const t of lay.tees || []) {
    const name = nombreMesa(t.name), cr = Math.round(+t.rating * 10) / 10, slope = entero(t.slope);
    const rated = !t.rating_estimated && cr >= 50 && cr <= 90 && slope >= 55 && slope <= 155;
    const h = t.yards_estimated ? null : hoyos18(t.holes);
    const yds = h ? h.map((x) => { const y = entero(x.yards); return y >= 30 && y <= 800 ? y : null; }) : null;
    const conYds = !!yds && yds.some((y) => y);
    if (!rated && !conYds) continue;
    const quiere = name === 'Rojas' ? 'F' : 'M';
    const orden = (rated ? 10 : 0) + (t.gender === quiere ? 2 : t.gender ? 0 : 1);
    const m = { name, cr: rated ? cr : '', slope: rated ? slope : '' };
    if (conYds) m.yds = yds;
    const key = plano(name), prev = por.get(key);
    if (!prev || orden > prev.orden) por.set(key, { orden, m });
  }
  return [...por.values()].map((x) => x.m);
}

// Detalle de GolfCore -> recorridos publicables + por qué no los demás.
export function normalizar(det) {
  const opciones = [], problemas = [], usados = new Set();
  const lays = det?.layouts || [];
  lays.forEach((lay, i) => {
    let ruta = String(lay.name ?? '').trim();
    if (usados.has(ruta)) ruta = (ruta || 'Recorrido') + ' ' + (i + 1);
    usados.add(ruta);
    const de = ruta ? ruta + ': ' : '';
    const fuentes = [lay.holes, ...(lay.tees || []).map((t) => t.holes)].map(hoyos18).filter(Boolean);
    if (!fuentes.length) { problemas.push(de + 'no trae los 18 hoyos'); return; }
    const par = fuentes.map((h) => h.map((x) => entero(x.par))).find(parOk);
    const vent = fuentes.map((h) => h.map((x) => entero(x.stroke_index))).find(ventOk);
    if (!par) problemas.push(de + 'le falta el par de algún hoyo');
    if (!vent) problemas.push(de + 'le faltan las ventajas');
    if (par && vent) opciones.push({ ruta, par, vent, tees: mesas(lay) });
  });
  if (!lays.length) problemas.push('no trae tarjeta');
  return { opciones, problemas };
}

// Lo que mueve dinero: par, ventajas y ratings (las yardas no).
export const firma = (o) => JSON.stringify([o.par, o.vent, (o.tees || []).filter((t) => t.cr !== '' && t.cr != null).map((t) => [plano(t.name), +t.cr, +t.slope]).sort()]);
const mismasMesas = (a, b) => JSON.stringify(a || []) === JSON.stringify(b || []);

export function diferencias(a, b) {
  const h = (x, y) => x.map((v, i) => (v !== y[i] ? i + 1 : 0)).filter(Boolean);
  const p = h(a.par, b.par), v = h(a.vent, b.vent), out = [];
  if (p.length) out.push('par distinto en hoyo ' + p.join(', '));
  if (v.length) out.push('ventaja distinta en hoyo ' + v.join(', '));
  return out.join('; ');
}

// GolfCore suele repetir el nombre del club en el recorrido: solo se agrega si dice algo nuevo.
export const nombreBase = (src, o) => {
  const club = palabras(src.name), nuevo = palabras(o.ruta).some((w) => !club.includes(w));
  return (nuevo ? src.name + ' – ' + o.ruta : src.name).slice(0, 120);
};
export function nombreLibre(base, src, courses, anio) {
  const tomados = new Set(courses.map((c) => plano(c.name)));
  const op = [anio ? `${base} (${anio})` : base];
  if (!anio && src.city) op.push(`${base} (${src.city})`);
  for (let i = 2; i < 50; i++) op.push(`${op[0]} ${i}`);
  return op.find((n) => !tomados.has(plano(n)));
}

/**
 * Qué hacer con un campo recién bajado. No toca nada: devuelve
 * { insertar: [course], yardas: [{id, tees}], propuestas, status, note }.
 */
export function decidir(src, { opciones, problemas }, courses) {
  const insertar = [], yardas = [], propuestas = [], notas = [...problemas];
  let cargado = 0, vivo = 0;
  const todos = [...courses];
  for (const o of opciones) {
    const versiones = courses.filter((c) => c.source_slug === src.slug && (c.source_layout ?? '') === o.ruta);
    const actual = versiones.find((c) => c.active);
    if (actual) {
      vivo++;
      if (firma(actual) === firma(o)) { if (!mismasMesas(actual.tees, o.tees)) yardas.push({ id: actual.id, tees: o.tees }); continue; }
      if ((src.dismissed || []).includes(firma(o))) continue;
      propuestas.push({ tipo: 'cambio', ...o, nota: diferencias(actual, o) || 'cambiaron los ratings de las salidas' });
      continue;
    }
    if (versiones.length) continue; // se ocultó a propósito
    const propios = courses.filter((c) => !c.source_slug);
    const igual = propios.find((c) => parecido(src.name, c.name) === 'igual');
    if (igual) {
      cargado++;
      const d = diferencias(igual, o);
      if (d) notas.push(`ya estaba como «${igual.name}» y no se tocó, pero GolfCore trae ${d}`);
      continue;
    }
    const gemelo = todos.find((c) => c.active && !diferencias(c, o)); // misma tarjeta con otro nombre
    const cerca = gemelo || propios.find((c) => parecido(src.name, c.name));
    if (cerca && !(src.dismissed || []).includes(firma(o))) { propuestas.push({ tipo: 'parecido', ...o, nota: gemelo ? `trae la misma tarjeta que «${gemelo.name}»` : `se parece a «${cerca.name}», que ya está cargado` }); continue; }
    if (cerca) continue;
    const c = fila(src, o, nombreLibre(nombreBase(src, o), src, todos));
    insertar.push(c); todos.push(c);
  }
  const status = propuestas.length ? (propuestas.some((p) => p.tipo === 'cambio') ? 'cambio' : 'revisar')
    : insertar.length || vivo ? 'publicado' : cargado ? 'ya_cargado' : 'incompleto';
  return { insertar, yardas, propuestas, status, note: notas.join('. ') || null };
}

export const fila = (src, o, name) => ({ name, par: o.par, vent: o.vent, tees: o.tees, holes: 18, city: src.city ?? null, region: src.region ?? null,
  active: true, source_slug: src.slug, source_layout: o.ruta, source_url: src.url ?? null });

// El admin acepta una propuesta: siempre es una fila nueva; un cambio jubila
// la versión anterior sin modificarla.
export function aceptar(src, prop, courses, anio) {
  const jubilar = courses.filter((c) => c.active && c.source_slug === src.slug && (c.source_layout ?? '') === prop.ruta).map((c) => c.id);
  return { jubilar, insertar: fila(src, prop, nombreLibre(nombreBase(src, prop), src, courses, prop.tipo === 'cambio' ? anio : null)) };
}

export function slugDe(texto) {
  const t = String(texto ?? '').trim().toLowerCase();
  const m = t.match(/\/courses\/([a-z0-9-]{1,120})/) || t.match(/^([a-z0-9-]{1,120})$/);
  return m ? m[1] : null;
}

// Un lote de la sincronización mensual. db y gc llegan de fuera (index.ts en
// producción; memoria en las pruebas).
//   gc.get(ruta) -> { status, body }; gc.restantes() -> número (no gasta)
import { REGIONES, normalizar, decidir } from './logica.mjs';

export const POR_LOTE = 8;  // GolfCore Free: 10 por minuto
export const RESERVA = 5;   // consultas del mes que no se tocan

class Alto extends Error {}

export async function lote(db, gc, ahora = new Date(), regiones = REGIONES) {
  const mes = ahora.toISOString().slice(0, 7);
  const run = await db.tomarCorrida(mes, ahora);
  if (!run) return { ocupado: true };
  const cambios = { requests: run.requests, regions_done: [...run.regions_done], notes: [...run.notes], last_error: null };
  let usadas = 0, falta = null;
  try {
    let quedan = Math.min(POR_LOTE, (await gc.restantes()) - RESERVA);
    const sinCupo = quedan <= 0;
    const pide = async (ruta) => {
      if (quedan <= 0) throw new Alto(sinCupo ? 'Se acabaron las consultas gratis de este mes.' : '');
      quedan--; usadas++;
      const r = await gc.get(ruta);
      if (r.status === 200 || r.status === 404) return r;
      throw new Alto(r.status === 401 || r.status === 403 ? 'GolfCore no aceptó la llave.' : r.status === 429 ? 'GolfCore pidió esperar.' : 'GolfCore respondió ' + r.status + '.');
    };

    // 1) Qué campos hay en cada estado.
    for (const reg of regiones) {
      if (cambios.regions_done.includes(reg)) continue;
      const vistos = [];
      for (let off = 0; ;) {
        const { status, body } = await pide(`/courses?country=mx&region=${encodeURIComponent(reg)}&limit=200&offset=${off}`);
        if (status !== 200) throw new Alto('GolfCore no encontró la lista de ' + reg + '.');
        const l = body.courses || [];
        vistos.push(...l); off += l.length;
        if (!l.length || off >= (body.total ?? 0)) break;
      }
      await db.descubrir(vistos.filter((c) => c.status !== 'closed').map((c) => ({
        slug: c.slug, name: c.name, city: c.city ?? null, region: c.region ?? reg, url: c.url ?? null, has_card: !!c.coverage?.scorecard })));
      cambios.regions_done.push(reg);
      cambios.notes = cambios.notes.filter((n) => !n.startsWith(reg + ':')).concat(`${reg}: ${vistos.length} campos en GolfCore`);
    }

    // 2) Cuáles cambiaron desde la última vez (50 por consulta).
    for (;;) {
      const g = (await db.fuentes()).filter((s) => s.allowed && s.has_card && s.checked_month !== mes).slice(0, 50);
      if (!g.length) break;
      const { body } = await pide('/courses/versions?slugs=' + g.map((s) => s.slug).join(','));
      for (const s of g) {
        const v = body?.versions?.[s.slug]?.scorecard_version ?? null;
        await db.guardarFuente(s.slug, { checked_month: mes, seen_version: v, needs_fetch: s.needs_fetch || (v !== null && v !== s.scorecard_version) });
      }
    }

    // 3) Bajar solo los nuevos y los que cambiaron.
    for (const s of (await db.fuentes()).filter((x) => x.allowed && x.has_card && x.needs_fetch)) {
      const { status, body } = await pide('/courses/' + s.slug);
      if (status === 404) { await db.guardarFuente(s.slug, { needs_fetch: false, status: 'incompleto', note: 'GolfCore ya no tiene este campo' }); continue; }
      const src = { ...s, name: body.name || s.name, city: body.city ?? s.city, region: body.region ?? s.region, url: body.url ?? s.url };
      const d = decidir(src, normalizar(body), await db.courses());
      for (const c of d.insertar) await db.insertarCourse(c);
      for (const y of d.yardas) await db.cambiarCourse(y.id, { tees: y.tees });
      await db.guardarFuente(s.slug, { name: src.name, city: src.city, region: src.region, url: src.url, needs_fetch: false,
        scorecard_version: s.seen_version, fetched_at: ahora.toISOString(), status: d.status, note: d.note, proposals: d.propuestas });
    }
  } catch (e) {
    if (!(e instanceof Alto)) cambios.last_error = 'Error interno: ' + String(e?.message ?? e).slice(0, 200);
    else if (e.message) cambios.last_error = e.message;
  }
  const fs = await db.fuentes();
  falta = regiones.length - cambios.regions_done.length + fs.filter((s) => s.allowed && s.has_card && (s.needs_fetch || s.checked_month !== mes)).length;
  cambios.requests += usadas;
  await db.soltarCorrida(mes, { ...cambios, locked_until: null, finished_at: falta ? null : run.finished_at || ahora.toISOString(), updated_at: new Date().toISOString() });
  return { falta, usadas, error: cambios.last_error };
}

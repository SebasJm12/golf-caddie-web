// Golf Caddie (web) — Edge Function sync-campos.
// Llena el catálogo de campos con GolfCore una vez al mes. La llaman:
//   * el reloj de la base (x-sync-key, guardada en Vault), y
//   * el admin desde su panel (su sesión): sincronizar, permitir, aceptar,
//     descartar y agregar.
// Secreto: GOLFCORE_KEY (Supabase › Edge Functions › Secrets).
import { createClient } from "npm:@supabase/supabase-js@2";
import { lote } from "./sincronizar.mjs";
import { aceptar, firma, slugDe } from "./logica.mjs";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { ...CORS, "Content-Type": "application/json" } });
// deno-lint-ignore no-explicit-any
type Fila = Record<string, any>;

const sb = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
  auth: { persistSession: false, autoRefreshToken: false },
});
// deno-lint-ignore no-explicit-any
const ok = async (q: PromiseLike<{ data: any; error: { message: string } | null }>) => {
  const { data, error } = await q;
  if (error) throw new Error(error.message);
  return data;
};

const db = {
  async tomarCorrida(mes: string, ahora: Date) {
    await ok(sb.from("course_sync_runs").upsert({ month: mes }, { onConflict: "month", ignoreDuplicates: true }));
    const filas = await ok(sb.from("course_sync_runs").update({ locked_until: new Date(ahora.getTime() + 150000).toISOString() })
      .eq("month", mes).or(`locked_until.is.null,locked_until.lt."${ahora.toISOString()}"`).select());
    return filas[0] ?? null;
  },
  soltarCorrida: (mes: string, c: Fila) => ok(sb.from("course_sync_runs").update(c).eq("month", mes)),
  fuentes: (): Promise<Fila[]> => ok(sb.from("course_sources").select("*").order("slug")),
  guardarFuente: (slug: string, c: Fila) => ok(sb.from("course_sources").update(c).eq("slug", slug)),
  async descubrir(l: Fila[]) {
    const ya = new Map((await db.fuentes()).map((s) => [s.slug, s]));
    const nuevos = [];
    for (const c of l) {
      const s = ya.get(c.slug);
      if (!s) {
        nuevos.push({ ...c, needs_fetch: c.has_card, status: c.has_card ? "pendiente" : "incompleto", note: c.has_card ? null : "GolfCore no tiene su tarjeta" });
      } else if (!s.has_card && c.has_card) await db.guardarFuente(c.slug, { has_card: true, needs_fetch: true, status: "pendiente", note: null });
    }
    if (nuevos.length) await ok(sb.from("course_sources").upsert(nuevos, { onConflict: "slug", ignoreDuplicates: true }));
  },
  courses: (): Promise<Fila[]> => ok(sb.from("courses").select("id,name,par,vent,tees,active,source_slug,source_layout,created_at").order("created_at", { ascending: false })),
  insertarCourse: (c: Fila) => ok(sb.from("courses").insert(c)),
  cambiarCourse: (id: string, c: Fila) => ok(sb.from("courses").update(c).eq("id", id)),
};

const BASE = Deno.env.get("GOLFCORE_BASE") || "https://api.golfcore.org/v1";
const pedir = (ruta: string) =>
  fetch(BASE + ruta, { headers: { accept: "application/json", authorization: "Bearer " + Deno.env.get("GOLFCORE_KEY") }, signal: AbortSignal.timeout(12000) });
const gc = {
  async get(ruta: string) {
    try { const r = await pedir(ruta); return { status: r.status, body: await r.json().catch(() => ({})) }; }
    catch { return { status: 502, body: {} }; }
  },
  async restantes() {
    const r = await pedir("/usage");
    if (r.status === 401 || r.status === 403) throw new Error("GolfCore no aceptó la llave.");
    if (!r.ok) throw new Error("GolfCore respondió " + r.status + " al revisar el cupo.");
    const u = await r.json();
    // Con tarjeta registrada GolfCore cobraría lo que pase del plan: el tope
    // es siempre lo incluido, nunca lo que permita la cuenta.
    return Number.isFinite(u.included) ? Math.max(0, u.included - u.consumed) : Number(u.remaining) || 0;
  },
};

async function esAdmin(req: Request) {
  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return false;
  const { data } = await sb.auth.getUser(token);
  if (!data?.user) return false;
  const { data: me } = await sb.from("profiles").select("role, status").eq("id", data.user.id).maybeSingle();
  return me?.role === "admin" && me?.status === "approved";
}

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply(405, { error: "Método no permitido." });
  const body: Fila = await req.json().catch(() => ({}));
  const accion = body.accion || "sincronizar";
  try {
    const clave = req.headers.get("x-sync-key");
    const reloj = !!clave && (await ok(sb.rpc("course_sync_key_ok", { p_key: clave }))) === true;
    if (!(reloj && accion === "sincronizar") && !(await esAdmin(req))) return reply(403, { error: "Solo el administrador puede hacer esto." });

    if (accion === "sincronizar") {
      if (!Deno.env.get("GOLFCORE_KEY")) return reply(503, { error: "Falta la llave de GolfCore (GOLFCORE_KEY) en Supabase." });
      return reply(200, await lote(db, gc));
    }
    const slug = slugDe(body.slug);
    if (!slug) return reply(400, { error: "Escribe el enlace o el nombre corto del campo en GolfCore." });
    const src = (await db.fuentes()).find((s) => s.slug === slug);

    if (accion === "agregar") {
      if (src) await db.guardarFuente(slug, { allowed: true, has_card: true, needs_fetch: true });
      else await ok(sb.from("course_sources").insert({ slug, name: slug }));
      return reply(200, { ok: true });
    }
    if (!src) return reply(404, { error: "Ese campo no está en la lista." });
    const suyos = (await db.courses()).filter((c) => c.source_slug === slug); // más nuevo primero

    if (accion === "permitir") {
      const si = body.si === true;
      if (!si) for (const c of suyos.filter((c) => c.active)) await db.cambiarCourse(c.id, { active: false });
      else {
        const vistos = new Set(suyos.filter((c) => c.active).map((c) => c.source_layout));
        for (const c of suyos) if (!vistos.has(c.source_layout)) { vistos.add(c.source_layout); await db.cambiarCourse(c.id, { active: true }); }
      }
      await db.guardarFuente(slug, { allowed: si });
      return reply(200, { ok: true });
    }
    const prop = src.proposals.find((p: Fila) => p.ruta === (body.ruta ?? ""));
    if (!prop || (accion !== "aceptar" && accion !== "descartar")) return reply(400, { error: "Esa propuesta ya no existe. Recarga la lista." });
    if (accion === "aceptar") {
      const r = aceptar(src, prop, await db.courses(), new Date().getFullYear());
      for (const id of r.jubilar) await db.cambiarCourse(id, { active: false });
      try { await db.insertarCourse(r.insertar); }
      catch (e) { for (const id of r.jubilar) await db.cambiarCourse(id, { active: true }); throw e; }
    }
    const resto = src.proposals.filter((p: Fila) => p !== prop);
    const vivos = accion === "aceptar" || suyos.some((c) => c.active);
    await db.guardarFuente(slug, {
      proposals: resto,
      status: resto.length ? src.status : vivos ? "publicado" : "ya_cargado",
      ...(accion === "descartar" ? { dismissed: [...src.dismissed, firma(prop)] } : {}),
    });
    return reply(200, { ok: true });
  } catch (e) {
    console.error("sync-campos", accion, e);
    return reply(500, { error: "No se pudo: " + ((e as Error).message || "error interno") });
  }
});

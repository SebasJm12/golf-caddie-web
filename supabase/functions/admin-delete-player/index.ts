// Golf Caddie (web) — Edge Function admin-delete-player.
// Reescrita a partir de la descripción de 18 EDGE (su código no vino en la entrega):
// el admin elimina a un jugador registrado: sus filas de players (y en cascada
// sus scores y resultados), la auditoría sobre él y su usuario de Auth.
// Nunca elimina a un admin. Verifica en código el JWT de quien llama.
import { createClient } from "npm:@supabase/supabase-js@2";

const CORS = {
  "Access-Control-Allow-Origin": "*",
  "Access-Control-Allow-Headers": "authorization, apikey, content-type, x-client-info",
  "Access-Control-Allow-Methods": "POST, OPTIONS",
};
const reply = (status: number, body: unknown) =>
  new Response(typeof body === "string" ? body : JSON.stringify(body), {
    status,
    headers: { ...CORS, "Content-Type": typeof body === "string" ? "text/plain; charset=utf-8" : "application/json" },
  });

Deno.serve(async (req) => {
  if (req.method === "OPTIONS") return new Response("ok", { headers: CORS });
  if (req.method !== "POST") return reply(405, "Método no permitido.");

  const token = (req.headers.get("Authorization") || "").replace(/^Bearer\s+/i, "");
  if (!token) return reply(401, "Sin sesión.");

  const admin = createClient(Deno.env.get("SUPABASE_URL")!, Deno.env.get("SUPABASE_SERVICE_ROLE_KEY")!, {
    auth: { persistSession: false, autoRefreshToken: false },
  });

  // 1) ¿Quién llama? Debe ser admin aprobado.
  const { data: who, error: whoErr } = await admin.auth.getUser(token);
  if (whoErr || !who?.user) return reply(401, "Sesión inválida. Vuelve a entrar.");
  const { data: me } = await admin.from("profiles").select("id, role, status").eq("id", who.user.id).maybeSingle();
  if (!me || me.role !== "admin" || me.status !== "approved") return reply(403, "Solo el administrador puede eliminar jugadores.");

  // 2) ¿A quién? Nunca a sí mismo ni a otro admin.
  let body: { profile_id?: string } = {};
  try { body = await req.json(); } catch { return reply(400, "Cuerpo inválido."); }
  const target = body.profile_id;
  if (!target || !/^[0-9a-f-]{36}$/i.test(target)) return reply(400, "Falta profile_id.");
  if (target === me.id) return reply(400, "No puedes eliminarte a ti mismo.");
  const { data: tp } = await admin.from("profiles").select("id, role").eq("id", target).maybeSingle();
  if (!tp) return reply(404, "Jugador no encontrado.");
  if (tp.role === "admin") return reply(400, "No se puede eliminar a un administrador.");

  // 3) Borrar. Las referencias sin cascada se sueltan primero para que el
  //    borrado del usuario de Auth (que tumba profiles en cascada) no falle.
  const steps: Array<[string, () => PromiseLike<{ error: unknown }>]> = [
    ["players", () => admin.from("players").delete().eq("profile_id", target)],
    ["admin_actions", () => admin.from("admin_actions").delete().or(`target_profile_id.eq.${target},admin_id.eq.${target}`)],
    ["hole_scores.recorder", () => admin.from("hole_scores").update({ recorder_profile_id: null }).eq("recorder_profile_id", target)],
    ["round_bets.created_by", () => admin.from("round_bets").update({ created_by: null }).eq("created_by", target)],
    ["rounds.created_by", () => admin.from("rounds").update({ created_by: null }).eq("created_by", target)],
    ["groups.created_by", () => admin.from("groups").update({ created_by: null }).eq("created_by", target)],
    ["profiles.approved_by", () => admin.from("profiles").update({ approved_by: null }).eq("approved_by", target)],
  ];
  for (const [name, run] of steps) {
    const { error } = await run();
    if (error) return reply(500, `No se pudo eliminar (${name}): ${(error as { message?: string }).message ?? error}`);
  }
  const { error: delErr } = await admin.auth.admin.deleteUser(target);
  if (delErr) return reply(500, "No se pudo eliminar el usuario: " + delErr.message);

  return reply(200, { ok: true, profile_id: target });
});

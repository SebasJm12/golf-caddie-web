-- Catálogo de campos que se llena solo una vez al mes desde GolfCore.
-- Solo AGREGA: no borra ni cambia nada de lo que ya existe.
--
--  * courses         = lo que ven los jugadores. El par y las ventajas de un
--    campo publicado nunca se modifican (moverían apuestas e historial): si
--    GolfCore trae otros y el admin los acepta, se publica una versión nueva
--    y la anterior queda active = false.
--  * course_sources  = lo que hay en GolfCore para los estados elegidos y qué
--    se hizo con cada campo. Solo lo lee el admin.
--  * course_sync_runs = una fila por mes: avance, consultas usadas y errores.
-- Escribe la Edge Function sync-campos (service_role).

create extension if not exists pg_cron;
create extension if not exists pg_net;

alter table public.courses
  add column if not exists tees jsonb,
  add column if not exists city text,
  add column if not exists region text,
  add column if not exists active boolean not null default true,
  add column if not exists source_slug text,
  add column if not exists source_layout text,
  add column if not exists source_url text;
alter table public.courses
  add constraint courses_tees_check check (tees is null or jsonb_typeof(tees) = 'array');
-- Una sola versión activa por recorrido.
create unique index if not exists courses_source_active_key
  on public.courses (source_slug, source_layout) where active and source_slug is not null;

create table if not exists public.course_sources (
  slug text primary key check (slug ~ '^[a-z0-9-]{1,120}$'),
  name text not null,
  city text,
  region text,
  url text,
  allowed boolean not null default true,
  has_card boolean not null default true,
  status text not null default 'pendiente'
    check (status in ('pendiente', 'publicado', 'ya_cargado', 'incompleto', 'revisar', 'cambio')),
  note text,
  needs_fetch boolean not null default true,
  checked_month text,
  seen_version text,
  scorecard_version text,
  proposals jsonb not null default '[]'::jsonb,
  dismissed jsonb not null default '[]'::jsonb,
  fetched_at timestamptz,
  created_at timestamptz not null default now()
);

create table if not exists public.course_sync_runs (
  month text primary key check (month ~ '^\d{4}-\d{2}$'),
  regions_done jsonb not null default '[]'::jsonb,
  requests int not null default 0,
  notes jsonb not null default '[]'::jsonb,
  last_error text,
  locked_until timestamptz,
  finished_at timestamptz,
  updated_at timestamptz not null default now()
);

alter table public.course_sources enable row level security;
alter table public.course_sync_runs enable row level security;
create policy course_sources_admin_read on public.course_sources for select to authenticated using (public.is_admin());
create policy course_sync_runs_admin_read on public.course_sync_runs for select to authenticated using (public.is_admin());
revoke all on public.course_sources, public.course_sync_runs from anon, authenticated;
grant select on public.course_sources, public.course_sync_runs to authenticated;
grant all on public.course_sources, public.course_sync_runs to service_role;

-- Clave entre el reloj de la base y la función. Se genera aquí, vive en Vault
-- y no se escribe en ningún archivo.
do $$ begin
  if not exists (select 1 from vault.secrets where name = 'course_sync_key') then
    perform vault.create_secret(encode(extensions.gen_random_bytes(32), 'hex'), 'course_sync_key', 'Reloj -> sync-campos');
  end if;
end $$;

create or replace function public.course_sync_key_ok(p_key text)
returns boolean language sql stable security definer set search_path to '' as $$
  select coalesce(length(p_key) = 64 and exists (
    select 1 from vault.decrypted_secrets where name = 'course_sync_key' and decrypted_secret = p_key), false)
$$;
revoke all on function public.course_sync_key_ok(text) from public, anon, authenticated;
grant execute on function public.course_sync_key_ok(text) to service_role;

-- Un paso del reloj. Sin 'course_sync_url' en Vault no hace nada: así una base
-- local nunca llama a producción. Se da de alta una vez al publicar.
create or replace function public.course_sync_tick()
returns void language plpgsql security definer set search_path to '' as $$
declare v_url text; v_key text;
begin
  select decrypted_secret into v_url from vault.decrypted_secrets where name = 'course_sync_url';
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'course_sync_key';
  if v_url is null or v_key is null then return; end if;
  perform net.http_post(url := v_url, body := '{"accion":"sincronizar"}'::jsonb,
    headers := jsonb_build_object('Content-Type', 'application/json', 'x-sync-key', v_key),
    timeout_milliseconds := 120000);
end $$;
revoke all on function public.course_sync_tick() from public, anon, authenticated;

-- Día 1 de cada mes, 10:00 a 10:58 UTC (4 am en León), un lote cada 2 minutos.
-- GolfCore permite 10 consultas por minuto; cada lote usa 8 como mucho y, si
-- ya no falta nada, no gasta ninguna.
select cron.schedule('campos-mensual', '*/2 10 1 * *', 'select public.course_sync_tick()');

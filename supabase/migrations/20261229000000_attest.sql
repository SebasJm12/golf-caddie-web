-- Attest (rediseño Golf Caddy, 2026-12-29). Otro jugador de la misma
-- jugada confirma que el resultado es el real. Decisión de Sebastian:
-- basta UN jugador. Se confirma con la jugada ya archivada (los scores ya
-- no cambian). Un solo botón confirma a todos los demás de esa jugada.
--
-- Agrega: la tabla round_attest, las funciones attest_round,
-- my_pending_attests y round_card, y dos columnas nuevas en
-- my_round_history (players, attested_by). No cambia datos existentes.

create table if not exists public.round_attest (
  round_id    uuid not null references public.rounds(id)   on delete cascade,
  player_id   uuid not null references public.players(id)  on delete cascade,  -- a quién se le confirma
  attested_by uuid not null references public.profiles(id) on delete cascade,  -- quién confirma
  created_at  timestamptz not null default now(),
  primary key (round_id, player_id, attested_by)
);
comment on table public.round_attest is 'Attest: otro jugador de la jugada confirmó que el resultado de player_id es el real. Solo se escribe con attest_round().';
alter table public.round_attest enable row level security;
drop policy if exists round_attest_select on public.round_attest;
create policy round_attest_select on public.round_attest for select to authenticated
  using (exists (select 1 from public.rounds r where r.id = round_id and public.can_view_group(r.group_id)));
grant select on public.round_attest to authenticated;
grant all on public.round_attest to service_role;

-- Jugadores que jugaron una ronda: los que tienen al menos un golpe capturado.
create or replace function public.round_players_played(p_round_id uuid)
returns setof uuid
language sql stable security definer set search_path to 'public' as $$
  select distinct hs.player_id from public.hole_scores hs
   where hs.round_id = p_round_id and hs.gross > 0
$$;
revoke all on function public.round_players_played(uuid) from public, anon, authenticated;

-- Confirmo los resultados de los demás jugadores de esa jugada.
-- Devuelve cuántos jugadores quedaron confirmados con esta llamada.
create or replace function public.attest_round(p_round_id uuid)
returns int
language plpgsql security definer set search_path to 'public' as $$
declare
  v_group uuid; v_status text; n int;
begin
  if auth.uid() is null then raise exception 'Inicia sesión para confirmar.'; end if;
  select group_id, status into v_group, v_status from public.rounds where id = p_round_id;
  if v_group is null then raise exception 'Esa jugada no existe.'; end if;
  if not public.can_view_group(v_group) then raise exception 'No estás en ese grupo.'; end if;
  if v_status <> 'closed' then raise exception 'Los resultados se confirman cuando la jugada ya está archivada.'; end if;
  if not exists (select 1 from public.players pl
                  where pl.profile_id = auth.uid()
                    and pl.id in (select public.round_players_played(p_round_id))) then
    raise exception 'Solo confirma alguien que jugó esa jugada.';
  end if;
  insert into public.round_attest (round_id, player_id, attested_by)
  select p_round_id, pl.id, auth.uid()
    from public.players pl
   where pl.id in (select public.round_players_played(p_round_id))
     and pl.profile_id is distinct from auth.uid()
  on conflict do nothing;
  get diagnostics n = row_count;
  return n;
end $$;
revoke all on function public.attest_round(uuid) from public, anon;
grant execute on function public.attest_round(uuid) to authenticated;

-- Jugadas archivadas de los últimos 30 días donde jugué, hay otros
-- jugadores y todavía no confirmo. Para la tarjeta de aviso en Inicio.
create or replace function public.my_pending_attests()
returns table (round_id uuid, date date, group_name text, course_name text, players int)
language sql stable security definer set search_path to 'public' as $$
  select r.id, r.date, g.name, r.course_name,
         (select count(*) from public.round_players_played(r.id))::int
    from public.rounds r
    join public.groups g on g.id = r.group_id
   where r.status = 'closed'
     and r.date >= current_date - 30
     and public.can_view_group(r.group_id)
     and exists (select 1 from public.players pl
                  where pl.profile_id = auth.uid()
                    and pl.id in (select public.round_players_played(r.id)))
     and exists (select 1 from public.players pl
                  where pl.profile_id is distinct from auth.uid()
                    and pl.id in (select public.round_players_played(r.id)))
     and not exists (select 1 from public.round_attest a
                      where a.round_id = r.id and a.attested_by = auth.uid())
   order by r.date desc
   limit 10
$$;
revoke all on function public.my_pending_attests() from public, anon;
grant execute on function public.my_pending_attests() to authenticated;

-- Tarjeta de una jugada archivada: par y ventaja de cada hoyo y, por
-- jugador, golpes, putts y units hoyo por hoyo y quién le confirmó.
-- Solo golf: nada de dinero. Para quien puede ver el grupo.
create or replace function public.round_card(p_round_id uuid)
returns jsonb
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_round public.rounds%rowtype; v_par jsonb; v_vent jsonb; v_out jsonb;
begin
  select * into v_round from public.rounds where id = p_round_id;
  if v_round.id is null or not public.can_view_group(v_round.group_id) then
    raise exception 'No puedes ver esa jugada.';
  end if;
  select coalesce(a.snapshot -> 'course' -> 'par', to_jsonb(c.par)),
         coalesce(a.snapshot -> 'course' -> 'vent', to_jsonb(c.vent))
    into v_par, v_vent
    from public.rounds r
    left join public.round_archive a on a.round_id = r.id
    left join public.courses c on c.id = r.course_id
   where r.id = p_round_id;
  select jsonb_build_object(
    'round_id', v_round.id, 'date', v_round.date, 'status', v_round.status,
    'course_name', v_round.course_name,
    'group_name', (select name from public.groups where id = v_round.group_id),
    'par', v_par, 'vent', v_vent,
    -- Puedo confirmar: la jugada está archivada, yo jugué, hay otros y aún no confirmo.
    'can_attest', v_round.status = 'closed'
      and exists (select 1 from public.players pl where pl.profile_id = auth.uid() and pl.id in (select public.round_players_played(p_round_id)))
      and exists (select 1 from public.players pl where pl.profile_id is distinct from auth.uid() and pl.id in (select public.round_players_played(p_round_id)))
      and not exists (select 1 from public.round_attest a where a.round_id = p_round_id and a.attested_by = auth.uid()),
    'players', coalesce((
      select jsonb_agg(jsonb_build_object(
        'player_id', pl.id, 'name', pl.name, 'me', pl.profile_id = auth.uid(),
        'holes', (select jsonb_agg(jsonb_build_object('h', hs.hole, 'g', hs.gross, 'p', hs.putts, 'u', hs.units) order by hs.hole)
                    from public.hole_scores hs where hs.round_id = p_round_id and hs.player_id = pl.id and hs.gross > 0),
        'attested_by', (select jsonb_agg(coalesce(nullif(pr.federation_name, ''), pr.username::text) order by a.created_at)
                          from public.round_attest a join public.profiles pr on pr.id = a.attested_by
                         where a.round_id = p_round_id and a.player_id = pl.id)
      ) order by pl.name)
        from public.players pl
       where pl.id in (select public.round_players_played(p_round_id))), '[]'::jsonb)
  ) into v_out;
  return v_out;
end $$;
revoke all on function public.round_card(uuid) from public, anon;
grant execute on function public.round_card(uuid) to authenticated;

-- my_round_history: lo mismo de antes + cuántos jugaron y quién confirmó
-- mi resultado (el primero). Cambia el tipo de salida: hay que recrearla.
drop function if exists public.my_round_history(int);
create function public.my_round_history(p_limit int default 50)
returns table (round_id uuid, date date, group_name text, course_name text, holes int,
               gross int, par int, putts int, units int, amount numeric, poya_amount numeric,
               players int, attested_by text)
language sql stable security definer set search_path to 'public' as $$
  with mine as (
    select r.id, r.date, r.group_id, r.course_id, r.course_name, pl.id as player_id
      from public.rounds r
      join public.players pl on pl.group_id = r.group_id and pl.profile_id = auth.uid()
     where r.status = 'closed'
  )
  select m.id, m.date, g.name, m.course_name,
         count(hs.hole)::int,
         coalesce(sum(hs.gross), 0)::int,
         coalesce(sum(coalesce(
           (a.snapshot -> 'course' -> 'par' ->> (hs.hole - 1))::int,
           c.par[hs.hole])), 0)::int,
         sum(hs.putts)::int,
         coalesce(sum(hs.units), 0)::int,
         coalesce(rr.amount, 0), coalesce(rr.poya_amount, 0),
         (select count(*) from public.round_players_played(m.id))::int,
         (select coalesce(nullif(pr.federation_name, ''), pr.username::text)
            from public.round_attest at join public.profiles pr on pr.id = at.attested_by
           where at.round_id = m.id and at.player_id = m.player_id
           order by at.created_at limit 1)
    from mine m
    join public.groups g on g.id = m.group_id
    left join public.round_archive a on a.round_id = m.id
    left join public.courses c on c.id = m.course_id
    left join public.hole_scores hs on hs.round_id = m.id and hs.player_id = m.player_id and hs.gross > 0
    left join public.round_results rr on rr.round_id = m.id and rr.player_id = m.player_id
   group by m.id, m.date, g.name, m.course_name, m.player_id, rr.round_id, rr.amount, rr.poya_amount
  having count(hs.hole) > 0 or rr.round_id is not null
   order by m.date desc, m.id
   limit greatest(1, least(coalesce(p_limit, 50), 200))
$$;
revoke all on function public.my_round_history(int) from public, anon;
grant execute on function public.my_round_history(int) to authenticated;

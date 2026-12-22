-- Perfil de un amigo (función 7 de Golf Caddy, 2026-12-22).
-- Solo AGREGA dos funciones de lectura. No crea tablas ni columnas, no
-- cambia permisos de nada que ya exista y no toca datos.
--
-- En Golf Caddy, al abrir a un amigo, la pantalla enseñaba al usuario
-- actual (front/lib/views/profile/components/info.dart:40-44). Aquí se
-- enseña de verdad al amigo, pero solo lo de golf:
--   * Se ve: foto, nombre, usuario, handicap índice, si es observador,
--     desde cuándo son amigos, los grupos en común y sus rondas
--     archivadas (fecha, campo, hoyos, golpes, par y putts).
--   * NO se ve: correo, teléfono, nacimiento, nombre de grupos donde yo
--     no estoy, units ni dinero.
-- Solo un amigo aceptado (o el admin de la app) puede verlo.

create or replace function public._friend_can_view(p_other uuid)
returns boolean
language sql stable security definer set search_path to 'public' as $$
  select public.is_admin()
      or (public.is_approved()
          and exists (select 1 from public.friendships f
                       where f.status = 'accepted'
                         and least(f.requester_id, f.addressee_id) = least(auth.uid(), p_other)
                         and greatest(f.requester_id, f.addressee_id) = greatest(auth.uid(), p_other)))
$$;
revoke all on function public._friend_can_view(uuid) from public, anon, authenticated;

-- Datos del amigo. common_groups = grupos donde los dos están activos.
create or replace function public.friend_profile(p_other uuid)
returns table (profile_id uuid, username text, name text, avatar_path text,
               handicap_index numeric, is_observer boolean, friends_since timestamptz,
               common_groups text[])
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  if p_other is null or not public._friend_can_view(p_other) then
    raise exception 'Solo puedes ver el perfil de tus amigos.';
  end if;
  return query
    select p.id, p.username::text, p.federation_name, p.avatar_path,
           p.handicap_index, p.role = 'observer',
           (select coalesce(f.responded_at, f.created_at) from public.friendships f
             where f.status = 'accepted'
               and least(f.requester_id, f.addressee_id) = least(auth.uid(), p.id)
               and greatest(f.requester_id, f.addressee_id) = greatest(auth.uid(), p.id)),
           coalesce((select array_agg(g.name order by g.name)
                       from public.groups g
                       join public.group_members a on a.group_id = g.id and a.profile_id = auth.uid() and a.status = 'active'
                       join public.group_members b on b.group_id = g.id and b.profile_id = p.id and b.status = 'active'),
                    '{}'::text[])
      from public.profiles p
     where p.id = p_other;
end $$;
revoke all on function public.friend_profile(uuid) from public, anon;
grant execute on function public.friend_profile(uuid) to authenticated;

-- Rondas archivadas del amigo, igual que my_round_history pero sin grupo,
-- units ni dinero.
create or replace function public.friend_round_history(p_other uuid, p_limit int default 50)
returns table (round_id uuid, date date, course_name text, holes int,
               gross int, par int, putts int)
language plpgsql stable security definer set search_path to 'public' as $$
#variable_conflict use_column
begin
  if p_other is null or not public._friend_can_view(p_other) then
    raise exception 'Solo puedes ver el perfil de tus amigos.';
  end if;
  return query
    with theirs as (
      select r.id, r.date, r.course_id, r.course_name, pl.id as player_id
        from public.rounds r
        join public.players pl on pl.group_id = r.group_id and pl.profile_id = p_other
       where r.status = 'closed'
    )
    select t.id, t.date, t.course_name,
           count(hs.hole)::int,
           coalesce(sum(hs.gross), 0)::int,
           coalesce(sum(coalesce(
             (a.snapshot -> 'course' -> 'par' ->> (hs.hole - 1))::int,
             c.par[hs.hole])), 0)::int,
           sum(hs.putts)::int
      from theirs t
      left join public.round_archive a on a.round_id = t.id
      left join public.courses c on c.id = t.course_id
      join public.hole_scores hs on hs.round_id = t.id and hs.player_id = t.player_id and hs.gross > 0
     group by t.id, t.date, t.course_name
     order by t.date desc, t.id
     limit greatest(1, least(coalesce(p_limit, 50), 200));
end $$;
revoke all on function public.friend_round_history(uuid, int) from public, anon;
grant execute on function public.friend_round_history(uuid, int) to authenticated;

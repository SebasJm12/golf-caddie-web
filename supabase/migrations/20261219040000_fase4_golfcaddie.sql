-- Fase 4: funciones de Golf Caddy en la base (docs/FLUJO.md).
-- Solo AGREGA: columnas nuevas (vacías), una tabla, funciones, políticas
-- y un bucket de Storage. No cambia ni borra datos.
--
-- 1. Perfil: teléfono y fecha de nacimiento (opcionales) y foto.
-- 2. Amigos: solicitud, aceptar, rechazar, cancelar y buscar por usuario
--    o nombre. Nunca se expone el correo (ni se busca por él).
-- 3. Fotos de perfil y de grupo en Storage (bucket "fotos").
-- 4. Putts por hoyo en hole_scores (no pueden pasar de los golpes).
-- 5. Campos de 27 hoyos: combinaciones con la ventaja renumerada 1-18.
-- 6. Historial de partidas terminadas con datos reales.

-- ---------------------------------------------------------------------
-- 1. Perfil
-- ---------------------------------------------------------------------
alter table public.profiles
  add column if not exists phone text,
  add column if not exists birthdate date,
  add column if not exists avatar_path text;

alter table public.profiles
  add constraint profiles_phone_check check (phone is null or phone ~ '^[0-9]{10}$'),
  add constraint profiles_birthdate_check check (birthdate is null or birthdate >= date '1900-01-01');

comment on column public.profiles.phone is 'Teléfono opcional, 10 dígitos. Solo lo ven el dueño y el admin.';
comment on column public.profiles.birthdate is 'Fecha de nacimiento opcional. Solo la ven el dueño y el admin.';
comment on column public.profiles.avatar_path is 'Ruta de la foto en el bucket fotos (perfil/<uid>/...).';

alter table public.groups add column if not exists avatar_path text;
comment on column public.groups.avatar_path is 'Ruta de la foto del grupo en el bucket fotos (grupo/<gid>/...).';

-- Registro: además de lo de 18 EDGE, guarda teléfono y nacimiento si
-- vienen y son válidos. Un valor inválido se ignora (no tumba el alta).
create or replace function public.handle_new_user() returns trigger
    language plpgsql security definer
    set search_path to 'public'
    as $_$
declare
  v_username text;
  v_federation text;
  v_handicap numeric(4, 1);
  v_role text;
  v_suffix int := 0;
  v_phone text;
  v_birth date;
begin
  v_username := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  v_federation := trim(coalesce(new.raw_user_meta_data ->> 'federation_name', ''));
  v_role := lower(trim(coalesce(new.raw_user_meta_data ->> 'role', 'player')));
  if v_role not in ('player', 'observer') then
    v_role := 'player';
  end if;
  if nullif(trim(coalesce(new.raw_user_meta_data ->> 'handicap_index', '')), '') is null then
    v_handicap := null;
  else
    v_handicap := (replace(new.raw_user_meta_data ->> 'handicap_index', ',', '.'))::numeric;
  end if;
  if v_role = 'player' and v_handicap is null then
    v_handicap := 0;
  end if;

  v_phone := regexp_replace(coalesce(new.raw_user_meta_data ->> 'phone', ''), '[^0-9]', '', 'g');
  if v_phone !~ '^[0-9]{10}$' then v_phone := null; end if;
  begin
    v_birth := nullif(trim(coalesce(new.raw_user_meta_data ->> 'birthdate', '')), '')::date;
    if v_birth < date '1900-01-01' or v_birth > current_date then v_birth := null; end if;
  exception when others then
    v_birth := null;
  end;

  if v_username = '' then
    v_username := 'jugador_' || substr(new.id::text, 1, 8);
  end if;
  if v_federation = '' then
    v_federation := coalesce(new.email, 'Jugador');
  end if;

  loop
    begin
      insert into public.profiles
        (id, username, federation_name, handicap_index, email, role, status, phone, birthdate)
      values
        (new.id, v_username, v_federation, v_handicap, new.email, v_role, 'pending', v_phone, v_birth);
      exit;
    exception when unique_violation then
      v_suffix := v_suffix + 1;
      v_username := regexp_replace(v_username, '_\d+$', '') || '_' || v_suffix;
      if v_suffix > 50 then raise; end if;
    end;
  end loop;
  return new;
end;
$_$;

-- Datos opcionales del propio perfil. Va por función porque el
-- observador no puede editar su fila (profiles_update_own) y aun así
-- puede tener teléfono y foto. Solo toca estas tres columnas.
create or replace function public.set_my_profile_extra(p_phone text, p_birthdate date, p_avatar_path text)
returns void language plpgsql security definer set search_path to 'public' as $$
declare
  v_phone text := nullif(regexp_replace(coalesce(p_phone, ''), '[^0-9]', '', 'g'), '');
begin
  if auth.uid() is null then raise exception 'Inicia sesión.'; end if;
  if v_phone is not null and v_phone !~ '^[0-9]{10}$' then
    raise exception 'El teléfono debe tener 10 dígitos.';
  end if;
  if p_birthdate is not null and (p_birthdate < date '1900-01-01' or p_birthdate > current_date) then
    raise exception 'Fecha de nacimiento inválida.';
  end if;
  if p_avatar_path is not null and p_avatar_path not like ('perfil/' || auth.uid()::text || '/%') then
    raise exception 'La foto debe estar en tu carpeta.';
  end if;
  update public.profiles
     set phone = v_phone, birthdate = p_birthdate, avatar_path = p_avatar_path
   where id = auth.uid();
end $$;
revoke all on function public.set_my_profile_extra(text, date, text) from public, anon;
grant execute on function public.set_my_profile_extra(text, date, text) to authenticated;

-- Foto del grupo: el creador o el admin.
create or replace function public.set_group_photo(p_group_id uuid, p_avatar_path text)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from public.groups g
                  where g.id = p_group_id and (g.created_by = auth.uid() or public.is_admin())) then
    raise exception 'Solo el creador del grupo o el admin cambian su foto.';
  end if;
  if p_avatar_path is not null and p_avatar_path not like ('grupo/' || p_group_id::text || '/%') then
    raise exception 'La foto debe estar en la carpeta del grupo.';
  end if;
  update public.groups set avatar_path = p_avatar_path where id = p_group_id;
end $$;
revoke all on function public.set_group_photo(uuid, text) from public, anon;
grant execute on function public.set_group_photo(uuid, text) to authenticated;

-- ---------------------------------------------------------------------
-- 2. Amigos
-- ---------------------------------------------------------------------
create table if not exists public.friendships (
  id uuid primary key default gen_random_uuid(),
  requester_id uuid not null references public.profiles(id) on delete cascade,
  addressee_id uuid not null references public.profiles(id) on delete cascade,
  status text not null default 'pending' check (status in ('pending', 'accepted')),
  created_at timestamptz not null default now(),
  responded_at timestamptz,
  constraint friendships_not_self check (requester_id <> addressee_id)
);
create unique index if not exists friendships_pair_key
  on public.friendships (least(requester_id, addressee_id), greatest(requester_id, addressee_id));
create index if not exists friendships_addressee_idx on public.friendships (addressee_id);

comment on table public.friendships is 'Amistades entre perfiles. Una fila por pareja. pending = solicitud de requester a addressee. Rechazar o cancelar borra la fila. Se escribe solo con las funciones friend_*.';

alter table public.friendships enable row level security;
create policy friendships_select_own on public.friendships for select
  using (requester_id = auth.uid() or addressee_id = auth.uid() or public.is_admin());
revoke all on public.friendships from anon;
revoke insert, update, delete on public.friendships from authenticated;
grant select on public.friendships to authenticated;

-- Relación del usuario actual con otro perfil.
create or replace function public.friend_relation(p_other uuid)
returns table (relation text, friendship_id uuid)
language sql stable security definer set search_path to 'public' as $$
  select case when f.status = 'accepted' then 'friend'
              when f.requester_id = auth.uid() then 'sent'
              else 'received' end,
         f.id
    from public.friendships f
   where least(f.requester_id, f.addressee_id) = least(auth.uid(), p_other)
     and greatest(f.requester_id, f.addressee_id) = greatest(auth.uid(), p_other)
$$;
revoke all on function public.friend_relation(uuid) from public, anon;

-- Buscar personas por usuario o nombre. Devuelve solo usuario, nombre,
-- foto y relación: nunca correo, teléfono ni nacimiento. El texto se
-- busca solo en usuario y nombre (no en el correo).
create or replace function public.search_people(p_q text)
returns table (profile_id uuid, username text, name text, avatar_path text, relation text, friendship_id uuid)
language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_q text := lower(trim(coalesce(p_q, '')));
  v_like text;
begin
  if not public.is_approved() then
    raise exception 'Tu cuenta debe estar aprobada para buscar amigos.';
  end if;
  if length(v_q) < 2 then return; end if;
  v_q := ltrim(v_q, '@');
  v_like := '%' || replace(replace(replace(v_q, '\', '\\'), '%', '\%'), '_', '\_') || '%';
  return query
    select p.id, p.username::text, p.federation_name, p.avatar_path,
           coalesce(r.relation, 'none'), r.friendship_id
      from public.profiles p
      left join lateral public.friend_relation(p.id) r on true
     where p.id <> auth.uid()
       and p.status = 'approved'
       and (lower(p.username::text) like v_like or lower(p.federation_name) like v_like)
     order by (lower(p.username::text) like (ltrim(v_q, '@') || '%')) desc, p.username
     limit 20;
end $$;
revoke all on function public.search_people(text) from public, anon;
grant execute on function public.search_people(text) to authenticated;

-- Mandar solicitud. Si el otro ya me había mandado una, se acepta.
create or replace function public.friend_request(p_to uuid)
returns uuid language plpgsql security definer set search_path to 'public' as $$
declare
  v_row public.friendships;
begin
  if not public.is_approved() then
    raise exception 'Tu cuenta debe estar aprobada para agregar amigos.';
  end if;
  if p_to is null or p_to = auth.uid() then
    raise exception 'Elige a otra persona.';
  end if;
  if not exists (select 1 from public.profiles where id = p_to and status = 'approved') then
    raise exception 'Esa persona no está disponible.';
  end if;
  select * into v_row from public.friendships
   where least(requester_id, addressee_id) = least(auth.uid(), p_to)
     and greatest(requester_id, addressee_id) = greatest(auth.uid(), p_to);
  if found then
    if v_row.status = 'pending' and v_row.addressee_id = auth.uid() then
      update public.friendships set status = 'accepted', responded_at = now() where id = v_row.id;
    end if;
    return v_row.id;
  end if;
  insert into public.friendships (requester_id, addressee_id)
  values (auth.uid(), p_to) returning id into v_row.id;
  return v_row.id;
end $$;
revoke all on function public.friend_request(uuid) from public, anon;
grant execute on function public.friend_request(uuid) to authenticated;

-- Aceptar o rechazar (solo quien recibió la solicitud). Rechazar borra.
create or replace function public.friend_respond(p_id uuid, p_accept boolean)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  if not exists (select 1 from public.friendships
                  where id = p_id and addressee_id = auth.uid() and status = 'pending') then
    raise exception 'Esa solicitud ya no está pendiente.';
  end if;
  if p_accept then
    update public.friendships set status = 'accepted', responded_at = now() where id = p_id;
  else
    delete from public.friendships where id = p_id;
  end if;
end $$;
revoke all on function public.friend_respond(uuid, boolean) from public, anon;
grant execute on function public.friend_respond(uuid, boolean) to authenticated;

-- Cancelar mi solicitud pendiente o quitar a un amigo.
create or replace function public.friend_cancel(p_id uuid)
returns void language plpgsql security definer set search_path to 'public' as $$
begin
  delete from public.friendships
   where id = p_id
     and ((status = 'pending' and requester_id = auth.uid())
       or (status = 'accepted' and auth.uid() in (requester_id, addressee_id)));
  if not found then
    raise exception 'No se pudo cancelar: la solicitud ya no existe o no es tuya.';
  end if;
end $$;
revoke all on function public.friend_cancel(uuid) from public, anon;
grant execute on function public.friend_cancel(uuid) to authenticated;

-- Mis amigos y solicitudes (sin correo).
create or replace function public.my_friends()
returns table (friendship_id uuid, profile_id uuid, username text, name text, avatar_path text,
               relation text, created_at timestamptz)
language sql stable security definer set search_path to 'public' as $$
  select f.id, p.id, p.username::text, p.federation_name, p.avatar_path,
         case when f.status = 'accepted' then 'friend'
              when f.requester_id = auth.uid() then 'sent'
              else 'received' end,
         f.created_at
    from public.friendships f
    join public.profiles p
      on p.id = case when f.requester_id = auth.uid() then f.addressee_id else f.requester_id end
   where auth.uid() in (f.requester_id, f.addressee_id)
   order by f.status desc, p.username
$$;
revoke all on function public.my_friends() from public, anon;
grant execute on function public.my_friends() to authenticated;

-- ---------------------------------------------------------------------
-- 3. Fotos (Storage)
-- ---------------------------------------------------------------------
-- Bucket público de lectura (se pinta con la URL pública; las rutas
-- llevan uuid). Escribir: perfil/<mi uid>/archivo, o grupo/<gid>/archivo
-- si soy el creador del grupo o el admin. Máximo 2 MB, solo imágenes.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('fotos', 'fotos', true, 2097152, array['image/jpeg', 'image/png', 'image/webp'])
on conflict (id) do nothing;

create or replace function public.can_write_foto(p_name text)
returns boolean language plpgsql stable security definer set search_path to 'public' as $$
declare
  v_parts text[] := string_to_array(coalesce(p_name, ''), '/');
begin
  if auth.uid() is null or coalesce(array_length(v_parts, 1), 0) <> 3 or v_parts[3] = '' then
    return false;
  end if;
  if v_parts[1] = 'perfil' then
    return v_parts[2] = auth.uid()::text;
  elsif v_parts[1] = 'grupo' then
    return exists (select 1 from public.groups g
                    where g.id::text = v_parts[2]
                      and (g.created_by = auth.uid() or public.is_admin()));
  end if;
  return false;
end $$;
revoke all on function public.can_write_foto(text) from public, anon;
grant execute on function public.can_write_foto(text) to authenticated;

create policy fotos_select_own on storage.objects for select to authenticated
  using (bucket_id = 'fotos' and public.can_write_foto(name));
create policy fotos_insert_own on storage.objects for insert to authenticated
  with check (bucket_id = 'fotos' and public.can_write_foto(name));
create policy fotos_update_own on storage.objects for update to authenticated
  using (bucket_id = 'fotos' and public.can_write_foto(name))
  with check (bucket_id = 'fotos' and public.can_write_foto(name));
create policy fotos_delete_own on storage.objects for delete to authenticated
  using (bucket_id = 'fotos' and public.can_write_foto(name));

-- ---------------------------------------------------------------------
-- 4. Putts por hoyo
-- ---------------------------------------------------------------------
alter table public.hole_scores add column if not exists putts smallint;
comment on column public.hole_scores.putts is 'Putts del hoyo (opcional). Entre 0 y los golpes (gross).';

-- Capturar putts de más se rechaza. Si se corrige el score a menos
-- golpes que los putts ya guardados, los putts bajan a los golpes (así
-- la corrección del score nunca falla por los putts).
create or replace function public.guard_putts() returns trigger
language plpgsql as $$
begin
  if new.putts is null then return new; end if;
  if new.putts < 0 then
    raise exception 'Los putts no pueden ser negativos.';
  end if;
  if new.gross is null or new.putts > new.gross then
    if tg_op = 'UPDATE' and new.putts is not distinct from old.putts then
      new.putts := case when new.gross is null then null else greatest(new.gross, 0) end;
    else
      raise exception 'Los putts no pueden pasar de los golpes del hoyo.';
    end if;
  end if;
  return new;
end $$;
drop trigger if exists hole_scores_putts_guard on public.hole_scores;
create trigger hole_scores_putts_guard before insert or update on public.hole_scores
  for each row execute function public.guard_putts();

alter table public.hole_scores
  add constraint hole_scores_putts_check check (putts is null or (putts >= 0 and putts <= gross));

-- ---------------------------------------------------------------------
-- 5. Campos de 27 hoyos
-- ---------------------------------------------------------------------
-- par/vent siguen siendo de 18 (la combinación 1-2) para quien no sepa
-- de 27. nines guarda las tres vueltas: [{name, par[9], vent[9]}], con
-- la ventaja de los 27 hoyos (1-27) o por vuelta (1-9).
alter table public.courses
  add column if not exists holes smallint not null default 18,
  add column if not exists nines jsonb;
alter table public.courses
  add constraint courses_holes_check check (holes in (9, 18, 27)),
  add constraint courses_nines_check check (
    nines is null or (jsonb_typeof(nines) = 'array' and jsonb_array_length(nines) = 3));

-- Combinación de dos vueltas (1-2, 2-3 o 3-1): par de los 18 hoyos en
-- orden de juego y ventaja renumerada 1-18 por orden de la ventaja
-- original; en empate, primero el hoyo que se juega antes. Igual que
-- combo27() en caddie.js.
create or replace function public.course_combo(p_nines jsonb, p_a int, p_b int)
returns jsonb language sql immutable as $$
  with h as (
    select (s.k - 1) * 9 + i as ord,
           (p_nines -> (s.n - 1) -> 'par' ->> (i - 1))::int as par,
           (p_nines -> (s.n - 1) -> 'vent' ->> (i - 1))::int as v
      from (values (1, p_a), (2, p_b)) as s(k, n), generate_series(1, 9) as i
  ), r as (
    select ord, par, row_number() over (order by v nulls last, ord) as nv from h
  )
  select jsonb_build_object('par', jsonb_agg(par order by ord), 'vent', jsonb_agg(nv order by ord)) from r
$$;
grant execute on function public.course_combo(jsonb, int, int) to authenticated;

-- ---------------------------------------------------------------------
-- 6. Historial de partidas terminadas
-- ---------------------------------------------------------------------
-- Mis rondas cerradas (donde tengo jugador ligado a mi perfil): fecha,
-- grupo, campo, hoyos jugados, golpes, par de esos hoyos, putts, units
-- y lo que gané o perdí. El par sale de la copia archivada (Fase 3) o,
-- si no hay, del campo del catálogo.
create or replace function public.my_round_history(p_limit int default 50)
returns table (round_id uuid, date date, group_name text, course_name text, holes int,
               gross int, par int, putts int, units int, amount numeric, poya_amount numeric)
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
         coalesce(rr.amount, 0), coalesce(rr.poya_amount, 0)
    from mine m
    join public.groups g on g.id = m.group_id
    left join public.round_archive a on a.round_id = m.id
    left join public.courses c on c.id = m.course_id
    left join public.hole_scores hs on hs.round_id = m.id and hs.player_id = m.player_id and hs.gross > 0
    left join public.round_results rr on rr.round_id = m.id and rr.player_id = m.player_id
   group by m.id, m.date, g.name, m.course_name, rr.round_id, rr.amount, rr.poya_amount
  having count(hs.hole) > 0 or rr.round_id is not null
   order by m.date desc, m.id
   limit greatest(1, least(coalesce(p_limit, 50), 200))
$$;
revoke all on function public.my_round_history(int) from public, anon;
grant execute on function public.my_round_history(int) to authenticated;

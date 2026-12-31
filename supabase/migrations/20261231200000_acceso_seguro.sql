-- Acceso seguro (revisión 2026-12-31). No borra ni cambia cuentas ni jugadas.
--  1. Nombre y usuario: la base ya no acepta símbolos de código ni textos enormes.
--  2. El historial de un invitado solo lo puede tomar una cuenta APROBADA.
--  3. Sin cuenta no se puede llamar a cerrar jugada, ligar invitado ni Poya
--     (el "revoke from anon" anterior no bastaba: seguía el permiso de PUBLIC).

-- 1. El alta limpia lo que venga raro en vez de fallar (si fallara, la persona
--    no podría confirmar su correo). Se envuelve la función que ya existe.
create or replace function public.limpiar_perfil()
returns trigger language plpgsql set search_path to 'public' as $$
begin
  if tg_op = 'INSERT' then
    new.federation_name := left(trim(regexp_replace(translate(new.federation_name, '<>"', ''), '\s+', ' ', 'g')), 80);
    if new.federation_name = '' or new.federation_name like '%@%' then new.federation_name := 'Jugador'; end if;
    if new.username::text !~ '^[a-zA-Z0-9_.-]{3,30}$' then
      new.username := 'jugador_' || substr(md5(new.id::text), 1, 12);
    end if;
    return new;
  end if;
  if new.username is distinct from old.username and new.username::text !~ '^[a-zA-Z0-9_.-]{3,30}$' then
    raise exception 'El usuario debe tener de 3 a 30 letras o números, sin espacios ni símbolos.';
  end if;
  if new.federation_name is distinct from old.federation_name
     and (new.federation_name ~ '[<>"]' or length(new.federation_name) > 80) then
    raise exception 'El nombre no puede llevar los símbolos < > " ni pasar de 80 letras.';
  end if;
  return new;
end $$;
revoke all on function public.limpiar_perfil() from public, anon, authenticated;
drop trigger if exists profiles_limpiar on public.profiles;
create trigger profiles_limpiar before insert or update on public.profiles
  for each row execute function public.limpiar_perfil();

-- 2. Ligar invitado: igual que antes, pero exige sesión y cuenta aprobada.
create or replace function public.link_guest_scores(p_profile_id uuid)
returns integer language plpgsql security definer set search_path to 'public' as $$
declare
  v_name text;
  v_count int;
begin
  if auth.uid() is null or not public.is_approved() then
    raise exception 'Tu cuenta debe estar aprobada.';
  end if;
  if public.is_observer() then
    raise exception 'El modo observador es solo de lectura: no puedes vincular scores de invitado.';
  end if;
  if auth.uid() is distinct from p_profile_id and not public.is_admin() then
    raise exception 'Solo el propio jugador o el administrador pueden vincular sus scores de invitado.';
  end if;
  select federation_name into v_name from public.profiles where id = p_profile_id and status = 'approved';
  if v_name is null then
    raise exception 'Profile no encontrado.';
  end if;

  update public.players
    set profile_id = p_profile_id, guest = false
    where profile_id is null
      and guest = true
      and lower(translate(trim(name),
        'áéíóúàèìòùâêîôûäëïöüñ', 'aeiouaeiouaeiouaeioun'))
        = lower(translate(trim(v_name),
        'áéíóúàèìòùâêîôûäëïöüñ', 'aeiouaeiouaeiouaeioun'));
  get diagnostics v_count = row_count;
  return v_count;
end $$;

-- 3. Permisos: solo con sesión iniciada.
revoke all on function public.close_round(uuid, jsonb) from public, anon;
revoke all on function public.link_guest_scores(uuid) from public, anon;
revoke all on function public.upsert_poya_state(uuid, jsonb) from public, anon;
grant execute on function public.close_round(uuid, jsonb) to authenticated, service_role;
grant execute on function public.link_guest_scores(uuid) to authenticated, service_role;
grant execute on function public.upsert_poya_state(uuid, jsonb) to authenticated, service_role;

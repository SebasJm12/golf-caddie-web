-- Registro con correo confirmado y avisos por correo.
--   1) El perfil nace cuando la persona confirma su correo, no al registrarse:
--      un correo falso nunca aparece en la lista del administrador.
--   2) Al nacer un perfil pendiente se avisa por correo a los administradores;
--      al aprobarlo, al jugador.
-- Los avisos salen de la base (pg_net -> Resend). La llave vive en Vault con el
-- nombre resend_api_key; sin ella no se manda nada y el registro sigue igual.
create extension if not exists pg_net;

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
  -- Confirmar otra vez (p. ej. al cambiar de correo) no crea otro perfil.
  if exists (select 1 from public.profiles where id = new.id) then return new; end if;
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

drop trigger if exists on_auth_user_created on auth.users;
create trigger on_auth_user_created after insert on auth.users
  for each row when (new.email_confirmed_at is not null)
  execute function public.handle_new_user();
drop trigger if exists on_auth_user_confirmed on auth.users;
create trigger on_auth_user_confirmed after update of email_confirmed_at on auth.users
  for each row when (old.email_confirmed_at is null and new.email_confirmed_at is not null)
  execute function public.handle_new_user();

-- Texto plano a propósito: lo que escribió la persona no puede meter HTML.
create or replace function public.avisar_registro()
returns trigger language plpgsql security definer set search_path to '' as $$
declare v_key text; v_para jsonb; v_asunto text; v_texto text; v_nombre text;
begin
  select decrypted_secret into v_key from vault.decrypted_secrets where name = 'resend_api_key';
  if coalesce(v_key, '') = '' then return null; end if;
  v_nombre := left(regexp_replace(new.federation_name, '\s+', ' ', 'g'), 80);

  if tg_op = 'INSERT' then
    select jsonb_agg(email) into v_para from public.profiles
      where role = 'admin' and status = 'approved' and coalesce(email, '') <> '';
    v_asunto := 'Registro nuevo en Golf Caddie: ' || v_nombre;
    v_texto := 'Alguien se registró y ya confirmó su correo.' || E'\n\n'
      || 'Nombre: ' || v_nombre || E'\n'
      || 'Usuario: ' || new.username || E'\n'
      || 'Correo: ' || new.email || E'\n'
      || 'Teléfono: ' || coalesce(new.phone, 'no lo puso') || E'\n'
      || 'Handicap índice: ' || coalesce(new.handicap_index::text, 'sin dato') || E'\n\n'
      || 'Para aceptarlo o rechazarlo entra a la app, en Admin:' || E'\n'
      || 'https://golf-caddie-web.vercel.app';
  else
    v_para := jsonb_build_array(new.email);
    v_asunto := 'Ya puedes entrar a Golf Caddie';
    v_texto := 'Hola, ' || v_nombre || '.' || E'\n\n'
      || 'El administrador aceptó tu cuenta. Entra con tu correo y tu contraseña:' || E'\n'
      || 'https://golf-caddie-web.vercel.app';
  end if;
  if v_para is null then return null; end if;

  perform net.http_post(
    url := 'https://api.resend.com/emails',
    body := jsonb_build_object('from', 'Golf Caddie <golfcaddie@jagroup.mx>', 'to', v_para, 'subject', v_asunto, 'text', v_texto),
    headers := jsonb_build_object('Content-Type', 'application/json', 'Authorization', 'Bearer ' || v_key));
  return null;
exception when others then
  raise warning 'avisar_registro: %', sqlerrm; -- un aviso que falla nunca tumba un registro
  return null;
end $$;
revoke all on function public.avisar_registro() from public, anon, authenticated;

drop trigger if exists profiles_aviso_registro on public.profiles;
create trigger profiles_aviso_registro after insert on public.profiles
  for each row when (new.status = 'pending') execute function public.avisar_registro();
drop trigger if exists profiles_aviso_aprobado on public.profiles;
create trigger profiles_aviso_aprobado after update of status on public.profiles
  for each row when (old.status = 'pending' and new.status = 'approved' and new.email is not null)
  execute function public.avisar_registro();

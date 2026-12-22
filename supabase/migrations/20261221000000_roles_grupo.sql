-- Roles en el grupo (función 6 de Golf Caddy): dueño, admin y miembro.
--
-- Qué hace:
--   1. Agrega a group_members las columnas role (owner/admin/member) y
--      status (active/left/removed), más quién y cuándo cambió el status.
--      Las filas que ya existen quedan 'member' + 'active'; el creador de
--      cada grupo queda 'owner' (si no es miembro, el miembro más antiguo).
--   2. Solo los miembros ACTIVOS ven y juegan el grupo (is_group_member y
--      can_view_group). El creador ya no ve el grupo si salió o lo sacaron.
--   3. Las columnas nuevas solo cambian con las funciones group_* de abajo
--      (un trigger lo hace cumplir). El alta por link pasa a group_join.
--   4. Foto del grupo: la cambian el dueño o un admin del grupo.
--   5. Funciones: group_member_list, group_set_role, group_transfer_owner,
--      group_remove_member, group_readmit, group_leave, group_join.
--
-- Reglas (las de Golf Caddy, back/src/data/group.data.ts):
--   * Solo el dueño promueve a admin, quita admin o pasa el grupo a otro.
--   * Dueño y admin sacan gente; el admin solo saca miembros; al dueño no
--     lo saca nadie (primero pasa el grupo).
--   * El que sale con "Salir del grupo" puede volver con el link; al que
--     sacaron no, hasta que el dueño o un admin lo vuelvan a meter.
--   * Si el dueño sale, el grupo pasa al admin más antiguo, o si no hay,
--     al miembro más antiguo. Si no queda nadie, el siguiente que entre
--     queda de dueño. El grupo NUNCA se borra (tiene rondas y dinero).
--   * El administrador de la app (Paco) puede todo y no se le puede sacar.
--   * Un observador no actúa ni puede ser admin o dueño.
-- No borra filas ni cambia datos que ya existían: solo agrega columnas y
-- llena el dueño en la columna nueva.

-- 1. Columnas ------------------------------------------------------------------

ALTER TABLE public.group_members
  ADD COLUMN IF NOT EXISTS role text NOT NULL DEFAULT 'member',
  ADD COLUMN IF NOT EXISTS status text NOT NULL DEFAULT 'active',
  ADD COLUMN IF NOT EXISTS status_by uuid REFERENCES public.profiles(id),
  ADD COLUMN IF NOT EXISTS status_at timestamptz;

ALTER TABLE public.group_members
  ADD CONSTRAINT group_members_role_check CHECK (role IN ('owner', 'admin', 'member')),
  ADD CONSTRAINT group_members_status_check CHECK (status IN ('active', 'left', 'removed')),
  ADD CONSTRAINT group_members_owner_active CHECK (role = 'member' OR status = 'active');

CREATE UNIQUE INDEX IF NOT EXISTS group_members_one_owner
  ON public.group_members (group_id) WHERE role = 'owner';

COMMENT ON COLUMN public.group_members.role IS 'owner (uno por grupo), admin o member. Solo cambia con group_set_role / group_transfer_owner / group_leave.';
COMMENT ON COLUMN public.group_members.status IS 'active, left (salió; puede volver con el link) o removed (lo sacaron; solo vuelve con group_readmit).';

-- Dueño de los grupos que ya existen: el creador si es miembro; si no, el
-- miembro más antiguo.
UPDATE public.group_members m SET role = 'owner'
  FROM public.groups g
 WHERE g.id = m.group_id AND m.profile_id = g.created_by;

UPDATE public.group_members m SET role = 'owner'
 WHERE m.id IN (
   SELECT DISTINCT ON (x.group_id) x.id
     FROM public.group_members x
    WHERE NOT EXISTS (SELECT 1 FROM public.group_members o
                       WHERE o.group_id = x.group_id AND o.role = 'owner')
    ORDER BY x.group_id, x.joined_at, x.id);

-- 2. Solo los miembros activos ---------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_group_member(p_group_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.is_admin() or (
    public.is_approved() and not public.is_observer() and exists (
      select 1 from public.group_members m
      where m.group_id = p_group_id and m.profile_id = auth.uid() and m.status = 'active'
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_group(p_group_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.is_admin() or (
    public.is_approved() and exists (
      select 1 from public.group_members m
      where m.group_id = p_group_id and m.profile_id = auth.uid() and m.status = 'active'
    )
  );
$$;

-- Rol del usuario en el grupo (null si no es miembro activo).
CREATE OR REPLACE FUNCTION public.group_role(p_group_id uuid, p_profile_id uuid DEFAULT auth.uid()) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select m.role from public.group_members m
   where m.group_id = p_group_id and m.profile_id = p_profile_id and m.status = 'active';
$$;
REVOKE ALL ON FUNCTION public.group_role(uuid, uuid) FROM PUBLIC, anon, authenticated;

-- El creador ve su grupo recién creado (antes de que exista su fila de
-- miembro), pero ya no si salió o lo sacaron.
DROP POLICY IF EXISTS groups_select_member ON public.groups;
CREATE POLICY groups_select_member ON public.groups FOR SELECT
  USING (public.can_view_group(id) OR (
    created_by = auth.uid() AND NOT EXISTS (
      SELECT 1 FROM public.group_members m WHERE m.group_id = groups.id AND m.profile_id = auth.uid())));

-- 3. Las columnas nuevas solo cambian con las funciones group_* ---------------

CREATE OR REPLACE FUNCTION public.guard_group_members() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  -- Las funciones group_* (marca local de la transacción) y el
  -- mantenimiento directo en la base (sin sesión de usuario) pasan.
  if coalesce(current_setting('edge.group_rpc', true), '') = '1' or auth.uid() is null then
    return new;
  end if;
  if tg_op = 'INSERT' then
    -- Alta directa (crear el grupo o sumar a un jugador de la jugada):
    -- entra activo; queda de dueño solo si se da de alta a sí mismo y el
    -- grupo no tiene dueño.
    new.status := 'active'; new.status_by := null; new.status_at := null;
    if new.profile_id = auth.uid() and not public.is_observer() and not exists (
         select 1 from public.group_members o where o.group_id = new.group_id and o.role = 'owner') then
      new.role := 'owner';
    else
      new.role := 'member';
    end if;
    return new;
  end if;
  if new.role is distinct from old.role or new.status is distinct from old.status
     or new.status_by is distinct from old.status_by or new.status_at is distinct from old.status_at
     or new.group_id is distinct from old.group_id or new.profile_id is distinct from old.profile_id then
    raise exception 'Los roles y las salidas del grupo se cambian desde la pantalla de Miembros.';
  end if;
  return new;
end;
$$;

DROP TRIGGER IF EXISTS group_members_guard ON public.group_members;
CREATE TRIGGER group_members_guard BEFORE INSERT OR UPDATE ON public.group_members
  FOR EACH ROW EXECUTE FUNCTION public.guard_group_members();

-- 4. Funciones -------------------------------------------------------------------

-- Quién actúa: admin de la app, o miembro activo aprobado que no es
-- observador. Devuelve 'app' para el admin de la app, o su rol.
CREATE OR REPLACE FUNCTION public._group_actor(p_group_id uuid) RETURNS text
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v text;
begin
  if public.is_admin() then return 'app'; end if;
  if not public.is_approved() or public.is_observer() then
    raise exception 'Tu cuenta no puede cambiar el grupo.';
  end if;
  v := public.group_role(p_group_id);
  if v is null then raise exception 'No eres miembro de este grupo.'; end if;
  return v;
end;
$$;
REVOKE ALL ON FUNCTION public._group_actor(uuid) FROM PUBLIC, anon, authenticated;

CREATE OR REPLACE FUNCTION public.group_member_list(p_group_id uuid)
RETURNS TABLE (profile_id uuid, username text, name text, avatar_path text,
               role text, status text, joined_at timestamptz, status_at timestamptz,
               is_observer boolean, is_app_admin boolean)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare v_mgr boolean;
begin
  if p_group_id is null or not public.can_view_group(p_group_id) then
    raise exception 'No eres miembro de este grupo.';
  end if;
  v_mgr := public.is_admin() or public.group_role(p_group_id) in ('owner', 'admin');
  return query
    select m.profile_id, p.username, coalesce(nullif(p.federation_name, ''), p.username),
           p.avatar_path, m.role, m.status, m.joined_at, m.status_at,
           p.role = 'observer', p.role = 'admin'
      from public.group_members m
      join public.profiles p on p.id = m.profile_id
     where m.group_id = p_group_id and (m.status = 'active' or v_mgr)
     order by case m.status when 'active' then 0 else 1 end,
              case m.role when 'owner' then 0 when 'admin' then 1 else 2 end,
              m.joined_at, p.username;
end;
$$;

CREATE OR REPLACE FUNCTION public.group_set_role(p_group_id uuid, p_profile_id uuid, p_role text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
declare v_actor text := public._group_actor(p_group_id); v_cur text; v_obs boolean;
begin
  if p_role not in ('admin', 'member') then raise exception 'Rol no válido.'; end if;
  if v_actor not in ('owner', 'app') then raise exception 'Solo el dueño del grupo promueve o quita admins.'; end if;
  select m.role, p.role = 'observer' into v_cur, v_obs
    from public.group_members m join public.profiles p on p.id = m.profile_id
   where m.group_id = p_group_id and m.profile_id = p_profile_id and m.status = 'active';
  if v_cur is null then raise exception 'Esa persona no es miembro del grupo.'; end if;
  if v_cur = 'owner' then raise exception 'El dueño no cambia de rol: primero pasa el grupo a otro.'; end if;
  if p_role = 'admin' and v_obs then raise exception 'Un observador no puede ser admin del grupo.'; end if;
  perform set_config('edge.group_rpc', '1', true);
  update public.group_members set role = p_role
   where group_id = p_group_id and profile_id = p_profile_id;
end $$;

CREATE OR REPLACE FUNCTION public.group_transfer_owner(p_group_id uuid, p_profile_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
declare v_actor text := public._group_actor(p_group_id); v_cur text; v_obs boolean;
begin
  if v_actor not in ('owner', 'app') then raise exception 'Solo el dueño pasa el grupo a otro.'; end if;
  select m.role, p.role = 'observer' into v_cur, v_obs
    from public.group_members m join public.profiles p on p.id = m.profile_id
   where m.group_id = p_group_id and m.profile_id = p_profile_id and m.status = 'active';
  if v_cur is null then raise exception 'Esa persona no es miembro del grupo.'; end if;
  if v_cur = 'owner' then return; end if;
  if v_obs then raise exception 'Un observador no puede ser dueño del grupo.'; end if;
  perform set_config('edge.group_rpc', '1', true);
  update public.group_members set role = 'admin' where group_id = p_group_id and role = 'owner';
  update public.group_members set role = 'owner' where group_id = p_group_id and profile_id = p_profile_id;
end $$;

CREATE OR REPLACE FUNCTION public.group_remove_member(p_group_id uuid, p_profile_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
declare v_actor text := public._group_actor(p_group_id); v_cur text; v_app boolean;
begin
  if v_actor = 'member' then raise exception 'Solo el dueño o un admin sacan gente del grupo.'; end if;
  if p_profile_id = auth.uid() then raise exception 'Para irte usa "Salir del grupo".'; end if;
  select m.role, p.role = 'admin' into v_cur, v_app
    from public.group_members m join public.profiles p on p.id = m.profile_id
   where m.group_id = p_group_id and m.profile_id = p_profile_id and m.status = 'active';
  if v_cur is null then raise exception 'Esa persona no es miembro del grupo.'; end if;
  if v_app then raise exception 'Al administrador de la app no se le puede sacar.'; end if;
  if v_cur = 'owner' then raise exception 'Al dueño no se le puede sacar: primero tiene que pasar el grupo a otro.'; end if;
  if v_actor = 'admin' and v_cur <> 'member' then raise exception 'Un admin solo puede sacar a miembros.'; end if;
  perform set_config('edge.group_rpc', '1', true);
  update public.group_members
     set status = 'removed', role = 'member', status_by = auth.uid(), status_at = now()
   where group_id = p_group_id and profile_id = p_profile_id;
end $$;

CREATE OR REPLACE FUNCTION public.group_readmit(p_group_id uuid, p_profile_id uuid)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
declare v_actor text := public._group_actor(p_group_id);
begin
  if v_actor = 'member' then raise exception 'Solo el dueño o un admin vuelven a meter a alguien.'; end if;
  perform set_config('edge.group_rpc', '1', true);
  update public.group_members
     set status = 'active', role = 'member', status_by = auth.uid(), status_at = now()
   where group_id = p_group_id and profile_id = p_profile_id and status = 'removed';
  if not found then raise exception 'Esa persona no está en la lista de sacados.'; end if;
end $$;

-- Salir del grupo. Si sale el dueño, el grupo pasa al admin más antiguo o,
-- si no hay, al miembro más antiguo (que no sea observador). Devuelve el
-- id del nuevo dueño (null si no cambió o no quedó nadie).
CREATE OR REPLACE FUNCTION public.group_leave(p_group_id uuid)
RETURNS uuid LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
declare v_role text; v_next uuid;
begin
  select m.role into v_role from public.group_members m
   where m.group_id = p_group_id and m.profile_id = auth.uid() and m.status = 'active';
  if v_role is null then raise exception 'No eres miembro de este grupo.'; end if;
  perform set_config('edge.group_rpc', '1', true);
  update public.group_members
     set status = 'left', role = 'member', status_by = auth.uid(), status_at = now()
   where group_id = p_group_id and profile_id = auth.uid();
  if v_role = 'owner' then
    select m.profile_id into v_next
      from public.group_members m join public.profiles p on p.id = m.profile_id
     where m.group_id = p_group_id and m.status = 'active' and p.role <> 'observer'
     order by case m.role when 'admin' then 0 else 1 end, m.joined_at, m.id
     limit 1;
    if v_next is not null then
      update public.group_members set role = 'owner'
       where group_id = p_group_id and profile_id = v_next;
    end if;
  end if;
  return v_next;
end $$;

-- Entrar con el link de WhatsApp (antes era un upsert directo). Si salió,
-- vuelve; si lo sacaron, no.
CREATE OR REPLACE FUNCTION public.group_join(p_group_id uuid)
RETURNS text LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
declare v_status text; v_owner boolean; v_role text;
begin
  if auth.uid() is null or not (public.is_approved() or public.is_admin()) then
    raise exception 'Solo los usuarios aprobados pueden unirse al grupo desde el link.';
  end if;
  if not exists (select 1 from public.groups where id = p_group_id) then
    raise exception 'Ese grupo ya no existe.';
  end if;
  select status into v_status from public.group_members
   where group_id = p_group_id and profile_id = auth.uid();
  if v_status = 'active' then return 'active'; end if;
  if v_status = 'removed' then
    raise exception 'Te sacaron de este grupo. Pídele al dueño o a un admin que te vuelva a meter.';
  end if;
  v_owner := not public.is_observer() and not exists (
    select 1 from public.group_members where group_id = p_group_id and role = 'owner');
  v_role := case when v_owner then 'owner' else 'member' end;
  perform set_config('edge.group_rpc', '1', true);
  if v_status = 'left' then
    update public.group_members set status = 'active', role = v_role, status_by = auth.uid(), status_at = now()
     where group_id = p_group_id and profile_id = auth.uid();
  else
    insert into public.group_members (group_id, profile_id, role, status)
    values (p_group_id, auth.uid(), v_role, 'active');
  end if;
  return 'joined';
end $$;

-- Foto del grupo: antes solo el creador o el admin de la app; ahora el
-- dueño o un admin del grupo (como editar el grupo en Golf Caddy).
CREATE OR REPLACE FUNCTION public.set_group_photo(p_group_id uuid, p_avatar_path text)
RETURNS void LANGUAGE plpgsql SECURITY DEFINER SET search_path TO 'public' AS $$
begin
  if not (public.is_admin() or (not public.is_observer() and public.group_role(p_group_id) in ('owner', 'admin'))) then
    raise exception 'Solo el dueño o un admin del grupo cambian su foto.';
  end if;
  if p_avatar_path is not null and p_avatar_path not like ('grupo/' || p_group_id::text || '/%') then
    raise exception 'La foto debe estar en la carpeta del grupo.';
  end if;
  update public.groups set avatar_path = p_avatar_path where id = p_group_id;
end $$;

-- Subir la foto a Storage: mismas personas.
CREATE OR REPLACE FUNCTION public.can_write_foto(p_name text)
RETURNS boolean LANGUAGE plpgsql STABLE SECURITY DEFINER SET search_path TO 'public' AS $$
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
                      and (public.is_admin() or (not public.is_observer()
                           and public.group_role(g.id) in ('owner', 'admin'))));
  end if;
  return false;
end $$;

DO $$
declare f text;
begin
  foreach f in array array[
    'group_member_list(uuid)', 'group_set_role(uuid, uuid, text)', 'group_transfer_owner(uuid, uuid)',
    'group_remove_member(uuid, uuid)', 'group_readmit(uuid, uuid)', 'group_leave(uuid)', 'group_join(uuid)'] loop
    execute 'REVOKE ALL ON FUNCTION public.' || f || ' FROM PUBLIC, anon';
    execute 'GRANT EXECUTE ON FUNCTION public.' || f || ' TO authenticated, service_role';
  end loop;
end $$;

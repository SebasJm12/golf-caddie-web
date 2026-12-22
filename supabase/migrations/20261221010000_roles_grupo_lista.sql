-- Arreglo de group_member_list (roles en el grupo): profiles.username es
-- citext y la función lo declara text, así que la base respondía
-- "structure of query does not match function result type". Solo se
-- convierte a text; no cambia datos ni permisos.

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
    select m.profile_id, p.username::text, coalesce(nullif(p.federation_name, ''), p.username::text),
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

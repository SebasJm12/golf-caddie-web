-- Historial en la nube: cualquier miembro que juega, en cualquier celular,
-- arma el mismo historial del grupo (g.history) con lo que ya guardan
-- rounds, round_results y round_archive. Solo agrega una función.
--
-- group_history(p_group_id, p_since): rondas CERRADAS del grupo, de la más
-- vieja a la más nueva, con:
--   round_id, date, course_name, closed_at (updated_at de la ronda),
--   totals    [{player_id, amount, poya_amount}]   (round_results)
--   players   [{id, name, profile_id, guest}]      (jugadores de totals)
--   results   desglose por jugador (round_archive.results)   — solo quien juega
--   snapshot  copia del día (round_archive.snapshot)          — solo quien juega
-- Permisos:
--   - nadie fuera del grupo (salvo el admin) recibe nada;
--   - el observador recibe fecha, campo y totales, pero results y snapshot
--     en null (no ve apuestas), igual que la política de round_archive;
--   - las rondas cerradas antes de la Fase 3 no tienen round_archive: salen
--     con results y snapshot en null y solo sus totales.
CREATE OR REPLACE FUNCTION public.group_history(p_group_id uuid, p_since date DEFAULT NULL)
RETURNS TABLE (
    round_id uuid,
    date date,
    course_name text,
    closed_at timestamp with time zone,
    totals jsonb,
    players jsonb,
    results jsonb,
    snapshot jsonb
)
    LANGUAGE plpgsql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_full boolean;
begin
  if p_group_id is null or not public.can_view_group(p_group_id) then
    return;
  end if;
  -- Mismo permiso que round_archive: miembro que juega o admin.
  v_full := public.is_group_member(p_group_id);
  return query
    select r.id,
           r.date,
           r.course_name,
           r.updated_at,
           coalesce((select jsonb_agg(jsonb_build_object('player_id', rr.player_id, 'amount', rr.amount, 'poya_amount', rr.poya_amount) order by rr.player_id)
                       from public.round_results rr where rr.round_id = r.id), '[]'::jsonb),
           coalesce((select jsonb_agg(jsonb_build_object('id', p.id, 'name', p.name, 'profile_id', p.profile_id, 'guest', p.guest) order by p.id)
                       from public.players p
                      where p.id in (select rr.player_id from public.round_results rr where rr.round_id = r.id)), '[]'::jsonb),
           case when v_full then ra.results end,
           case when v_full then ra.snapshot end
      from public.rounds r
      left join public.round_archive ra on ra.round_id = r.id
     where r.group_id = p_group_id
       and r.status = 'closed'
       and (p_since is null or r.date >= p_since)
     order by r.date, r.updated_at, r.id;
end;
$$;
REVOKE ALL ON FUNCTION public.group_history(uuid, date) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.group_history(uuid, date) TO authenticated, service_role;

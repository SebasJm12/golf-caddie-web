-- Fase 3: al cerrar la jugada se guarda el desglose y una copia del día.
-- round_results sigue con el total (amount) y la Poya (poya_amount), que
-- es lo que ven todos en Totales. El detalle (individuales, parejas,
-- fivesomes, Poya, juegos, ganancias/pérdidas brutas, premio y entrada de
-- Poya, aportación al fondo) y la copia de la config, el campo y la mesa
-- de cada jugador van aquí, solo para miembros que juegan y el admin (el
-- observador no ve apuestas). Solo agrega una tabla y una función.
CREATE TABLE public.round_archive (
    round_id uuid PRIMARY KEY REFERENCES public.rounds(id) ON DELETE CASCADE,
    results jsonb NOT NULL DEFAULT '[]'::jsonb,   -- [{player_id, amount, poya_amount, detail:{...}}]
    snapshot jsonb,                                -- config del día, campo, mesas, jugadores
    created_by uuid DEFAULT auth.uid(),
    created_at timestamp with time zone DEFAULT now() NOT NULL
);
ALTER TABLE public.round_archive ENABLE ROW LEVEL SECURITY;
CREATE POLICY round_archive_select ON public.round_archive FOR SELECT
  USING (public.is_round_member(round_id));
GRANT SELECT ON public.round_archive TO authenticated;
GRANT ALL ON public.round_archive TO service_role;

-- Se llama justo antes de close_round, con la jugada aún abierta. Mismas
-- reglas que close_round: admin o quien abrió la jugada; jugadores del grupo.
CREATE OR REPLACE FUNCTION public.save_round_archive(p_round_id uuid, p_results jsonb, p_snapshot jsonb)
RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_group_id uuid;
  v_created_by uuid;
  v_status text;
begin
  select group_id, created_by, status into v_group_id, v_created_by, v_status from public.rounds where id = p_round_id;
  if v_group_id is null then
    raise exception 'Ronda no encontrada.';
  end if;
  if not public.is_admin() and v_created_by is distinct from auth.uid() then
    raise exception 'Solo el administrador o quien abrió la jugada puede archivar.';
  end if;
  if v_status <> 'open' then
    raise exception 'La ronda ya está cerrada.';
  end if;
  if jsonb_typeof(coalesce(p_results, '[]'::jsonb)) <> 'array' then
    raise exception 'El desglose debe ser una lista.';
  end if;
  if exists (
    select 1 from jsonb_array_elements(coalesce(p_results, '[]'::jsonb)) x
    where not exists (select 1 from public.players p
                      where p.id = (x ->> 'player_id')::uuid and p.group_id = v_group_id)
  ) then
    raise exception 'Hay jugadores en el desglose que no pertenecen al grupo de esta ronda.';
  end if;
  insert into public.round_archive (round_id, results, snapshot, created_by)
  values (p_round_id, coalesce(p_results, '[]'::jsonb), p_snapshot, auth.uid())
  on conflict (round_id) do update
    set results = excluded.results, snapshot = excluded.snapshot, created_by = excluded.created_by, created_at = now();
  return jsonb_build_object('round_id', p_round_id, 'saved', true);
end;
$$;
REVOKE ALL ON FUNCTION public.save_round_archive(uuid, jsonb, jsonb) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.save_round_archive(uuid, jsonb, jsonb) TO authenticated, service_role;

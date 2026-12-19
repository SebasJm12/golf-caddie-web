-- Fase 2: todo a la nube (docs/FLUJO.md).
-- Lo que en 18 EDGE vivía en un solo celular se guarda aquí, una fila por
-- campo (clave). Mezcla por campo: cada celular sube solo las claves que
-- cambió y gana el último en cada una, sin borrar las que no tocó.
--   round_state: config del día que no viajaba (sistema, umbrales, 80%,
--     salida, PCC), doble o nada, parejas, fivesomes, juegos, rayas
--     manuales (sandy/hole out/paraguas) y drinks.
--   group_state: permanente del grupo: ajuste de ventajas acumulado y su
--     historial, fondo (aportación, quién aporta, movimientos) y periodos.
-- El observador no ve ninguna de las dos (solo miembros que juegan y el
-- admin). Las jugadas abiertas le llegan por observer_open_rounds(), que
-- quita las apuestas del cfg.
-- Solo agrega tablas, funciones, políticas y triggers; no toca datos.

-- 1. round_state ---------------------------------------------------------------
CREATE TABLE public.round_state (
    round_id uuid NOT NULL REFERENCES public.rounds(id) ON DELETE CASCADE,
    key text NOT NULL,
    value jsonb,                       -- null = borrado (lápida que viaja a los demás)
    updated_by uuid DEFAULT auth.uid(),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (round_id, key),
    CONSTRAINT round_state_key_check CHECK (char_length(key) BETWEEN 1 AND 200)
);
ALTER TABLE public.round_state ENABLE ROW LEVEL SECURITY;

CREATE POLICY round_state_select ON public.round_state FOR SELECT
  USING (public.is_round_member(round_id));
CREATE POLICY round_state_insert ON public.round_state FOR INSERT
  WITH CHECK (public.is_round_member(round_id) AND NOT public.is_observer()
    AND EXISTS (SELECT 1 FROM public.rounds r WHERE r.id = round_state.round_id AND (r.status = 'open' OR public.is_admin())));
CREATE POLICY round_state_update ON public.round_state FOR UPDATE
  USING (public.is_round_member(round_id) AND NOT public.is_observer()
    AND EXISTS (SELECT 1 FROM public.rounds r WHERE r.id = round_state.round_id AND (r.status = 'open' OR public.is_admin())))
  WITH CHECK (public.is_round_member(round_id) AND NOT public.is_observer());

-- 2. group_state ---------------------------------------------------------------
CREATE TABLE public.group_state (
    group_id uuid NOT NULL REFERENCES public.groups(id) ON DELETE CASCADE,
    key text NOT NULL,
    value jsonb,
    updated_by uuid DEFAULT auth.uid(),
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    PRIMARY KEY (group_id, key),
    CONSTRAINT group_state_key_check CHECK (char_length(key) BETWEEN 1 AND 200)
);
ALTER TABLE public.group_state ENABLE ROW LEVEL SECURITY;

CREATE POLICY group_state_select ON public.group_state FOR SELECT
  USING (public.is_group_member(group_id));
CREATE POLICY group_state_insert ON public.group_state FOR INSERT
  WITH CHECK (public.is_group_member(group_id) AND NOT public.is_observer());
CREATE POLICY group_state_update ON public.group_state FOR UPDATE
  USING (public.is_group_member(group_id) AND NOT public.is_observer())
  WITH CHECK (public.is_group_member(group_id) AND NOT public.is_observer());

-- Fecha de actualización y autor los pone el servidor.
CREATE OR REPLACE FUNCTION public.touch_state_row() RETURNS trigger
    LANGUAGE plpgsql
    SET search_path TO 'public'
    AS $$
begin
  new.updated_at := now();
  new.updated_by := auth.uid();
  return new;
end;
$$;
CREATE TRIGGER round_state_touch BEFORE INSERT OR UPDATE ON public.round_state
  FOR EACH ROW EXECUTE FUNCTION public.touch_state_row();
CREATE TRIGGER group_state_touch BEFORE INSERT OR UPDATE ON public.group_state
  FOR EACH ROW EXECUTE FUNCTION public.touch_state_row();

-- Cerrar o reabrir un periodo: solo el admin (A2). Para los demás se
-- conserva el estado anterior (no se rechaza: el sync no debe fallar).
CREATE OR REPLACE FUNCTION public.guard_group_period() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_closed jsonb;
  v_closed_on jsonb;
begin
  if new.key not like 'period.%' or public.is_admin() or new.value is null then
    return new;
  end if;
  if tg_op = 'UPDATE' and old.value is not null then
    v_closed := coalesce(old.value -> 'closed', 'false'::jsonb);
    v_closed_on := coalesce(old.value -> 'closedOn', 'null'::jsonb);
  else
    v_closed := 'false'::jsonb;
    v_closed_on := 'null'::jsonb;
  end if;
  new.value := jsonb_set(jsonb_set(new.value, '{closed}', v_closed), '{closedOn}', v_closed_on);
  return new;
end;
$$;
CREATE TRIGGER group_state_period_guard BEFORE INSERT OR UPDATE ON public.group_state
  FOR EACH ROW EXECUTE FUNCTION public.guard_group_period();

GRANT SELECT, INSERT, UPDATE ON public.round_state TO authenticated;
GRANT SELECT, INSERT, UPDATE ON public.group_state TO authenticated;
GRANT ALL ON public.round_state TO service_role;
GRANT ALL ON public.group_state TO service_role;

ALTER PUBLICATION supabase_realtime ADD TABLE public.round_state;
ALTER PUBLICATION supabase_realtime ADD TABLE public.group_state;

-- 3. El observador no ve apuestas en el cfg de las jugadas abiertas --------------
-- Lee las abiertas por esta función (cfg sin montos, ventajas, ajustes ni
-- casillas de duelos). Las cerradas las sigue leyendo directo para Totales.
DROP POLICY IF EXISTS rounds_select_member ON public.rounds;
CREATE POLICY rounds_select_member ON public.rounds FOR SELECT
  USING (public.can_view_group(group_id) AND (NOT public.is_observer() OR status = 'closed'));

CREATE OR REPLACE FUNCTION public.observer_open_rounds()
RETURNS TABLE(id uuid, group_id uuid, course_id uuid, course_name text, date date, cfg jsonb, status text, created_at timestamptz, created_by uuid)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select r.id, r.group_id, r.course_id, r.course_name, r.date,
         r.cfg - array['bets', 'adj', 'adjOn', 'duelsOn', 'teamOn', 'playInd', 'playPar', 'chOverride']::text[],
         r.status, r.created_at, r.created_by
  from public.rounds r
  where r.status = 'open' and public.can_view_group(r.group_id)
  order by r.date;
$$;
REVOKE ALL ON FUNCTION public.observer_open_rounds() FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.observer_open_rounds() TO authenticated, service_role;

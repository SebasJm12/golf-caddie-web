-- Corrección de la Fase 2: con rounds_select ocultando las jugadas
-- ABIERTAS al observador, las subconsultas "EXISTS (select ... from rounds
-- where status = ...)" de las políticas corren con su RLS y fallaban: el
-- observador dejó de ver la Poya en vivo. Se usa un helper SECURITY
-- DEFINER para leer el estado de la jugada. Solo funciones y políticas.
CREATE OR REPLACE FUNCTION public.round_status_of(p_round_id uuid) RETURNS text
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select status from public.rounds where id = p_round_id;
$$;
REVOKE ALL ON FUNCTION public.round_status_of(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.round_status_of(uuid) TO authenticated, service_role;

DROP POLICY IF EXISTS bets_select_member ON public.round_bets;
CREATE POLICY bets_select_member ON public.round_bets FOR SELECT
  USING (public.is_round_member(round_id) OR (
    public.is_observer() AND kind = 'poya' AND public.can_view_round(round_id)
    AND public.round_status_of(round_id) = 'open'
  ));

DROP POLICY IF EXISTS results_select_member ON public.round_results;
CREATE POLICY results_select_member ON public.round_results FOR SELECT
  USING (public.is_round_member(round_id) OR (
    public.is_observer() AND public.can_view_round(round_id)
    AND public.round_status_of(round_id) = 'closed'
  ));

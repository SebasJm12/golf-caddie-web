-- Fase 1: cada quien ve solo sus grupos (docs/FLUJO.md).
-- Antes is_group_member ignoraba el grupo: todo aprobado veía y jugaba
-- todos los grupos, y el observador veía todo. Ahora:
--   * is_group_member(g)  = admin, o miembro aprobado que juega (no observador)
--   * can_view_group(g)   = admin, o miembro aprobado (incluye observador)
-- Las escrituras siguen usando is_group_member (mismo sentido que antes);
-- las lecturas usan can_view_group. Entrar a un grupo: crearlo o el link
-- de WhatsApp (?g=<uuid>), que inserta la propia membresía
-- (members_insert_self_or_admin, sin cambios).
-- Además (A2 de 18EDGE-para-unir.md): DQ y corrección de handicap del día
-- solo el admin; Emergencia/Castigo solo el admin o quien abrió la jugada.
-- Solo funciones, políticas y un trigger: no borra ni cambia datos.

-- 1. Funciones de membresía -------------------------------------------------

CREATE OR REPLACE FUNCTION public.is_group_member(p_group_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.is_admin() or (
    public.is_approved() and not public.is_observer() and exists (
      select 1 from public.group_members m
      where m.group_id = p_group_id and m.profile_id = auth.uid()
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
      where m.group_id = p_group_id and m.profile_id = auth.uid()
    )
  );
$$;

CREATE OR REPLACE FUNCTION public.can_view_round(p_round_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.rounds r
    where r.id = p_round_id and public.can_view_group(r.group_id)
  );
$$;

REVOKE ALL ON FUNCTION public.can_view_group(uuid) FROM PUBLIC, anon;
REVOKE ALL ON FUNCTION public.can_view_round(uuid) FROM PUBLIC, anon;
GRANT EXECUTE ON FUNCTION public.can_view_group(uuid) TO authenticated, service_role;
GRANT EXECUTE ON FUNCTION public.can_view_round(uuid) TO authenticated, service_role;

-- 2. Lecturas: solo los grupos propios (el observador ya no ve todo) --------

DROP POLICY IF EXISTS groups_select_member ON public.groups;
CREATE POLICY groups_select_member ON public.groups FOR SELECT
  USING (public.can_view_group(id) OR created_by = auth.uid());

DROP POLICY IF EXISTS members_select_member ON public.group_members;
CREATE POLICY members_select_member ON public.group_members FOR SELECT
  USING (public.can_view_group(group_id) OR profile_id = auth.uid());

DROP POLICY IF EXISTS players_select_member ON public.players;
CREATE POLICY players_select_member ON public.players FOR SELECT
  USING (public.can_view_group(group_id));

DROP POLICY IF EXISTS rounds_select_member ON public.rounds;
CREATE POLICY rounds_select_member ON public.rounds FOR SELECT
  USING (public.can_view_group(group_id));

DROP POLICY IF EXISTS scores_select_member ON public.hole_scores;
CREATE POLICY scores_select_member ON public.hole_scores FOR SELECT
  USING (public.can_view_round(round_id));

-- El observador sigue sin ver apuestas: solo la Poya en vivo de SUS grupos.
DROP POLICY IF EXISTS bets_select_member ON public.round_bets;
CREATE POLICY bets_select_member ON public.round_bets FOR SELECT
  USING (public.is_round_member(round_id) OR (
    public.is_observer() AND kind = 'poya' AND public.can_view_round(round_id)
    AND EXISTS (SELECT 1 FROM public.rounds r WHERE r.id = round_bets.round_id AND r.status = 'open')
  ));

DROP POLICY IF EXISTS results_select_member ON public.round_results;
CREATE POLICY results_select_member ON public.round_results FOR SELECT
  USING (public.is_round_member(round_id) OR (
    public.is_observer() AND public.can_view_round(round_id)
    AND EXISTS (SELECT 1 FROM public.rounds r WHERE r.id = round_results.round_id AND r.status = 'closed')
  ));

-- 3. DQ, Emergencia/Castigo y corrección de handicap del día -----------------
-- Viven en rounds.cfg (dq, exit, chOverride). La app ya las limita en la
-- pantalla; aquí se hace cumplir en el servidor. No se rechaza la escritura
-- (el sync fusiona cfg completo y fallaría): se conserva el valor anterior.

CREATE OR REPLACE FUNCTION public.guard_round_privileged_cfg() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_admin boolean := public.is_admin();
  v_creator boolean;
  k text;
begin
  if v_admin then
    return new;
  end if;
  if tg_op = 'INSERT' then
    v_creator := new.created_by is not distinct from auth.uid();
  else
    v_creator := old.created_by is not distinct from auth.uid();
  end if;
  new.cfg := coalesce(new.cfg, '{}'::jsonb);
  foreach k in array array['dq', 'chOverride', 'exit'] loop
    if k = 'exit' and v_creator then
      continue;
    end if;
    if tg_op = 'INSERT' or not (old.cfg ? k) then
      new.cfg := new.cfg - k;
    else
      new.cfg := jsonb_set(new.cfg, array[k], old.cfg -> k);
    end if;
  end loop;
  return new;
end;
$$;

DROP TRIGGER IF EXISTS rounds_privileged_cfg ON public.rounds;
CREATE TRIGGER rounds_privileged_cfg BEFORE INSERT OR UPDATE ON public.rounds
  FOR EACH ROW EXECUTE FUNCTION public.guard_round_privileged_cfg();

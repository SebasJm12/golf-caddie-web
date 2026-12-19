-- La app hace upsert de la membresía (ensureMembership / joinGroupByLink).
-- Si la fila ya existe, Postgres pide permiso de UPDATE y, sin política,
-- respondía 403 en cada sync (la app lo ignoraba, pero llenaba la consola).
-- Mismas condiciones que el alta: uno mismo, el admin, o un miembro que
-- agrega a un jugador aprobado. Solo agrega una política.
CREATE POLICY members_update_self_or_admin ON public.group_members FOR UPDATE
  USING (public.is_admin() OR profile_id = auth.uid()
    OR (public.is_group_member(group_id) AND public.is_approved() AND public.is_approved_player(profile_id)))
  WITH CHECK (public.is_admin() OR (profile_id = auth.uid() AND public.is_approved())
    OR (public.is_group_member(group_id) AND public.is_approved() AND public.is_approved_player(profile_id)));
GRANT UPDATE ON public.group_members TO authenticated;

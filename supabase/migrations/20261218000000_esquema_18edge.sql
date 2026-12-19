-- 18 EDGE -> Golf Caddie: solo esquema public, sacado del dump en vivo (2026-12-18).
-- Sin la regla max6 (scores_round_max_six / enforce_round_max_players): la correcta es 6 por foursome y la controla la app.
-- No trae auth/storage/realtime: ya existen en cualquier proyecto Supabase.
SET check_function_bodies = false;

-- EXTENSION: citext
CREATE EXTENSION IF NOT EXISTS citext WITH SCHEMA public;

-- COMMENT: EXTENSION citext
COMMENT ON EXTENSION citext IS 'data type for case-insensitive character strings';

-- FUNCTION: close_round(uuid, jsonb)
CREATE FUNCTION public.close_round(p_round_id uuid, p_results jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_group_id uuid;
  v_created_by uuid;
  v_player_count int;
  v_recorder_count int;
  v_total numeric(12, 2);
  v_item jsonb;
  v_player_id uuid;
  v_amount numeric(12, 2);
  v_poya numeric(12, 2);
begin
  select group_id, created_by into v_group_id, v_created_by from public.rounds where id = p_round_id;
  if v_group_id is null then
    raise exception 'Ronda no encontrada.';
  end if;
  if not public.is_admin() and v_created_by is distinct from auth.uid() then
    raise exception 'Solo el administrador o quien abrió la jugada puede archivar.';
  end if;
  if exists (select 1 from public.rounds where id = p_round_id and status <> 'open') then
    raise exception 'La ronda ya está cerrada.';
  end if;

  select count(distinct player_id), count(distinct recorder_profile_id)
    into v_player_count, v_recorder_count
    from public.hole_scores where round_id = p_round_id;
  if coalesce(v_player_count, 0) >= 5 and coalesce(v_recorder_count, 0) < 2 then
    raise exception 'Con 5 o 6 jugadores deben registrar los scores al menos 2 jugadores.';
  end if;

  select coalesce(sum((x ->> 'amount')::numeric), 0) into v_total
    from jsonb_array_elements(p_results) x;
  if abs(v_total) > 1 then
    raise exception 'El cuadre no da cero (total: %). Revisa los totales antes de archivar.', v_total;
  end if;

  -- Cada jugador del resultado debe ser de ESTE grupo (antes no se validaba).
  if exists (
    select 1 from jsonb_array_elements(p_results) x
    where not exists (select 1 from public.players p
                      where p.id = (x ->> 'player_id')::uuid and p.group_id = v_group_id)
  ) then
    raise exception 'Hay jugadores en el resultado que no pertenecen al grupo de esta ronda.';
  end if;

  for v_item in select * from jsonb_array_elements(p_results) loop
    v_player_id := (v_item ->> 'player_id')::uuid;
    v_amount := coalesce((v_item ->> 'amount')::numeric, 0);
    v_poya := coalesce((v_item ->> 'poya_amount')::numeric, 0);
    insert into public.round_results (round_id, player_id, amount, poya_amount)
    values (p_round_id, v_player_id, v_amount, v_poya)
    on conflict (round_id, player_id)
      do update set amount = excluded.amount, poya_amount = excluded.poya_amount;
  end loop;

  update public.players p
    set guest_rounds = p.guest_rounds + 1
    from public.round_results rr
    where rr.round_id = p_round_id and rr.player_id = p.id and p.guest = true;

  update public.rounds set status = 'closed' where id = p_round_id;

  return jsonb_build_object(
    'round_id', p_round_id,
    'status', 'closed',
    'players', coalesce(v_player_count, 0),
    'recorders', coalesce(v_recorder_count, 0),
    'total', v_total
  );
end;
$$;

-- FUNCTION: enforce_recorder_limit()
CREATE FUNCTION public.enforce_recorder_limit() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
declare
  v_distinct int;
begin
  if new.recorder_profile_id is null then
    return new;
  end if;
  select count(distinct player_id) into v_distinct
    from public.hole_scores
    where round_id = new.round_id
      and recorder_profile_id = new.recorder_profile_id
      and player_id <> new.player_id;
  if v_distinct >= 4 then
    raise exception 'Un jugador puede registrar los scores de como máximo 4 jugadores por ronda.';
  end if;
  return new;
end;
$$;

-- FUNCTION: get_player_directory()
CREATE FUNCTION public.get_player_directory() RETURNS TABLE(profile_id uuid, username text, federation_name text, handicap_index numeric)
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
          select p.id, p.username::text, p.federation_name, p.handicap_index
            from public.profiles p
              where p.status = 'approved'
                  and p.role in ('player', 'admin')
                      and exists (
                            select 1 from public.profiles me
                                  where me.id = auth.uid() and me.status = 'approved'
                                      )
                                        order by p.federation_name;
                                        $$;

-- FUNCTION: handle_new_user()
CREATE FUNCTION public.handle_new_user() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $_$
declare
  v_username text;
  v_federation text;
  v_handicap numeric(4, 1);
  v_role text;
  v_suffix int := 0;
begin
  v_username := lower(trim(coalesce(new.raw_user_meta_data ->> 'username', '')));
  v_federation := trim(coalesce(new.raw_user_meta_data ->> 'federation_name', ''));
  v_role := lower(trim(coalesce(new.raw_user_meta_data ->> 'role', 'player')));
  if v_role not in ('player', 'observer') then
    v_role := 'player';
  end if;
  if nullif(trim(coalesce(new.raw_user_meta_data ->> 'handicap_index', '')), '') is null then
    v_handicap := null;
  else
    -- La app ya convierte coma a punto, pero se acepta coma por si el
    -- registro llega por otro cliente.
    v_handicap := (replace(new.raw_user_meta_data ->> 'handicap_index', ',', '.'))::numeric;
  end if;
  if v_role = 'player' and v_handicap is null then
    v_handicap := 0;
  end if;

  if v_username = '' then
    v_username := 'jugador_' || substr(new.id::text, 1, 8);
  end if;
  if v_federation = '' then
    v_federation := coalesce(new.email, 'Jugador');
  end if;

  loop
    begin
      insert into public.profiles
        (id, username, federation_name, handicap_index, email, role, status)
      values
        (new.id, v_username, v_federation, v_handicap, new.email, v_role, 'pending');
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

-- FUNCTION: is_admin()
CREATE FUNCTION public.is_admin() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select (auth.jwt() ->> 'role') = 'service_role'
       or exists (
           select 1 from public.profiles
               where id = auth.uid() and role = 'admin' and status = 'approved'
                 );
                 $$;

-- FUNCTION: is_approved()
CREATE FUNCTION public.is_approved() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and status = 'approved'
      and (expires_at is null or expires_at > now())
  );
$$;

-- FUNCTION: is_approved_player(uuid)
CREATE FUNCTION public.is_approved_player(p_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.profiles
    where id = p_id and status = 'approved' and role in ('player','admin')
  );
$$;

-- FUNCTION: is_group_member(uuid)
CREATE FUNCTION public.is_group_member(p_group_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select public.is_admin() or (public.is_approved() and not public.is_observer());
$$;

-- FUNCTION: is_observer()
CREATE FUNCTION public.is_observer() RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.profiles
    where id = auth.uid()
      and role = 'observer'
      and status = 'approved'
      and (expires_at is null or expires_at > now())
  );
$$;

-- FUNCTION: is_round_member(uuid)
CREATE FUNCTION public.is_round_member(p_round_id uuid) RETURNS boolean
    LANGUAGE sql STABLE SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
  select exists (
    select 1 from public.rounds r
    where r.id = p_round_id and public.is_group_member(r.group_id)
  );
$$;

-- FUNCTION: link_guest_scores(uuid)
CREATE FUNCTION public.link_guest_scores(p_profile_id uuid) RETURNS integer
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_name text;
  v_count int;
begin
  if public.is_observer() then
    raise exception 'El modo observador es solo de lectura: no puedes vincular scores de invitado.';
  end if;

  select federation_name into v_name from public.profiles where id = p_profile_id;
  if v_name is null then
    raise exception 'Profile no encontrado.';
  end if;
  if auth.uid() <> p_profile_id and not public.is_admin() then
    raise exception 'Solo el propio jugador o el administrador pueden vincular sus scores de invitado.';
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
end;
$$;

-- FUNCTION: prevent_profile_privilege_change()
CREATE FUNCTION public.prevent_profile_privilege_change() RETURNS trigger
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
begin
  if new.status is distinct from old.status
     or new.role is distinct from old.role
     or new.expires_at is distinct from old.expires_at
     or new.approved_by is distinct from old.approved_by
     or new.approved_at is distinct from old.approved_at
     or new.email is distinct from old.email
     or new.federation_name is distinct from old.federation_name then
    if not public.is_admin() then
      raise exception 'Solo el administrador puede cambiar el estado, rol, nombre de Federación o vigencia de un jugador.';
    end if;
  end if;
  return new;
end $$;

-- FUNCTION: touch_updated_at()
CREATE FUNCTION public.touch_updated_at() RETURNS trigger
    LANGUAGE plpgsql
    AS $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- FUNCTION: upsert_poya_state(uuid, jsonb)
CREATE FUNCTION public.upsert_poya_state(p_round_id uuid, p_payload jsonb) RETURNS jsonb
    LANGUAGE plpgsql SECURITY DEFINER
    SET search_path TO 'public'
    AS $$
declare
  v_group_id uuid;
begin
  if public.is_observer() then
    raise exception 'El modo observador es solo de lectura: no puedes subir el estado de la Poya.';
  end if;
  if p_payload is null or jsonb_typeof(p_payload) <> 'object' then
    raise exception 'El estado de la Poya debe ser un objeto JSON.';
  end if;

  select group_id into v_group_id from public.rounds where id = p_round_id;
  if v_group_id is null then
    raise exception 'Ronda no encontrada.';
  end if;
  if not public.is_group_member(v_group_id) then
    raise exception 'No eres miembro del grupo de esta ronda.';
  end if;
  if exists (select 1 from public.rounds where id = p_round_id and status <> 'open') then
    raise exception 'La ronda ya está cerrada.';
  end if;

  insert into public.round_bets (round_id, kind, payload, created_by)
  values (p_round_id, 'poya', p_payload, auth.uid())
  on conflict (round_id) where kind = 'poya'
    do update set payload = excluded.payload, created_by = excluded.created_by;

  return jsonb_build_object(
    'round_id', p_round_id,
    'kind', 'poya',
    'updated_at', now()
  );
end;
$$;

-- TABLE: admin_actions
CREATE TABLE public.admin_actions (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    admin_id uuid NOT NULL,
    target_profile_id uuid NOT NULL,
    action text NOT NULL,
    note text,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT admin_actions_action_check CHECK ((action = ANY (ARRAY['approve'::text, 'reject'::text, 'suspend'::text, 'reactivate'::text, 'role_change'::text])))
);

-- TABLE: courses
CREATE TABLE public.courses (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    par integer[] NOT NULL,
    vent integer[] NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT courses_par_check CHECK ((array_length(par, 1) = 18)),
    CONSTRAINT courses_vent_check CHECK ((array_length(vent, 1) = 18))
);

-- TABLE: group_members
CREATE TABLE public.group_members (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    group_id uuid NOT NULL,
    profile_id uuid NOT NULL,
    joined_at timestamp with time zone DEFAULT now() NOT NULL
);

-- TABLE: groups
CREATE TABLE public.groups (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    name text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- TABLE: hole_scores
CREATE TABLE public.hole_scores (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    player_id uuid NOT NULL,
    hole integer NOT NULL,
    gross integer,
    units integer DEFAULT 0 NOT NULL,
    hoyeses integer,
    recorder_profile_id uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT hole_scores_gross_check CHECK (((gross IS NULL) OR ((gross >= 1) AND (gross <= 20)))),
    CONSTRAINT hole_scores_hole_check CHECK (((hole >= 1) AND (hole <= 18)))
);

-- TABLE: players
CREATE TABLE public.players (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    profile_id uuid,
    group_id uuid NOT NULL,
    name text NOT NULL,
    hp numeric(4,1) DEFAULT 0 NOT NULL,
    guest boolean DEFAULT false NOT NULL,
    guest_rounds integer DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT players_guest_rounds_check CHECK ((guest_rounds >= 0))
);

-- TABLE: profiles
CREATE TABLE public.profiles (
    id uuid NOT NULL,
    username public.citext NOT NULL,
    federation_name text NOT NULL,
    handicap_index numeric(4,1) DEFAULT 0,
    email public.citext NOT NULL,
    role text DEFAULT 'player'::text NOT NULL,
    status text DEFAULT 'pending'::text NOT NULL,
    approved_by uuid,
    approved_at timestamp with time zone,
    expires_at timestamp with time zone,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT profiles_handicap_index_check CHECK (((handicap_index >= ('-5'::integer)::numeric) AND (handicap_index <= (54)::numeric))),
    CONSTRAINT profiles_role_check CHECK ((role = ANY (ARRAY['admin'::text, 'player'::text, 'observer'::text]))),
    CONSTRAINT profiles_status_check CHECK ((status = ANY (ARRAY['pending'::text, 'approved'::text, 'suspended'::text, 'rejected'::text])))
);

-- COMMENT: TABLE profiles
COMMENT ON TABLE public.profiles IS 'Jugadores registrados. status=pending hasta que Paco (admin) los aprueba. role=admin solo para Paco.';

-- COMMENT: COLUMN profiles.handicap_index
COMMENT ON COLUMN public.profiles.handicap_index IS 'Handicap índice global del jugador. NULL = sin handicap (observador: opcional; el jugador lo captura al darse de alta).';

-- TABLE: round_bets
CREATE TABLE public.round_bets (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    kind text NOT NULL,
    payload jsonb DEFAULT '{}'::jsonb NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT round_bets_kind_check CHECK ((kind = ANY (ARRAY['duelo'::text, 'bestball'::text, 'poya'::text, 'drinks'::text, 'dobles'::text])))
);

-- TABLE: round_results
CREATE TABLE public.round_results (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    round_id uuid NOT NULL,
    player_id uuid NOT NULL,
    amount numeric(12,2) DEFAULT 0 NOT NULL,
    poya_amount numeric(12,2) DEFAULT 0 NOT NULL,
    created_at timestamp with time zone DEFAULT now() NOT NULL
);

-- TABLE: rounds
CREATE TABLE public.rounds (
    id uuid DEFAULT gen_random_uuid() NOT NULL,
    group_id uuid NOT NULL,
    course_id uuid,
    course_name text,
    date date DEFAULT CURRENT_DATE NOT NULL,
    cfg jsonb DEFAULT '{}'::jsonb NOT NULL,
    status text DEFAULT 'open'::text NOT NULL,
    created_by uuid,
    created_at timestamp with time zone DEFAULT now() NOT NULL,
    updated_at timestamp with time zone DEFAULT now() NOT NULL,
    CONSTRAINT rounds_status_check CHECK ((status = ANY (ARRAY['open'::text, 'closed'::text])))
);

-- VIEW: v_final_round_totals
CREATE VIEW public.v_final_round_totals WITH (security_invoker='true') AS
 SELECT r.id AS round_id,
    r.group_id,
    g.name AS group_name,
    r.date AS round_date,
    r.course_name,
    (EXTRACT(year FROM r.date))::integer AS year,
    rr.player_id,
    p.name AS player_name,
    rr.amount AS total_amount,
    rr.poya_amount AS total_poya
   FROM (((public.round_results rr
     JOIN public.rounds r ON ((r.id = rr.round_id)))
     JOIN public.groups g ON ((g.id = r.group_id)))
     JOIN public.players p ON ((p.id = rr.player_id)))
  WHERE (r.status = 'closed'::text);

-- COMMENT: VIEW v_final_round_totals
COMMENT ON VIEW public.v_final_round_totals IS 'Totales finales por ronda cerrada (neto por jugador + Poya), sin desglose por apuesta. Legible por cualquier usuario aprobado, incluido el observador: al archivar la ronda, TODOS ven estos totales. En vivo (ronda abierta) no hay filas que leer.';

-- VIEW: v_group_money_leaders
CREATE VIEW public.v_group_money_leaders WITH (security_invoker='true') AS
 SELECT r.group_id,
    g.name AS group_name,
    (EXTRACT(year FROM r.date))::integer AS year,
    rr.player_id,
    p.name AS player_name,
    count(DISTINCT r.id) AS rounds_played,
    sum(rr.amount) AS total_amount,
    sum(rr.poya_amount) AS total_poya
   FROM (((public.round_results rr
     JOIN public.rounds r ON ((r.id = rr.round_id)))
     JOIN public.players p ON ((p.id = rr.player_id)))
     JOIN public.groups g ON ((g.id = r.group_id)))
  WHERE (r.status = 'closed'::text)
  GROUP BY r.group_id, g.name, (EXTRACT(year FROM r.date)), rr.player_id, p.name;

-- COMMENT: VIEW v_group_money_leaders
COMMENT ON VIEW public.v_group_money_leaders IS 'Money leaders POR GRUPO y por año (rondas cerradas): neto y Poya acumulados por jugador. Totales sin desglose por apuesta. Legible por cualquier usuario aprobado, incluido el observador: al final de cada ronda, TODOS ven los totales de cada grupo.';

-- VIEW: v_my_profile
CREATE VIEW public.v_my_profile WITH (security_invoker='true') AS
 SELECT pl.profile_id,
    max(pl.name) AS player_name,
    (EXTRACT(year FROM r.date))::integer AS year,
    count(DISTINCT r.id) AS rounds_played,
    count(DISTINCT r.group_id) AS groups_played,
    sum(rr.amount) AS total_amount,
    sum(rr.poya_amount) AS total_poya,
    jsonb_agg(DISTINCT jsonb_build_object('group_id', r.group_id, 'group_name', g.name, 'amount', sub.amount, 'rounds', sub.rounds)) FILTER (WHERE (sub.group_id IS NOT NULL)) AS by_group
   FROM ((((public.round_results rr
     JOIN public.rounds r ON ((r.id = rr.round_id)))
     JOIN public.players pl ON ((pl.id = rr.player_id)))
     JOIN public.groups g ON ((g.id = r.group_id)))
     LEFT JOIN ( SELECT r2.group_id,
            rr2.player_id,
            (EXTRACT(year FROM r2.date))::integer AS year,
            sum(rr2.amount) AS amount,
            count(*) AS rounds
           FROM (public.round_results rr2
             JOIN public.rounds r2 ON ((r2.id = rr2.round_id)))
          WHERE (r2.status = 'closed'::text)
          GROUP BY r2.group_id, rr2.player_id, (EXTRACT(year FROM r2.date))) sub ON (((sub.group_id = r.group_id) AND (sub.player_id = rr.player_id) AND ((sub.year)::numeric = EXTRACT(year FROM r.date)))))
  WHERE ((r.status = 'closed'::text) AND (pl.profile_id IS NOT NULL))
  GROUP BY pl.profile_id, (EXTRACT(year FROM r.date));

-- COMMENT: VIEW v_my_profile
COMMENT ON VIEW public.v_my_profile IS 'Total personal del año por profile (todas las rondas cerradas de todos sus grupos), con desglose por grupo. Totales sin desglose por apuesta. Legible por cualquier usuario aprobado, incluido el observador: al final de cada ronda, TODOS ven los acumulados del año.';

-- VIEW: v_round_player_totals
CREATE VIEW public.v_round_player_totals WITH (security_invoker='true') AS
 SELECT round_id,
    player_id,
    count(DISTINCT hole) AS holes_played,
    sum(gross) AS total_gross,
    sum(units) AS total_units,
    sum(COALESCE(hoyeses, 0)) AS total_hoyeses,
    count(DISTINCT recorder_profile_id) AS recorders
   FROM public.hole_scores hs
  GROUP BY round_id, player_id;

-- CONSTRAINT: admin_actions admin_actions_pkey
ALTER TABLE ONLY public.admin_actions
    ADD CONSTRAINT admin_actions_pkey PRIMARY KEY (id);

-- CONSTRAINT: courses courses_name_key
ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_name_key UNIQUE (name);

-- CONSTRAINT: courses courses_pkey
ALTER TABLE ONLY public.courses
    ADD CONSTRAINT courses_pkey PRIMARY KEY (id);

-- CONSTRAINT: group_members group_members_group_id_profile_id_key
ALTER TABLE ONLY public.group_members
    ADD CONSTRAINT group_members_group_id_profile_id_key UNIQUE (group_id, profile_id);

-- CONSTRAINT: group_members group_members_pkey
ALTER TABLE ONLY public.group_members
    ADD CONSTRAINT group_members_pkey PRIMARY KEY (id);

-- CONSTRAINT: groups groups_pkey
ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_pkey PRIMARY KEY (id);

-- CONSTRAINT: hole_scores hole_scores_pkey
ALTER TABLE ONLY public.hole_scores
    ADD CONSTRAINT hole_scores_pkey PRIMARY KEY (id);

-- CONSTRAINT: hole_scores hole_scores_round_id_player_id_hole_key
ALTER TABLE ONLY public.hole_scores
    ADD CONSTRAINT hole_scores_round_id_player_id_hole_key UNIQUE (round_id, player_id, hole);

-- CONSTRAINT: players players_pkey
ALTER TABLE ONLY public.players
    ADD CONSTRAINT players_pkey PRIMARY KEY (id);

-- CONSTRAINT: profiles profiles_email_key
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_email_key UNIQUE (email);

-- CONSTRAINT: profiles profiles_pkey
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_pkey PRIMARY KEY (id);

-- CONSTRAINT: profiles profiles_username_key
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_username_key UNIQUE (username);

-- CONSTRAINT: round_bets round_bets_pkey
ALTER TABLE ONLY public.round_bets
    ADD CONSTRAINT round_bets_pkey PRIMARY KEY (id);

-- CONSTRAINT: round_results round_results_pkey
ALTER TABLE ONLY public.round_results
    ADD CONSTRAINT round_results_pkey PRIMARY KEY (id);

-- CONSTRAINT: round_results round_results_round_id_player_id_key
ALTER TABLE ONLY public.round_results
    ADD CONSTRAINT round_results_round_id_player_id_key UNIQUE (round_id, player_id);

-- CONSTRAINT: rounds rounds_pkey
ALTER TABLE ONLY public.rounds
    ADD CONSTRAINT rounds_pkey PRIMARY KEY (id);

-- INDEX: admin_actions_target_idx
CREATE INDEX admin_actions_target_idx ON public.admin_actions USING btree (target_profile_id, created_at DESC);

-- INDEX: hole_scores_recorder_idx
CREATE INDEX hole_scores_recorder_idx ON public.hole_scores USING btree (round_id, recorder_profile_id);

-- INDEX: hole_scores_round_idx
CREATE INDEX hole_scores_round_idx ON public.hole_scores USING btree (round_id);

-- INDEX: players_one_row_per_profile_per_group
CREATE UNIQUE INDEX players_one_row_per_profile_per_group ON public.players USING btree (group_id, profile_id) WHERE (profile_id IS NOT NULL);

-- INDEX: round_bets_one_poya_per_round
CREATE UNIQUE INDEX round_bets_one_poya_per_round ON public.round_bets USING btree (round_id) WHERE (kind = 'poya'::text);

-- INDEX: round_bets_round_idx
CREATE INDEX round_bets_round_idx ON public.round_bets USING btree (round_id);

-- INDEX: round_results_player_idx
CREATE INDEX round_results_player_idx ON public.round_results USING btree (player_id);

-- TRIGGER: users on_auth_user_created
CREATE TRIGGER on_auth_user_created AFTER INSERT ON auth.users FOR EACH ROW EXECUTE FUNCTION public.handle_new_user();

-- TRIGGER: hole_scores hole_scores_touch
CREATE TRIGGER hole_scores_touch BEFORE UPDATE ON public.hole_scores FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- TRIGGER: profiles profiles_privilege_guard
CREATE TRIGGER profiles_privilege_guard BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.prevent_profile_privilege_change();

-- TRIGGER: profiles profiles_touch
CREATE TRIGGER profiles_touch BEFORE UPDATE ON public.profiles FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- TRIGGER: rounds rounds_touch
CREATE TRIGGER rounds_touch BEFORE UPDATE ON public.rounds FOR EACH ROW EXECUTE FUNCTION public.touch_updated_at();

-- TRIGGER: hole_scores scores_recorder_limit
CREATE TRIGGER scores_recorder_limit BEFORE INSERT ON public.hole_scores FOR EACH ROW EXECUTE FUNCTION public.enforce_recorder_limit();

-- FK CONSTRAINT: admin_actions admin_actions_admin_id_fkey
ALTER TABLE ONLY public.admin_actions
    ADD CONSTRAINT admin_actions_admin_id_fkey FOREIGN KEY (admin_id) REFERENCES public.profiles(id);

-- FK CONSTRAINT: admin_actions admin_actions_target_profile_id_fkey
ALTER TABLE ONLY public.admin_actions
    ADD CONSTRAINT admin_actions_target_profile_id_fkey FOREIGN KEY (target_profile_id) REFERENCES public.profiles(id);

-- FK CONSTRAINT: group_members group_members_group_id_fkey
ALTER TABLE ONLY public.group_members
    ADD CONSTRAINT group_members_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;

-- FK CONSTRAINT: group_members group_members_profile_id_fkey
ALTER TABLE ONLY public.group_members
    ADD CONSTRAINT group_members_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE CASCADE;

-- FK CONSTRAINT: groups groups_created_by_fkey
ALTER TABLE ONLY public.groups
    ADD CONSTRAINT groups_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);

-- FK CONSTRAINT: hole_scores hole_scores_player_id_fkey
ALTER TABLE ONLY public.hole_scores
    ADD CONSTRAINT hole_scores_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

-- FK CONSTRAINT: hole_scores hole_scores_recorder_profile_id_fkey
ALTER TABLE ONLY public.hole_scores
    ADD CONSTRAINT hole_scores_recorder_profile_id_fkey FOREIGN KEY (recorder_profile_id) REFERENCES public.profiles(id);

-- FK CONSTRAINT: hole_scores hole_scores_round_id_fkey
ALTER TABLE ONLY public.hole_scores
    ADD CONSTRAINT hole_scores_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.rounds(id) ON DELETE CASCADE;

-- FK CONSTRAINT: players players_group_id_fkey
ALTER TABLE ONLY public.players
    ADD CONSTRAINT players_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;

-- FK CONSTRAINT: players players_profile_id_fkey
ALTER TABLE ONLY public.players
    ADD CONSTRAINT players_profile_id_fkey FOREIGN KEY (profile_id) REFERENCES public.profiles(id) ON DELETE SET NULL;

-- FK CONSTRAINT: profiles profiles_approved_by_fkey
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_approved_by_fkey FOREIGN KEY (approved_by) REFERENCES public.profiles(id);

-- FK CONSTRAINT: profiles profiles_id_fkey
ALTER TABLE ONLY public.profiles
    ADD CONSTRAINT profiles_id_fkey FOREIGN KEY (id) REFERENCES auth.users(id) ON DELETE CASCADE;

-- FK CONSTRAINT: round_bets round_bets_created_by_fkey
ALTER TABLE ONLY public.round_bets
    ADD CONSTRAINT round_bets_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);

-- FK CONSTRAINT: round_bets round_bets_round_id_fkey
ALTER TABLE ONLY public.round_bets
    ADD CONSTRAINT round_bets_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.rounds(id) ON DELETE CASCADE;

-- FK CONSTRAINT: round_results round_results_player_id_fkey
ALTER TABLE ONLY public.round_results
    ADD CONSTRAINT round_results_player_id_fkey FOREIGN KEY (player_id) REFERENCES public.players(id) ON DELETE CASCADE;

-- FK CONSTRAINT: round_results round_results_round_id_fkey
ALTER TABLE ONLY public.round_results
    ADD CONSTRAINT round_results_round_id_fkey FOREIGN KEY (round_id) REFERENCES public.rounds(id) ON DELETE CASCADE;

-- FK CONSTRAINT: rounds rounds_course_id_fkey
ALTER TABLE ONLY public.rounds
    ADD CONSTRAINT rounds_course_id_fkey FOREIGN KEY (course_id) REFERENCES public.courses(id);

-- FK CONSTRAINT: rounds rounds_created_by_fkey
ALTER TABLE ONLY public.rounds
    ADD CONSTRAINT rounds_created_by_fkey FOREIGN KEY (created_by) REFERENCES public.profiles(id);

-- FK CONSTRAINT: rounds rounds_group_id_fkey
ALTER TABLE ONLY public.rounds
    ADD CONSTRAINT rounds_group_id_fkey FOREIGN KEY (group_id) REFERENCES public.groups(id) ON DELETE CASCADE;

-- ROW SECURITY: admin_actions
ALTER TABLE public.admin_actions ENABLE ROW LEVEL SECURITY;

-- POLICY: admin_actions admin_actions_admin_only
CREATE POLICY admin_actions_admin_only ON public.admin_actions USING (public.is_admin()) WITH CHECK (public.is_admin());

-- POLICY: round_bets bets_insert_member
CREATE POLICY bets_insert_member ON public.round_bets FOR INSERT WITH CHECK ((public.is_round_member(round_id) AND public.is_approved() AND (NOT public.is_observer()) AND (created_by = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.rounds r
  WHERE ((r.id = round_bets.round_id) AND (r.status = 'open'::text))))));

-- POLICY: round_bets bets_select_member
CREATE POLICY bets_select_member ON public.round_bets FOR SELECT USING ((public.is_round_member(round_id) OR (public.is_observer() AND (kind = 'poya'::text) AND (EXISTS ( SELECT 1
   FROM public.rounds r
  WHERE ((r.id = round_bets.round_id) AND (r.status = 'open'::text)))))));

-- ROW SECURITY: courses
ALTER TABLE public.courses ENABLE ROW LEVEL SECURITY;

-- POLICY: courses courses_select_approved
CREATE POLICY courses_select_approved ON public.courses FOR SELECT USING ((public.is_approved() OR public.is_admin()));

-- POLICY: courses courses_write_admin
CREATE POLICY courses_write_admin ON public.courses USING (public.is_admin()) WITH CHECK (public.is_admin());

-- ROW SECURITY: group_members
ALTER TABLE public.group_members ENABLE ROW LEVEL SECURITY;

-- ROW SECURITY: groups
ALTER TABLE public.groups ENABLE ROW LEVEL SECURITY;

-- POLICY: groups groups_insert_approved
CREATE POLICY groups_insert_approved ON public.groups FOR INSERT WITH CHECK ((public.is_approved() AND (NOT public.is_observer()) AND (created_by = auth.uid())));

-- POLICY: groups groups_select_member
CREATE POLICY groups_select_member ON public.groups FOR SELECT USING ((public.is_group_member(id) OR public.is_observer()));

-- POLICY: groups groups_update_admin_or_creator
CREATE POLICY groups_update_admin_or_creator ON public.groups FOR UPDATE USING (((public.is_admin() OR (created_by = auth.uid())) AND (NOT public.is_observer()))) WITH CHECK (((public.is_admin() OR (created_by = auth.uid())) AND (NOT public.is_observer())));

-- ROW SECURITY: hole_scores
ALTER TABLE public.hole_scores ENABLE ROW LEVEL SECURITY;

-- POLICY: group_members members_delete_admin
CREATE POLICY members_delete_admin ON public.group_members FOR DELETE USING (public.is_admin());

-- POLICY: group_members members_insert_self_or_admin
CREATE POLICY members_insert_self_or_admin ON public.group_members FOR INSERT WITH CHECK ((public.is_admin() OR ((profile_id = auth.uid()) AND public.is_approved()) OR (public.is_group_member(group_id) AND public.is_approved() AND public.is_approved_player(profile_id))));

-- POLICY: group_members members_select_member
CREATE POLICY members_select_member ON public.group_members FOR SELECT USING ((public.is_group_member(group_id) OR public.is_observer()));

-- ROW SECURITY: players
ALTER TABLE public.players ENABLE ROW LEVEL SECURITY;

-- POLICY: players players_delete_admin
CREATE POLICY players_delete_admin ON public.players FOR DELETE USING (public.is_admin());

-- POLICY: players players_insert_member
CREATE POLICY players_insert_member ON public.players FOR INSERT WITH CHECK ((public.is_group_member(group_id) AND public.is_approved() AND ((profile_id IS NULL) OR (profile_id = auth.uid()) OR public.is_admin() OR public.is_approved_player(profile_id))));

-- POLICY: players players_select_member
CREATE POLICY players_select_member ON public.players FOR SELECT USING ((public.is_group_member(group_id) OR public.is_observer()));

-- POLICY: players players_update_member
CREATE POLICY players_update_member ON public.players FOR UPDATE USING ((public.is_group_member(group_id) AND public.is_approved() AND (NOT public.is_observer()))) WITH CHECK ((public.is_group_member(group_id) AND public.is_approved() AND (NOT public.is_observer())));

-- ROW SECURITY: profiles
ALTER TABLE public.profiles ENABLE ROW LEVEL SECURITY;

-- POLICY: profiles profiles_select_own_or_admin
CREATE POLICY profiles_select_own_or_admin ON public.profiles FOR SELECT USING (((id = auth.uid()) OR public.is_admin()));

-- POLICY: profiles profiles_update_own
CREATE POLICY profiles_update_own ON public.profiles FOR UPDATE USING ((((id = auth.uid()) AND (NOT public.is_observer())) OR public.is_admin())) WITH CHECK ((((id = auth.uid()) AND (NOT public.is_observer())) OR public.is_admin()));

-- POLICY: round_results results_select_member
CREATE POLICY results_select_member ON public.round_results FOR SELECT USING ((public.is_round_member(round_id) OR (public.is_observer() AND (EXISTS ( SELECT 1
   FROM public.rounds r
  WHERE ((r.id = round_results.round_id) AND (r.status = 'closed'::text)))))));

-- ROW SECURITY: round_bets
ALTER TABLE public.round_bets ENABLE ROW LEVEL SECURITY;

-- ROW SECURITY: round_results
ALTER TABLE public.round_results ENABLE ROW LEVEL SECURITY;

-- ROW SECURITY: rounds
ALTER TABLE public.rounds ENABLE ROW LEVEL SECURITY;

-- POLICY: rounds rounds_delete_member
CREATE POLICY rounds_delete_member ON public.rounds FOR DELETE USING (((status = 'open'::text) AND ((created_by = auth.uid()) OR public.is_admin()) AND public.is_approved() AND (NOT public.is_observer())));

-- POLICY: rounds rounds_insert_member
CREATE POLICY rounds_insert_member ON public.rounds FOR INSERT WITH CHECK ((public.is_group_member(group_id) AND public.is_approved() AND (NOT public.is_observer())));

-- POLICY: rounds rounds_select_member
CREATE POLICY rounds_select_member ON public.rounds FOR SELECT USING ((public.is_group_member(group_id) OR public.is_observer()));

-- POLICY: rounds rounds_update_member
CREATE POLICY rounds_update_member ON public.rounds FOR UPDATE USING ((((status = 'open'::text) OR public.is_admin()) AND public.is_group_member(group_id) AND public.is_approved() AND (NOT public.is_observer()))) WITH CHECK ((((status = 'open'::text) OR public.is_admin()) AND public.is_group_member(group_id) AND public.is_approved() AND (NOT public.is_observer())));

-- POLICY: hole_scores scores_delete_admin
CREATE POLICY scores_delete_admin ON public.hole_scores FOR DELETE USING (public.is_admin());

-- POLICY: hole_scores scores_delete_recorder_open
CREATE POLICY scores_delete_recorder_open ON public.hole_scores FOR DELETE USING (((recorder_profile_id = auth.uid()) AND (NOT public.is_observer()) AND (EXISTS ( SELECT 1
   FROM public.rounds r
  WHERE ((r.id = hole_scores.round_id) AND (r.status = 'open'::text))))));

-- POLICY: hole_scores scores_insert_member_open_round
CREATE POLICY scores_insert_member_open_round ON public.hole_scores FOR INSERT WITH CHECK ((public.is_round_member(round_id) AND public.is_approved() AND (NOT public.is_observer()) AND (recorder_profile_id = auth.uid()) AND (EXISTS ( SELECT 1
   FROM public.rounds r
  WHERE ((r.id = hole_scores.round_id) AND (r.status = 'open'::text)))) AND (EXISTS ( SELECT 1
   FROM public.players p
  WHERE ((p.id = hole_scores.player_id) AND (p.group_id = ( SELECT rounds.group_id
           FROM public.rounds
          WHERE (rounds.id = hole_scores.round_id))))))));

-- POLICY: hole_scores scores_select_member
CREATE POLICY scores_select_member ON public.hole_scores FOR SELECT USING ((public.is_round_member(round_id) OR public.is_observer()));

-- POLICY: hole_scores scores_update_recorder_or_admin
CREATE POLICY scores_update_recorder_or_admin ON public.hole_scores FOR UPDATE USING ((public.is_round_member(round_id) AND (NOT public.is_observer()) AND ((recorder_profile_id = auth.uid()) OR public.is_admin()) AND (EXISTS ( SELECT 1
   FROM public.rounds r
  WHERE ((r.id = hole_scores.round_id) AND (r.status = 'open'::text)))))) WITH CHECK ((public.is_round_member(round_id) AND (NOT public.is_observer()) AND ((recorder_profile_id = auth.uid()) OR public.is_admin())));

-- PUBLICATION TABLE: supabase_realtime hole_scores
ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.hole_scores;

-- PUBLICATION TABLE: supabase_realtime round_bets
ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.round_bets;

-- PUBLICATION TABLE: supabase_realtime rounds
ALTER PUBLICATION supabase_realtime ADD TABLE ONLY public.rounds;

-- ===========================================================================
-- Permisos que el dump (--no-privileges) no trae; tomados de las migraciones
-- 0003, 0006, 0009 y 0012 de 18 EDGE.
-- ===========================================================================
revoke execute on function public.close_round(uuid, jsonb) from anon;
revoke execute on function public.link_guest_scores(uuid) from anon;
revoke execute on function public.upsert_poya_state(uuid, jsonb) from anon;
revoke all on function public.get_player_directory() from public;
grant execute on function public.get_player_directory() to authenticated;
grant execute on function public.is_approved_player(uuid) to authenticated;

-- ===========================================================================
-- 0013 (decisión de Paco 2026-11-27): índice sin piso, solo tope 54.
-- En la base viva de Paco todavía sigue el piso de -5 (no se aplicó allá).
-- ===========================================================================
alter table public.profiles drop constraint profiles_handicap_index_check;
alter table public.profiles add constraint profiles_handicap_index_check check (handicap_index <= 54);

-- ===========================================================================
-- Semilla 0004: los 10 campos del Excel de Paco (par y ventajas por hoyo).
-- ===========================================================================
insert into public.courses (name, par, vent) values ('Campestre de León', ARRAY[4,4,5,3,4,4,3,4,5,4,4,5,3,4,4,3,5,4], ARRAY[9,3,13,17,15,1,11,5,7,16,12,2,18,6,8,14,4,10]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('El Molino', ARRAY[4,5,4,3,4,4,4,3,5,4,5,4,3,4,4,4,3,5], ARRAY[17,7,11,15,9,3,13,1,5,18,8,12,16,10,4,14,2,6]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('El Bosque', ARRAY[5,4,3,4,4,4,3,5,4,5,4,3,4,4,3,4,4,5], ARRAY[7,17,9,11,13,1,15,5,3,12,8,18,2,4,16,6,10,14]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('La Loma', ARRAY[4,4,4,3,5,5,4,3,4,4,3,4,4,4,5,4,3,5], ARRAY[5,1,3,13,17,15,7,9,11,12,16,6,18,2,4,14,10,8]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('Santa Margarita', ARRAY[4,3,4,4,5,3,5,4,4,5,4,3,4,4,4,4,5,3], ARRAY[11,15,16,7,6,14,13,2,5,8,4,9,1,3,17,18,10,12]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('Campestre de Aguascalientes', ARRAY[4,4,5,3,4,4,5,3,4,4,4,3,5,4,4,3,5,4], ARRAY[5,11,7,17,13,9,1,15,3,10,14,16,6,12,4,18,8,2]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('El Campanario', ARRAY[5,4,3,4,3,4,5,4,4,4,4,3,4,4,3,5,4,5], ARRAY[5,1,9,11,13,15,7,17,3,2,8,18,16,6,10,4,12,14]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('Campestre de Querétaro', ARRAY[4,4,3,5,4,4,4,3,5,4,5,3,4,5,4,4,3,4], ARRAY[13,1,15,7,3,5,11,17,9,6,14,18,8,12,10,2,16,4]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('Campestre de Celaya', ARRAY[4,3,4,4,5,5,3,4,4,4,3,5,4,4,4,4,3,5], ARRAY[3,17,9,5,15,7,13,11,1,6,12,18,16,4,10,2,14,8]) on conflict (name) do nothing;
insert into public.courses (name, par, vent) values ('Campestre de San Luis Potosí', ARRAY[4,3,4,4,4,4,5,3,5,5,3,4,4,4,3,4,4,5], ARRAY[3,13,15,7,5,1,17,11,9,4,12,6,14,18,8,2,16,10]) on conflict (name) do nothing;

-- Registro: la lista completa de campos para quien todavía no tiene cuenta.
-- Solo lectura y solo datos del campo (nombre, par, mesas y crédito); nada de
-- personas ni jugadas. La tabla courses sigue cerrada para quien no entra.
create or replace function public.campos_registro()
returns table (name text, par int[], tees jsonb, source_url text)
language sql stable security definer set search_path to 'public' as $$
  select c.name, c.par::int[],
         (select coalesce(jsonb_agg(jsonb_build_object('name', t ->> 'name', 'cr', t -> 'cr', 'slope', t -> 'slope') order by o), '[]'::jsonb)
            from jsonb_array_elements(case when jsonb_typeof(c.tees) = 'array' then c.tees else '[]'::jsonb end) with ordinality x(t, o)),
         case when c.source_slug is not null then c.source_url end
    from public.courses c
   where c.active is not false
   order by c.name
$$;
revoke all on function public.campos_registro() from public;
grant execute on function public.campos_registro() to anon, authenticated, service_role;

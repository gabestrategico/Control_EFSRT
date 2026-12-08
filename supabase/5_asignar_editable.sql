-- Control EFSRT · asignar MYPE con datos editables (ejecutar en SQL Editor; reemplaza efsrt_asignar)
-- p_items = [{"sec","ruc","mype","empresario","correoEmp","telEmp","sector","asesoria","obs"}]
create or replace function public.efsrt_asignar(p_token uuid, p_items jsonb) returns int
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); it jsonb; sc efsrt.secciones; n int := 0; dat jsonb; r text; nom text;
begin
  if s.role <> 'admin' then raise exception 'sin_permiso' using errcode = '42501'; end if;
  for it in select * from jsonb_array_elements(p_items) loop
    r := regexp_replace(coalesce(it->>'ruc',''), '\D', '', 'g');
    nom := nullif(trim(it->>'mype'), '');
    select * into sc from efsrt.secciones where id = it->>'sec';
    if length(r) < 8 or nom is null or sc.id is null or sc.doc_key is null then continue; end if;
    -- guarda/actualiza la MYPE en el catálogo con los datos editados
    insert into efsrt.empresas(ruc, nombre, correo, tel, sector, asesoria)
      values (r, nom, coalesce(trim(it->>'correoEmp'),''), coalesce(trim(it->>'telEmp'),''), coalesce(trim(it->>'sector'),''), coalesce(trim(it->>'asesoria'),''))
    on conflict (ruc) do update set nombre = excluded.nombre, correo = excluded.correo, tel = excluded.tel, sector = excluded.sector,
      asesoria = case when excluded.asesoria = '' then efsrt.empresas.asesoria else excluded.asesoria end;
    dat := jsonb_build_object('ruc', r, 'mype', nom, 'empresario', coalesce(trim(it->>'empresario'),''), 'correoEmp', coalesce(trim(it->>'correoEmp'),''),
      'telEmp', coalesce(trim(it->>'telEmp'),''), 'asesoria', coalesce(trim(it->>'asesoria'),''), 'sector', coalesce(trim(it->>'sector'),''),
      'obs', coalesce(trim(it->>'obs'),''));
    if exists (select 1 from efsrt.mypes where sec_id = sc.id and data->>'ruc' = r) then
      update efsrt.mypes set data = data || dat, updated_at = now() where sec_id = sc.id and data->>'ruc' = r;
    else
      insert into efsrt.mypes(sec_id, doc_key, data)
        values (sc.id, sc.doc_key, dat || jsonb_build_object('ciclo','','carrera','','link','','integ','[]'::jsonb));
    end if;
    n := n + 1;
  end loop;
  return n;
end $$;
grant execute on function public.efsrt_asignar(uuid, jsonb) to anon, authenticated;

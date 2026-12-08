-- Control EFSRT: cambios hechos directamente en las hojas de Google -> se aplican en Supabase (y se ven en el panel).
-- Ejecutar en el SQL Editor DESPUÉS de 22_sync_hojas.sql.

-- (re)define los datos que lee Apps Script: ahora el estudiante trae su código para poder editarlo desde la hoja
create or replace function public.efsrt_sync_data(p_secret text) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
begin
  if p_secret is distinct from (select v from efsrt.config where k = 'sync_secret') then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  return jsonb_build_object(
    'docentes', (select coalesce(jsonb_agg(jsonb_build_object('key',key,'name',name,'correo',correo,'tel',tel,'dni',dni) order by name),'[]'::jsonb) from efsrt.docentes),
    'secciones', (select coalesce(jsonb_agg(efsrt._sj(x) order by x.seccion),'[]'::jsonb) from efsrt.secciones x),
    'mypes', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'sec',sec_id,'doc',doc_key) || data),'[]'::jsonb) from efsrt.mypes),
    'extra', (select coalesce(jsonb_object_agg(e.sec_id, jsonb_build_object('ref',e.trabajo_ref,'tipo',e.trabajo_tipo,'estSel',
        (select coalesce(jsonb_agg(jsonb_build_object('codigo',q->>'codigo','nombre',coalesce(s2.nombre,q->>'nombre'),'dni',coalesce(s2.dni,q->>'dni',''),'tel',coalesce(s2.tel,q->>'tel',''),'correo',coalesce(s2.correo,q->>'correo',''))),'[]'::jsonb)
           from jsonb_array_elements(e.mejor_est_json) q left join efsrt.estudiantes s2 on s2.sec_id = e.sec_id and s2.codigo = q->>'codigo'))),'{}'::jsonb) from efsrt.extra e));
end $$;

-- aplica un cambio hecho en una hoja. p_kind: mype | est | integ | doc
create or replace function public.efsrt_sheet_apply(p_secret text, p_kind text, p_id text, p_sec text, p_patch jsonb) returns void
language plpgsql security definer set search_path = efsrt, public as $$
declare kk text; vv text; clean jsonb := '{}'::jsonb; idx int; r efsrt.mypes;
begin
  if p_secret is distinct from (select v from efsrt.config where k = 'sync_secret') then
    raise exception 'sin_permiso' using errcode = '42501'; end if;

  if p_kind = 'mype' then
    for kk, vv in select * from jsonb_each_text(p_patch) loop
      if kk in ('ciclo','asesoria','carrera','ruc','mype','empresario','correoEmp','telEmp','link') then
        clean := clean || jsonb_build_object(kk, left(trim(vv), 300)); end if;
    end loop;
    if clean ? 'ciclo' and upper(clean->>'ciclo') not in ('II','IV','VI','') then clean := clean - 'ciclo'; end if;
    if clean ? 'ruc' then clean := clean || jsonb_build_object('ruc', regexp_replace(clean->>'ruc','\D','','g')); end if;
    update efsrt.mypes set data = data || clean, updated_at = now() where id = p_id::uuid returning * into r;
    -- el enlace del mejor trabajo es uno solo por sección
    if clean ? 'link' and r.id is not null then
      if clean->>'link' ~* '^https://\S+$' then
        insert into efsrt.extra(sec_id, trabajo_tipo, trabajo_ref, trabajo_nombre, trabajo_at) values (r.sec_id, 'link', clean->>'link', 'Mejor trabajo', now())
        on conflict (sec_id) do update set trabajo_tipo = 'link', trabajo_ref = excluded.trabajo_ref, trabajo_nombre = excluded.trabajo_nombre, trabajo_at = now();
      elsif coalesce(clean->>'link','') = '' then
        update efsrt.extra set trabajo_tipo = '', trabajo_ref = '', trabajo_nombre = '', trabajo_at = now() where sec_id = r.sec_id;
      end if;
    end if;

  elsif p_kind = 'est' then
    update efsrt.estudiantes set
      nombre = coalesce(nullif(left(trim(p_patch->>'nombre'),120),''), nombre),
      dni    = case when p_patch ? 'dni' then regexp_replace(coalesce(p_patch->>'dni',''),'\D','','g') else dni end,
      tel    = case when p_patch ? 'tel' then left(trim(coalesce(p_patch->>'tel','')),20) else tel end,
      correo = case when p_patch ? 'correo' then left(lower(trim(coalesce(p_patch->>'correo',''))),120) else correo end
    where sec_id = p_sec and codigo = p_id;

  elsif p_kind = 'integ' then
    idx := (p_patch->>'idx')::int;
    for kk, vv in select * from jsonb_each_text(p_patch - 'idx') loop
      if kk in ('nombre','dni','tel','correo') then clean := clean || jsonb_build_object(kk, left(trim(vv),150)); end if;
    end loop;
    update efsrt.mypes set data = jsonb_set(data, array['integ', idx::text], coalesce(data->'integ'->idx, '{}'::jsonb) || clean), updated_at = now()
      where id = p_id::uuid and jsonb_typeof(data->'integ') = 'array' and jsonb_array_length(data->'integ') > idx;

  elsif p_kind = 'doc' then
    update efsrt.docentes set
      correo = case when p_patch ? 'correo' then left(lower(trim(coalesce(p_patch->>'correo',''))),120) else correo end,
      tel    = case when p_patch ? 'tel' then left(trim(coalesce(p_patch->>'tel','')),20) else tel end
    where key = p_id;
  else raise exception 'tipo_invalido';
  end if;
end $$;
grant execute on function public.efsrt_sync_data(text), public.efsrt_sheet_apply(text,text,text,text,jsonb) to anon, authenticated;

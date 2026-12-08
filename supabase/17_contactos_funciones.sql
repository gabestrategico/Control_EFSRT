-- Control EFSRT: PASO 3 (después de importar contactos_estudiantes.csv en efsrt.contactos_tmp).
update efsrt.estudiantes e set dni = coalesce(c.dni,''), tel = coalesce(c.tel,''), correo = coalesce(lower(c.correo),'')
from efsrt.contactos_tmp c where c.codigo = e.codigo;
drop table if exists efsrt.contactos_tmp;

-- Correo institucional cuando no hay correo: DNI de 8 dígitos + @certus.edu.pe;
-- si no tiene DNI (extranjeros, otro documento): "e" + código del estudiante (10 dígitos) + @certus.edu.pe
update efsrt.estudiantes set correo = case
    when dni ~ '^\d{8}$' then dni || '@certus.edu.pe'
    when codigo ~ '^\d{10}$' then 'e' || codigo || '@certus.edu.pe'
    else correo end
where correo = '';

-- lista de estudiantes (ya sin notas; con contacto)
create or replace function public.efsrt_estudiantes(p_token uuid, p_sec text) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token);
begin
  if s.role <> 'admin' and not exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref) then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('codigo',codigo,'nombre',nombre,'dni',dni,'tel',tel,'correo',correo)
            order by promedio desc nulls last, nombre), '[]'::jsonb) from efsrt.estudiantes where sec_id = p_sec);
end $$;

-- agregar un estudiante que no está en la lista
create or replace function public.efsrt_add_estudiante(p_token uuid, p_sec text, p_nombre text, p_dni text default '', p_tel text default '', p_correo text default '') returns text
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); c text;
begin
  if s.role <> 'admin' and not exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref) then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  if length(trim(coalesce(p_nombre,''))) < 3 then raise exception 'datos_invalidos'; end if;
  c := 'M' || substr(replace(gen_random_uuid()::text,'-',''), 1, 9);
  insert into efsrt.estudiantes(sec_id, codigo, nombre, dni, tel, correo)
    values (p_sec, c, left(trim(p_nombre),120), regexp_replace(coalesce(p_dni,''),'\D','','g'), left(trim(coalesce(p_tel,'')),20), left(coalesce(nullif(lower(trim(coalesce(p_correo,''))), ''), case when regexp_replace(coalesce(p_dni,''),'\D','','g') ~ '^\d{8}$' then regexp_replace(p_dni,'\D','','g') || '@certus.edu.pe' else '' end), 120));
  return c;
end $$;

-- guardar mejores: ahora conserva DNI, teléfono y correo del estudiante
create or replace function public.efsrt_save_mejores(p_token uuid, p_sec text, p_est jsonb, p_grupo text, p_trab text default null) returns void
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); nombres text;
begin
  if s.role <> 'admin' and not exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref) then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  p_est := coalesce((select jsonb_agg(jsonb_build_object('codigo', e.codigo, 'nombre', e.nombre, 'dni', e.dni, 'tel', e.tel, 'correo', e.correo))
                     from jsonb_array_elements(coalesce(p_est,'[]'::jsonb)) x join efsrt.estudiantes e on e.sec_id = p_sec and e.codigo = x->>'codigo'), '[]'::jsonb);
  select string_agg(v->>'nombre', '; ') into nombres from jsonb_array_elements(p_est) v;
  insert into efsrt.extra(sec_id, mejor_est, mejor_est_json, mejor_grupo, mejor_trab)
    values (p_sec, coalesce(nombres,''), p_est, left(coalesce(trim(p_grupo),''), 200), coalesce(trim(p_trab),''))
  on conflict (sec_id) do update set mejor_est = excluded.mejor_est, mejor_est_json = excluded.mejor_est_json, mejor_grupo = excluded.mejor_grupo,
    mejor_trab = case when p_trab is null then efsrt.extra.mejor_trab else excluded.mejor_trab end;
end $$;

grant execute on function public.efsrt_estudiantes(uuid,text), public.efsrt_add_estudiante(uuid,text,text,text,text,text),
  public.efsrt_save_mejores(uuid,text,jsonb,text,text) to anon, authenticated;

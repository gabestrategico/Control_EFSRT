-- Control EFSRT: correos institucionales de estudiantes sin correo (ejecutar si ya corriste el 16 y el 17 antes).
-- DNI de 8 dígitos -> DNI@certus.edu.pe ; sin DNI (extranjeros) -> e + código de 10 dígitos + @certus.edu.pe
update efsrt.estudiantes set correo = case
    when dni ~ '^\d{8}$' then dni || '@certus.edu.pe'
    when codigo ~ '^\d{10}$' then 'e' || codigo || '@certus.edu.pe'
    else correo end
where correo = '';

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

grant execute on function public.efsrt_add_estudiante(uuid,text,text,text,text,text) to anon, authenticated;
select count(*) filter (where correo <> '') con_correo, count(*) filter (where correo = '') sin_correo from efsrt.estudiantes;

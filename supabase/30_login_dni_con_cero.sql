-- Control EFSRT: el DNI se puede escribir con 7 dígitos o con 8 iniciando en 0 (ej. 6803631 o 06803631).
-- Reemplaza la función de ingreso (misma lógica del 24 + acepta ambas formas). Ejecutar UNA vez en el SQL Editor.

create or replace function public.efsrt_login(p_dni text, p_modo text default null) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare d text := regexp_replace(coalesce(p_dni,''), '\D', '', 'g'); alt text; hh text; hh2 text; m efsrt.monitores; dc efsrt.docentes;
        t uuid; v_ip text; tiene_doc boolean := false;
begin
  v_ip := coalesce(split_part(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-forwarded-for', ',', 1), '?');
  delete from efsrt.intentos where at < now() - interval '1 day';
  if (select count(*) from efsrt.intentos where ip = v_ip and at > now() - interval '10 minutes') >= 10 then
    return jsonb_build_object('error', 'demasiados_intentos'); end if;
  if length(d) < 6 then return jsonb_build_object('error', 'dni_invalido'); end if;
  -- forma alternativa: 7 dígitos -> con un 0 delante; 8 dígitos que empiezan en 0 -> sin ese 0
  alt := case when length(d) = 7 then '0' || d when length(d) = 8 and left(d,1) = '0' then substr(d,2) else d end;
  hh := efsrt.h(d); hh2 := efsrt.h(alt);
  select * into m from efsrt.monitores where dni_hash in (hh, hh2) limit 1;
  if found then
    select * into dc from efsrt.docentes x where x.dni_hash in (hh, hh2)
      and exists (select 1 from efsrt.secciones s where s.doc_key = x.key) limit 1;
    tiene_doc := found;
    if tiene_doc and p_modo is null then
      return jsonb_build_object('opciones', true, 'name', m.name, 'rol', m.rol);
    end if;
    if tiene_doc and p_modo = 'doc' then
      insert into efsrt.sesiones(role, ref) values ('doc', dc.key) returning token into t;
      return jsonb_build_object('token', t, 'role', 'doc', 'name', dc.name, 'key', dc.key);
    end if;
    insert into efsrt.sesiones(role, ref) values ('admin', m.id::text) returning token into t;
    return jsonb_build_object('token', t, 'role', 'admin', 'name', m.name, 'rol', m.rol);
  end if;
  select * into dc from efsrt.docentes where dni_hash in (hh, hh2) limit 1;
  if found then
    insert into efsrt.sesiones(role, ref) values ('doc', dc.key) returning token into t;
    return jsonb_build_object('token', t, 'role', 'doc', 'name', dc.name, 'key', dc.key);
  end if;
  insert into efsrt.intentos(ip) values (v_ip);
  return jsonb_build_object('error', 'dni_no_registrado');
end $$;

grant execute on function public.efsrt_login(text, text) to anon, authenticated;

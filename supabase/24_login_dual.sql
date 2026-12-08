-- Control EFSRT: si un monitor/PTC también es docente con secciones, al ingresar puede elegir
-- "Ingresar como docente" (solo sus secciones) o "Acceso total". También se puede cambiar de vista luego.
-- Ejecutar UNA vez en el SQL Editor.

drop function if exists public.efsrt_login(text);

create or replace function public.efsrt_login(p_dni text, p_modo text default null) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare d text := regexp_replace(coalesce(p_dni,''), '\D', '', 'g'); hh text; m efsrt.monitores; dc efsrt.docentes;
        t uuid; v_ip text; tiene_doc boolean := false;
begin
  v_ip := coalesce(split_part(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-forwarded-for', ',', 1), '?');
  delete from efsrt.intentos where at < now() - interval '1 day';
  if (select count(*) from efsrt.intentos where ip = v_ip and at > now() - interval '10 minutes') >= 10 then
    return jsonb_build_object('error', 'demasiados_intentos'); end if;
  if length(d) < 6 then return jsonb_build_object('error', 'dni_invalido'); end if;
  hh := efsrt.h(d);
  select * into m from efsrt.monitores where dni_hash = hh limit 1;
  if found then
    select * into dc from efsrt.docentes x where x.dni_hash = hh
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
  select * into dc from efsrt.docentes where dni_hash = hh limit 1;
  if found then
    insert into efsrt.sesiones(role, ref) values ('doc', dc.key) returning token into t;
    return jsonb_build_object('token', t, 'role', 'doc', 'name', dc.name, 'key', dc.key);
  end if;
  insert into efsrt.intentos(ip) values (v_ip);
  return jsonb_build_object('error', 'dni_no_registrado');
end $$;

-- ¿Esta sesión puede cambiar de vista? Devuelve la otra vista disponible ('admin' | 'doc') o null.
create or replace function public.efsrt_dual(p_token uuid) returns text
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); hh text;
begin
  if s.role = 'admin' then
    select dni_hash into hh from efsrt.monitores where id::text = s.ref;
    if coalesce(hh,'') <> '' and exists (select 1 from efsrt.docentes x where x.dni_hash = hh
        and exists (select 1 from efsrt.secciones q where q.doc_key = x.key)) then return 'doc'; end if;
  else
    select dni_hash into hh from efsrt.docentes where key = s.ref;
    if coalesce(hh,'') <> '' and exists (select 1 from efsrt.monitores where dni_hash = hh) then return 'admin'; end if;
  end if;
  return null;
end $$;

-- Cambia de vista (crea una sesión nueva y cierra la anterior).
create or replace function public.efsrt_cambiar_vista(p_token uuid) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); otra text := public.efsrt_dual(p_token); hh text;
        m efsrt.monitores; dc efsrt.docentes; t uuid;
begin
  if otra is null then return jsonb_build_object('error', 'sin_otra_vista'); end if;
  if otra = 'doc' then
    select dni_hash into hh from efsrt.monitores where id::text = s.ref;
    select * into dc from efsrt.docentes x where x.dni_hash = hh
      and exists (select 1 from efsrt.secciones q where q.doc_key = x.key) limit 1;
    insert into efsrt.sesiones(role, ref) values ('doc', dc.key) returning token into t;
  else
    select dni_hash into hh from efsrt.docentes where key = s.ref;
    select * into m from efsrt.monitores where dni_hash = hh limit 1;
    insert into efsrt.sesiones(role, ref) values ('admin', m.id::text) returning token into t;
  end if;
  delete from efsrt.sesiones where token = p_token;
  return jsonb_build_object('token', t, 'role', otra);
end $$;

grant execute on function public.efsrt_login(text, text), public.efsrt_dual(uuid), public.efsrt_cambiar_vista(uuid) to anon, authenticated;

-- Revisión: monitores/PTC que también son docentes con secciones
select m.name, m.rol, x.name as docente
from efsrt.monitores m join efsrt.docentes x on x.dni_hash = m.dni_hash and m.dni_hash <> ''
where exists (select 1 from efsrt.secciones q where q.doc_key = x.key);

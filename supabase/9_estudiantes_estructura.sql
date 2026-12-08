-- Control EFSRT · estudiantes por sección + elegir mejores estudiantes / mejor grupo.
-- Ejecutar en SQL Editor DESPUÉS de 7_trabajos.sql (y antes de los archivos 9_estudiantes_datos_*.sql).
-- Esta versión de efsrt_data es la definitiva (incluye DNI, trabajo y mejores).

create table if not exists efsrt.estudiantes (
  sec_id text not null references efsrt.secciones(id) on delete cascade,
  codigo text not null, nombre text not null, promedio numeric, notas text not null default '',
  primary key (sec_id, codigo));
alter table efsrt.estudiantes enable row level security;
revoke all on efsrt.estudiantes from anon, authenticated, public;

alter table efsrt.extra add column if not exists mejor_est_json jsonb not null default '[]'::jsonb;
alter table efsrt.extra add column if not exists mejor_grupo text not null default '';

-- lista de estudiantes de una sección (solo el docente de la sección o un monitor/PTC)
create or replace function public.efsrt_estudiantes(p_token uuid, p_sec text) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token);
begin
  if s.role <> 'admin' and not exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref) then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('codigo',codigo,'nombre',nombre,'promedio',promedio,'notas',notas)
            order by promedio desc nulls last, nombre), '[]'::jsonb) from efsrt.estudiantes where sec_id = p_sec);
end $$;

-- guarda los mejores: p_est = [{"codigo","nombre"}], p_grupo = nombre de la MYPE/equipo, p_trab = título del trabajo
create or replace function public.efsrt_save_mejores(p_token uuid, p_sec text, p_est jsonb, p_grupo text, p_trab text default null) returns void
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); nombres text;
begin
  if s.role <> 'admin' and not exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref) then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  -- solo se aceptan estudiantes que de verdad pertenecen a la sección
  p_est := coalesce((select jsonb_agg(jsonb_build_object('codigo', e.codigo, 'nombre', e.nombre))
                     from jsonb_array_elements(coalesce(p_est,'[]'::jsonb)) x join efsrt.estudiantes e on e.sec_id = p_sec and e.codigo = x->>'codigo'), '[]'::jsonb);
  select string_agg(v->>'nombre', '; ') into nombres from jsonb_array_elements(p_est) v;
  insert into efsrt.extra(sec_id, mejor_est, mejor_est_json, mejor_grupo, mejor_trab)
    values (p_sec, coalesce(nombres,''), p_est, left(coalesce(trim(p_grupo),''), 200), coalesce(trim(p_trab),''))
  on conflict (sec_id) do update set mejor_est = excluded.mejor_est, mejor_est_json = excluded.mejor_est_json, mejor_grupo = excluded.mejor_grupo,
    mejor_trab = case when p_trab is null then efsrt.extra.mejor_trab else excluded.mejor_trab end;
end $$;

create or replace function public.efsrt_data(p_token uuid) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); adm boolean;
begin
  adm := s.role = 'admin';
  return jsonb_build_object(
    'role', s.role, 'me', s.ref,
    'docentes', (select coalesce(jsonb_agg(jsonb_build_object('key',key,'name',name,'correo',correo,'tel',tel,'dni',dni,'hasDni',dni_hash <> '') order by name),'[]'::jsonb)
                 from efsrt.docentes where adm or key = s.ref),
    'secciones', (select coalesce(jsonb_agg(efsrt._sj(x) order by x.seccion),'[]'::jsonb) from efsrt.secciones x where adm or x.doc_key = s.ref),
    'monitores', case when adm then (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'rol',rol,'correo',correo,'dni',dni,'hasDni',dni_hash <> '') order by rol, name),'[]'::jsonb) from efsrt.monitores) else '[]'::jsonb end,
    'empresas', case when adm then (select coalesce(jsonb_agg(jsonb_build_object('ruc',ruc,'nombre',nombre,'correo',correo,'tel',tel,'sector',sector,
                  'asesoria',asesoria,'status',status,'sugerido',sugerido,'comentario',comentario,'otras',otras) order by nombre),'[]'::jsonb) from efsrt.empresas) else '[]'::jsonb end,
    'mypes', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'sec',sec_id,'doc',doc_key) || data),'[]'::jsonb)
              from efsrt.mypes where adm or doc_key = s.ref),
    'extra', (select coalesce(jsonb_object_agg(e.sec_id, jsonb_build_object('mejorEst',e.mejor_est,'mejorTrab',e.mejor_trab,'estSel',e.mejor_est_json,'grupo',e.mejor_grupo,
                'tipo',e.trabajo_tipo,'ref',e.trabajo_ref,'nombre',e.trabajo_nombre,'fecha',e.trabajo_at)),'{}'::jsonb)
              from efsrt.extra e join efsrt.secciones x on x.id = e.sec_id where adm or x.doc_key = s.ref),
    'nEst', (select coalesce(jsonb_object_agg(sec_id, n),'{}'::jsonb) from (select e.sec_id, count(*) n from efsrt.estudiantes e
              join efsrt.secciones x on x.id = e.sec_id where adm or x.doc_key = s.ref group by e.sec_id) q));
end $$;

grant execute on function public.efsrt_estudiantes(uuid,text), public.efsrt_save_mejores(uuid,text,jsonb,text,text), public.efsrt_data(uuid) to anon, authenticated;

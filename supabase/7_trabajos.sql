-- Control EFSRT · mejor trabajo adjunto (PDF/Word o enlace público) + enlace a la sección.
-- Ejecutar en SQL Editor DESPUÉS de 6_dni.sql. Esta versión de efsrt_data es la definitiva.

-- ---------- columnas del trabajo ----------
alter table efsrt.extra add column if not exists trabajo_tipo text not null default '';   -- 'archivo' | 'link' | ''
alter table efsrt.extra add column if not exists trabajo_ref text not null default '';    -- ruta en Storage o URL
alter table efsrt.extra add column if not exists trabajo_nombre text not null default '';
alter table efsrt.extra add column if not exists trabajo_at timestamptz;

create table if not exists efsrt.subidas (path text primary key, sec_id text, expires timestamptz not null);
alter table efsrt.subidas enable row level security;
revoke all on efsrt.subidas from anon, authenticated, public;

-- ---------- almacenamiento (bucket público de lectura, 15 MB, solo PDF/Word) ----------
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values ('efsrt-trabajos', 'efsrt-trabajos', true, 15728640,
  array['application/pdf','application/msword','application/vnd.openxmlformats-officedocument.wordprocessingml.document'])
on conflict (id) do update set public = true, file_size_limit = excluded.file_size_limit, allowed_mime_types = excluded.allowed_mime_types;

create or replace function public.efsrt_path_ok(p_name text) returns boolean
language sql security definer stable set search_path = efsrt, public as
$$ select exists (select 1 from efsrt.subidas where path = p_name and expires > now()) $$;
grant execute on function public.efsrt_path_ok(text) to anon, authenticated;

drop policy if exists "efsrt subir con permiso" on storage.objects;
create policy "efsrt subir con permiso" on storage.objects for insert to anon, authenticated
  with check (bucket_id = 'efsrt-trabajos' and public.efsrt_path_ok(name));

-- ---------- funciones ----------
create or replace function public.efsrt_prep_upload(p_token uuid, p_sec text, p_ext text) returns text
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); e text := lower(regexp_replace(coalesce(p_ext,''), '[^a-zA-Z]', '', 'g')); p text;
begin
  if e not in ('pdf','doc','docx') then raise exception 'archivo_invalido'; end if;
  if s.role <> 'admin' and not exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref) then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  delete from efsrt.subidas where expires < now() - interval '1 day';
  p := 'trabajos/' || gen_random_uuid()::text || '.' || e;
  insert into efsrt.subidas(path, sec_id, expires) values (p, p_sec, now() + interval '10 minutes');
  return p;
end $$;

create or replace function public.efsrt_save_trabajo(p_token uuid, p_sec text, p_tipo text, p_ref text default '', p_nombre text default '') returns void
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token);
begin
  if s.role <> 'admin' and not exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref) then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  if p_tipo = 'archivo' then
    if not exists (select 1 from efsrt.subidas where path = p_ref and sec_id = p_sec) then raise exception 'archivo_invalido'; end if;
  elsif p_tipo = 'link' then
    if p_ref !~* '^https://\S+$' then raise exception 'enlace_invalido'; end if;
  elsif p_tipo = 'quitar' then p_ref := ''; p_nombre := '';
  else raise exception 'archivo_invalido'; end if;
  insert into efsrt.extra(sec_id, trabajo_tipo, trabajo_ref, trabajo_nombre, trabajo_at)
    values (p_sec, case when p_tipo = 'quitar' then '' else p_tipo end, p_ref, left(coalesce(p_nombre,''), 200), now())
  on conflict (sec_id) do update set trabajo_tipo = excluded.trabajo_tipo, trabajo_ref = excluded.trabajo_ref,
    trabajo_nombre = excluded.trabajo_nombre, trabajo_at = excluded.trabajo_at;
end $$;

-- secciones: ahora también se puede editar el enlace del aula
create or replace function public.efsrt_save_sec(p_token uuid, p_sec jsonb) returns text
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); i text := nullif(p_sec->>'id','');
begin
  if s.role <> 'admin' then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if i is null then
    i := 'n' || substr(gen_random_uuid()::text, 1, 8);
    insert into efsrt.secciones(id) values (i);
  end if;
  update efsrt.secciones set
    doc_key = case when p_sec ? 'doc' then nullif(p_sec->>'doc','') else doc_key end,
    nrc = coalesce(trim(p_sec->>'nrc'), nrc), seccion = coalesce(trim(p_sec->>'seccion'), seccion),
    aula = coalesce(trim(p_sec->>'aula'), aula)
  where id = i;
  return i;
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
    'extra', (select coalesce(jsonb_object_agg(e.sec_id, jsonb_build_object('mejorEst',e.mejor_est,'mejorTrab',e.mejor_trab,
                'tipo',e.trabajo_tipo,'ref',e.trabajo_ref,'nombre',e.trabajo_nombre,'fecha',e.trabajo_at)),'{}'::jsonb)
              from efsrt.extra e join efsrt.secciones x on x.id = e.sec_id where adm or x.doc_key = s.ref));
end $$;

grant execute on function public.efsrt_prep_upload(uuid,text,text), public.efsrt_save_trabajo(uuid,text,text,text,text),
  public.efsrt_save_sec(uuid,jsonb), public.efsrt_data(uuid) to anon, authenticated;

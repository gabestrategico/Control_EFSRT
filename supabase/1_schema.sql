-- Control EFSRT · estructura + funciones (pegar en Supabase > SQL Editor y ejecutar)
-- Usa un esquema propio "efsrt" (no expuesto en la API). El panel solo llama a las funciones public.efsrt_*.

create extension if not exists pgcrypto with schema extensions;
create schema if not exists efsrt;

create table if not exists efsrt.monitores (
  id uuid primary key default gen_random_uuid(),
  name text not null, rol text not null default 'PTC',
  correo text not null default '', dni_hash text not null default '');
create table if not exists efsrt.docentes (
  key text primary key, name text not null,
  correo text not null default '', tel text not null default '', dni_hash text not null default '');
create table if not exists efsrt.secciones (
  id text primary key,
  doc_key text references efsrt.docentes(key) on update cascade on delete set null,
  nrc text default '', seccion text default '', turno text default '', sede text default '', curso text default '',
  ciclo text default '', modalidad text default '', horario text default '', alumnos text default '',
  monitor text default '', ptc text default '', aula text default '', modulo text default '');
create table if not exists efsrt.mypes (
  id uuid primary key default gen_random_uuid(),
  sec_id text references efsrt.secciones(id) on delete cascade,
  doc_key text, data jsonb not null default '{}', updated_at timestamptz not null default now());
create table if not exists efsrt.extra (
  sec_id text primary key references efsrt.secciones(id) on delete cascade,
  mejor_est text not null default '', mejor_trab text not null default '');
create table if not exists efsrt.sesiones (
  token uuid primary key default gen_random_uuid(), role text not null, ref text not null, created_at timestamptz not null default now());
create table if not exists efsrt.intentos (ip text, at timestamptz not null default now());

alter table efsrt.monitores enable row level security;
alter table efsrt.docentes  enable row level security;
alter table efsrt.secciones enable row level security;
alter table efsrt.mypes     enable row level security;
alter table efsrt.extra     enable row level security;
alter table efsrt.sesiones  enable row level security;
alter table efsrt.intentos  enable row level security;
revoke all on schema efsrt from anon, authenticated, public;
revoke all on all tables in schema efsrt from anon, authenticated, public;

-- ---------- helpers internos ----------
create or replace function efsrt.h(dni text) returns text language sql immutable
  set search_path = extensions, public as
$$ select encode(extensions.digest('efsrt2026|' || dni, 'sha256'), 'hex') $$;

create or replace function efsrt._who(p_token uuid) returns efsrt.sesiones
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones;
begin
  select * into s from efsrt.sesiones where token = p_token and created_at > now() - interval '30 days';
  if not found then raise exception 'sesion_invalida' using errcode = '28000'; end if;
  return s;
end $$;

create or replace function efsrt._sj(s efsrt.secciones) returns jsonb language sql immutable as $$
  select jsonb_build_object('id',s.id,'doc',s.doc_key,'nrc',s.nrc,'seccion',s.seccion,'turno',s.turno,'sede',s.sede,
    'curso',s.curso,'ciclo',s.ciclo,'modalidad',s.modalidad,'horario',s.horario,'alumnos',s.alumnos,
    'monitor',s.monitor,'ptc',s.ptc,'aula',s.aula,'modulo',s.modulo) $$;

-- ---------- API ----------
create or replace function public.efsrt_login(p_dni text) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare d text := regexp_replace(coalesce(p_dni,''), '\D', '', 'g'); hh text; m efsrt.monitores; dc efsrt.docentes; t uuid; v_ip text;
begin
  v_ip := coalesce(split_part(nullif(current_setting('request.headers', true), '')::jsonb ->> 'x-forwarded-for', ',', 1), '?');
  delete from efsrt.intentos where at < now() - interval '1 day';
  if (select count(*) from efsrt.intentos where ip = v_ip and at > now() - interval '10 minutes') >= 10 then
    return jsonb_build_object('error', 'demasiados_intentos'); end if;
  if length(d) < 6 then return jsonb_build_object('error', 'dni_invalido'); end if;
  hh := efsrt.h(d);
  select * into m from efsrt.monitores where dni_hash = hh limit 1;
  if found then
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

create or replace function public.efsrt_logout(p_token uuid) returns void
language sql security definer set search_path = efsrt, public as
$$ delete from efsrt.sesiones where token = p_token $$;

create or replace function public.efsrt_data(p_token uuid) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); adm boolean;
begin
  adm := s.role = 'admin';
  return jsonb_build_object(
    'role', s.role, 'me', s.ref,
    'docentes', (select coalesce(jsonb_agg(jsonb_build_object('key',key,'name',name,'correo',correo,'tel',tel,'hasDni',dni_hash <> '') order by name),'[]'::jsonb)
                 from efsrt.docentes where adm or key = s.ref),
    'secciones', (select coalesce(jsonb_agg(efsrt._sj(x) order by x.seccion),'[]'::jsonb) from efsrt.secciones x where adm or x.doc_key = s.ref),
    'monitores', case when adm then (select coalesce(jsonb_agg(jsonb_build_object('id',id,'name',name,'rol',rol,'correo',correo,'hasDni',dni_hash <> '') order by rol, name),'[]'::jsonb) from efsrt.monitores) else '[]'::jsonb end,
    'mypes', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'sec',sec_id,'doc',doc_key) || data),'[]'::jsonb)
              from efsrt.mypes where adm or doc_key = s.ref),
    'extra', (select coalesce(jsonb_object_agg(e.sec_id, jsonb_build_object('mejorEst',e.mejor_est,'mejorTrab',e.mejor_trab)),'{}'::jsonb)
              from efsrt.extra e join efsrt.secciones x on x.id = e.sec_id where adm or x.doc_key = s.ref));
end $$;

create or replace function public.efsrt_save_doc(p_token uuid, p_key text, p_patch jsonb, p_dni text default '') returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); k text := p_key; d text := regexp_replace(coalesce(p_dni,''),'\D','','g');
begin
  if s.role = 'doc' then
    if k is distinct from s.ref then raise exception 'sin_permiso' using errcode = '42501'; end if;
    update efsrt.docentes set correo = lower(coalesce(trim(p_patch->>'correo'), correo)), tel = coalesce(trim(p_patch->>'tel'), tel) where key = k;
    return jsonb_build_object('key', k);
  end if;
  if k is null or k = '' then
    k := 'N' || substr(gen_random_uuid()::text, 1, 8);
    insert into efsrt.docentes(key, name) values (k, coalesce(nullif(trim(p_patch->>'name'),''), 'Sin nombre'));
  end if;
  update efsrt.docentes set
    name = coalesce(nullif(trim(p_patch->>'name'),''), name),
    correo = lower(coalesce(trim(p_patch->>'correo'), correo)),
    tel = coalesce(trim(p_patch->>'tel'), tel) where key = k;
  if length(d) >= 6 then update efsrt.docentes set dni_hash = efsrt.h(d) where key = k; end if;
  return jsonb_build_object('key', k);
end $$;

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
    nrc = coalesce(trim(p_sec->>'nrc'), nrc), seccion = coalesce(trim(p_sec->>'seccion'), seccion)
  where id = i;
  return i;
end $$;

create or replace function public.efsrt_save_mon(p_token uuid, p_mon jsonb, p_dni text default '') returns uuid
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); i uuid := nullif(p_mon->>'id','')::uuid; d text := regexp_replace(coalesce(p_dni,''),'\D','','g');
begin
  if s.role <> 'admin' then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if i is null then insert into efsrt.monitores(name) values (coalesce(nullif(trim(p_mon->>'name'),''),'Sin nombre')) returning id into i; end if;
  update efsrt.monitores set name = coalesce(nullif(trim(p_mon->>'name'),''), name), rol = coalesce(p_mon->>'rol', rol),
    correo = lower(coalesce(trim(p_mon->>'correo'), correo)) where id = i;
  if length(d) >= 6 then update efsrt.monitores set dni_hash = efsrt.h(d) where id = i; end if;
  return i;
end $$;

create or replace function public.efsrt_save_extra(p_token uuid, p_sec text, p_est text, p_trab text) returns void
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token);
begin
  if s.role <> 'admin' and not exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref) then
    raise exception 'sin_permiso' using errcode = '42501'; end if;
  insert into efsrt.extra(sec_id, mejor_est, mejor_trab) values (p_sec, coalesce(trim(p_est),''), coalesce(trim(p_trab),''))
  on conflict (sec_id) do update set mejor_est = excluded.mejor_est, mejor_trab = excluded.mejor_trab;
end $$;

create or replace function public.efsrt_save_mype(p_token uuid, p_m jsonb) returns uuid
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token); i uuid := nullif(p_m->>'id','')::uuid; sec text := p_m->>'sec'; owner text; dat jsonb := p_m - 'id' - 'sec' - 'doc';
begin
  if i is not null then select sec_id into sec from efsrt.mypes where id = i; end if;
  select doc_key into owner from efsrt.secciones where id = sec;
  if not found then raise exception 'seccion_invalida'; end if;
  if s.role <> 'admin' and owner is distinct from s.ref then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if i is null then insert into efsrt.mypes(sec_id, doc_key, data) values (sec, owner, dat) returning id into i;
  else update efsrt.mypes set data = dat, updated_at = now() where id = i; end if;
  return i;
end $$;

create or replace function public.efsrt_del_mype(p_token uuid, p_id uuid) returns void
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token);
begin
  delete from efsrt.mypes where id = p_id and (s.role = 'admin' or doc_key = s.ref);
end $$;

grant execute on function public.efsrt_login(text), public.efsrt_logout(uuid), public.efsrt_data(uuid),
  public.efsrt_save_doc(uuid,text,jsonb,text), public.efsrt_save_sec(uuid,jsonb), public.efsrt_save_mon(uuid,jsonb,text),
  public.efsrt_save_extra(uuid,text,text,text), public.efsrt_save_mype(uuid,jsonb), public.efsrt_del_mype(uuid,uuid)
  to anon, authenticated;

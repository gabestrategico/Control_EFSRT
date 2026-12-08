-- Control EFSRT · eliminar docente (ejecutar en SQL Editor)
create or replace function public.efsrt_del_doc(p_token uuid, p_key text) returns void
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token);
begin
  if s.role <> 'admin' then raise exception 'sin_permiso' using errcode = '42501'; end if;
  if exists (select 1 from efsrt.mypes where doc_key = p_key) then raise exception 'tiene_mypes'; end if;
  delete from efsrt.secciones where doc_key = p_key;
  delete from efsrt.docentes where key = p_key;
end $$;
grant execute on function public.efsrt_del_doc(uuid, text) to anon, authenticated;

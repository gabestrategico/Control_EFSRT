-- Control EFSRT · validación para guardar archivos en Drive (la usa el script de Google). Ejecutar en SQL Editor.
create or replace function public.efsrt_can_upload(p_token uuid, p_sec text) returns boolean
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones;
begin
  select * into s from efsrt.sesiones where token = p_token and created_at > now() - interval '30 days';
  if not found then return false; end if;
  return s.role = 'admin' or exists (select 1 from efsrt.secciones where id = p_sec and doc_key = s.ref);
end $$;
grant execute on function public.efsrt_can_upload(uuid, text) to anon, authenticated;

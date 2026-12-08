-- Control EFSRT: vista de todos los estudiantes (solo monitor/PTC) para verlos y editarlos.
create or replace function public.efsrt_estudiantes_todos(p_token uuid) returns jsonb
language plpgsql security definer set search_path = efsrt, public as $$
declare s efsrt.sesiones := efsrt._who(p_token);
begin
  if s.role <> 'admin' then raise exception 'sin_permiso' using errcode = '42501'; end if;
  return (select coalesce(jsonb_agg(jsonb_build_object('sec',sec_id,'codigo',codigo,'nombre',nombre,'dni',dni,'tel',tel,'correo',correo) order by nombre),'[]'::jsonb) from efsrt.estudiantes);
end $$;
grant execute on function public.efsrt_estudiantes_todos(uuid) to anon, authenticated;

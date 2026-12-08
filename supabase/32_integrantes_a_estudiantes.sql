-- Control EFSRT: los "integrantes" escritos a mano en cada MYPE ya no se usan; el equipo son los estudiantes elegidos.
-- Pasa los integrantes antiguos a "estudiantes elegidos" (buscándolos en la lista de la sección por DNI o por nombre)
-- para que lo que editas en Estudiantes (teléfono, correo...) se vea igual en BBDD y en las hojas de Google.
-- Solo limpia los integrantes de una MYPE si TODOS se encontraron en la lista de su sección. Ejecutar UNA vez.

do $$
declare r record; sel jsonb; faltan int;
begin
  for r in select m.id, m.sec_id, m.data from efsrt.mypes m
           where jsonb_array_length(coalesce(m.data->'integ','[]'::jsonb)) > 0 loop
    select count(*) into faltan from jsonb_array_elements(r.data->'integ') i
      where not exists (select 1 from efsrt.estudiantes e where e.sec_id = r.sec_id
            and ((nullif(i->>'dni','') is not null and e.dni = i->>'dni') or lower(trim(e.nombre)) = lower(trim(i->>'nombre'))));
    if faltan > 0 then
      raise notice 'MYPE % (sección %): % integrante(s) no están en la lista de estudiantes; se dejó como estaba.', r.id, r.sec_id, faltan;
      continue;
    end if;
    select coalesce(jsonb_agg(distinct jsonb_build_object('codigo', e.codigo, 'nombre', e.nombre)), '[]'::jsonb) into sel
      from jsonb_array_elements(r.data->'integ') i
      join efsrt.estudiantes e on e.sec_id = r.sec_id
        and ((nullif(i->>'dni','') is not null and e.dni = i->>'dni') or lower(trim(e.nombre)) = lower(trim(i->>'nombre')));
    insert into efsrt.extra(sec_id, mejor_est, mejor_est_json) values (r.sec_id, '', sel)
      on conflict (sec_id) do update set mejor_est_json = (
        select coalesce(jsonb_agg(q.x), '[]'::jsonb) from (
          select distinct on (x->>'codigo') x from jsonb_array_elements(efsrt.extra.mejor_est_json || excluded.mejor_est_json) x order by x->>'codigo') q);
    update efsrt.extra set
      mejor_est = coalesce((select string_agg(v->>'nombre', '; ') from jsonb_array_elements(mejor_est_json) v), ''),
      mejor_grupo = case when mejor_grupo = '' then coalesce((select data->>'mype' from efsrt.mypes where id = r.id), '') else mejor_grupo end
      where sec_id = r.sec_id;
    update efsrt.mypes set data = data - 'integ' where id = r.id;
  end loop;
end $$;

-- Revisión: MYPE que aún conservan integrantes sueltos (no estaban en la lista de la sección)
select m.data->>'mype' as mype, m.sec_id, jsonb_array_length(m.data->'integ') as integrantes
from efsrt.mypes m where jsonb_array_length(coalesce(m.data->'integ','[]'::jsonb)) > 0;

-- Control EFSRT: junta docentes que comparten el MISMO correo o el MISMO DNI.
-- Regla de seguridad: NO junta si el grupo tiene DOS DNI distintos (serían personas diferentes con correo compartido).
-- Se queda con el que tiene DNI / más secciones; los demás pasan sus secciones, MYPE, correo y teléfono y se borran.

-- PARTE 1 (solo vista previa): ejecuta esto primero para ver qué se va a juntar
select lower(correo) as dato, count(*) n, string_agg(name || coalesce(' [DNI ' || nullif(dni,'') || ']',''), '  |  ') as docentes
from efsrt.docentes where correo ~ '^[^/ ,;]+@[^/ ,;]+$'
group by lower(correo) having count(*) > 1
union all
select 'DNI ' || dni, count(*), string_agg(name, '  |  ') from efsrt.docentes where dni <> ''
group by dni having count(*) > 1;

-- PARTE 2: la fusión
do $$
declare g record; keep text; d text; r record;
begin
  for r in
    select k from (
      select 'c:' || lower(correo) k from efsrt.docentes where correo ~ '^[^/ ,;]+@[^/ ,;]+$'
      union all select 'd:' || dni from efsrt.docentes where dni <> '') q
    group by k having count(*) > 1
  loop
    create temp table if not exists _g(key text) on commit drop; truncate _g;
    insert into _g select key from efsrt.docentes
      where (left(r.k,2) = 'c:' and lower(correo) = substr(r.k,3) and correo ~ '^[^/ ,;]+@[^/ ,;]+$')
         or (left(r.k,2) = 'd:' and dni = substr(r.k,3));
    if (select count(*) from _g) < 2 then continue; end if;
    if (select count(distinct x.dni) from efsrt.docentes x join _g using (key) where x.dni <> '') > 1 then continue; end if;
    select x.key into keep from efsrt.docentes x join _g using (key)
      order by (x.dni <> '') desc, (select count(*) from efsrt.secciones s where s.doc_key = x.key) desc, x.key limit 1;
    for d in select key from _g where key <> keep loop
      update efsrt.secciones set doc_key = keep where doc_key = d;
      update efsrt.mypes set doc_key = keep where doc_key = d;
      update efsrt.docentes k set
        correo = case when k.correo = '' then x.correo else k.correo end,
        tel = case when k.tel = '' then x.tel else k.tel end,
        dni = case when k.dni = '' then x.dni else k.dni end,
        dni_hash = case when k.dni_hash = '' then x.dni_hash else k.dni_hash end
        from efsrt.docentes x where k.key = keep and x.key = d;
      delete from efsrt.sesiones where ref = d;
      delete from efsrt.docentes where key = d;
    end loop;
  end loop;
end $$;

-- Revisión: lo que quede aquí son casos con DNI distintos (personas diferentes) o que revisar a mano
select lower(correo) as correo, count(*) n, string_agg(name || ' [DNI ' || coalesce(nullif(dni,''),'falta') || ']', '  |  ') as docentes
from efsrt.docentes where correo ~ '^[^/ ,;]+@[^/ ,;]+$' group by lower(correo) having count(*) > 1;

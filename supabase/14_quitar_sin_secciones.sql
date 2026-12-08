-- Control EFSRT: dejar solo docentes que tienen secciones de Experiencias Formativas.
-- PARTE 1 (vista previa): docentes SIN secciones y SIN MYPE que se van a borrar
select key, name, correo, dni from efsrt.docentes d
where not exists (select 1 from efsrt.secciones s where s.doc_key = d.key)
  and not exists (select 1 from efsrt.mypes m where m.doc_key = d.key)
order by name;

-- PARTE 2 (borrado). Ejecútala solo si la lista de arriba es correcta. No se puede deshacer.
delete from efsrt.sesiones where ref in (select key from efsrt.docentes d
  where not exists (select 1 from efsrt.secciones s where s.doc_key = d.key)
    and not exists (select 1 from efsrt.mypes m where m.doc_key = d.key));
delete from efsrt.docentes d
where not exists (select 1 from efsrt.secciones s where s.doc_key = d.key)
  and not exists (select 1 from efsrt.mypes m where m.doc_key = d.key);

select count(*) as docentes_restantes from efsrt.docentes;

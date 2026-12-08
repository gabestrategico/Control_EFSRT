-- Control EFSRT: arregla nombres con tildes mal codificadas (Azaã±a -> Azaña) y fusiona docentes duplicados.
-- Ejecutar UNA vez en el SQL Editor. Se queda con el registro que tiene DNI (o más secciones),
-- le pasa las secciones, MYPE, correo y teléfono del duplicado y borra el duplicado.

-- 1) tildes mal codificadas
update efsrt.docentes set name =
  replace(replace(replace(replace(replace(replace(replace(replace(replace(replace(name,
  'Ã±','ñ'),'ã±','ñ'),'Ã‘','Ñ'),'Ã¡','á'),'Ã©','é'),'Ã­','í'),'Ã³','ó'),'Ãº','ú'),'Ã','Á'),'Ãš','Ú')
where name ~ '[ÃãÂ]';

-- 2) fusionar duplicados (mismo nombre sin tildes/mayúsculas, sin importar el orden de las palabras)
do $$
declare g record; keep text; d text;
begin
  create temp table _dk on commit drop as
    select key, name,
      (select string_agg(w, ' ' order by w) from unnest(string_to_array(
         regexp_replace(translate(upper(name),'ÁÉÍÓÚÜÑ','AEIOUUN'),'[^A-Z ]',' ','g'),' ')) w where w <> '') nk
    from efsrt.docentes;
  for g in select nk from _dk group by nk having count(*) > 1 loop
    select k.key into keep from _dk k join efsrt.docentes x on x.key = k.key where k.nk = g.nk
      order by (x.dni <> '') desc, (x.dni_hash <> '') desc,
               (select count(*) from efsrt.secciones s where s.doc_key = x.key) desc, x.key limit 1;
    for d in select key from _dk where nk = g.nk and key <> keep loop
      update efsrt.secciones set doc_key = keep where doc_key = d;
      update efsrt.mypes set doc_key = keep where doc_key = d;
      update efsrt.docentes k set
        correo = case when k.correo = '' then x.correo else k.correo end,
        tel    = case when k.tel = '' then x.tel else k.tel end
      from efsrt.docentes x where k.key = keep and x.key = d;
      delete from efsrt.sesiones where ref = d;
      delete from efsrt.docentes where key = d;
    end loop;
  end loop;
end $$;

-- Revisión: no debe quedar ningún nombre repetido
select name, count(*) from efsrt.docentes group by name having count(*) > 1;

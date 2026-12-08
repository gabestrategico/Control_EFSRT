-- Control EFSRT: nombres de personas y empresas en Formato Título (solo los que están todo en minúscula o todo en MAYÚSCULA).
update efsrt.docentes  set name   = initcap(name)   where name   = lower(name)   or name   = upper(name);
update efsrt.monitores set name   = initcap(name)   where name   = lower(name)   or name   = upper(name);
update efsrt.empresas  set nombre = initcap(nombre) where nombre = lower(nombre) or nombre = upper(nombre);
update efsrt.mypes set data = data
  || jsonb_build_object('mype', initcap(data->>'mype')) where data ? 'mype' and (data->>'mype' = lower(data->>'mype') or data->>'mype' = upper(data->>'mype')) and data->>'mype' <> '';
update efsrt.mypes set data = data
  || jsonb_build_object('empresario', initcap(data->>'empresario')) where data ? 'empresario' and (data->>'empresario' = lower(data->>'empresario') or data->>'empresario' = upper(data->>'empresario')) and data->>'empresario' <> '';
-- (en la web los nombres ya se muestran con mayúsculas aunque no ejecutes esto; el script solo corrige lo guardado)

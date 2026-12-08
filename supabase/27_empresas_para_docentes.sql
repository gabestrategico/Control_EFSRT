-- Control EFSRT: los docentes también ven el listado de MYPE (RUC, nombre, sector, correo, teléfono, asesoría) para autocompletar al agregar una MYPE.
-- Ejecutar en el SQL Editor.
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
    'empresas', (select coalesce(jsonb_agg(case when adm then jsonb_build_object('ruc',ruc,'nombre',nombre,'correo',correo,'tel',tel,'sector',sector,
                  'asesoria',asesoria,'status',status,'sugerido',sugerido,'comentario',comentario,'otras',otras)
                  else jsonb_build_object('ruc',ruc,'nombre',nombre,'correo',correo,'tel',tel,'sector',sector,'asesoria',asesoria) end order by nombre),'[]'::jsonb) from efsrt.empresas),
    'mypes', (select coalesce(jsonb_agg(jsonb_build_object('id',id,'sec',sec_id,'doc',doc_key) || data),'[]'::jsonb)
              from efsrt.mypes where adm or doc_key = s.ref),
    'extra', (select coalesce(jsonb_object_agg(e.sec_id, jsonb_build_object('mejorEst',e.mejor_est,'mejorTrab',e.mejor_trab,'estSel',(select coalesce(jsonb_agg(jsonb_build_object('codigo',q->>'codigo','nombre',q->>'nombre','dni',coalesce(s2.dni,q->>'dni',''),'tel',coalesce(s2.tel,q->>'tel',''),'correo',coalesce(s2.correo,q->>'correo',''))),'[]'::jsonb) from jsonb_array_elements(e.mejor_est_json) q left join efsrt.estudiantes s2 on s2.sec_id = e.sec_id and s2.codigo = q->>'codigo'),'grupo',e.mejor_grupo,
                'tipo',e.trabajo_tipo,'ref',e.trabajo_ref,'nombre',e.trabajo_nombre,'fecha',e.trabajo_at)),'{}'::jsonb)
              from efsrt.extra e join efsrt.secciones x on x.id = e.sec_id where adm or x.doc_key = s.ref),
    'nEst', (select coalesce(jsonb_object_agg(sec_id, n),'{}'::jsonb) from (select e.sec_id, count(*) n from efsrt.estudiantes e
              join efsrt.secciones x on x.id = e.sec_id where adm or x.doc_key = s.ref group by e.sec_id) q));
end $$;

grant execute on function public.efsrt_data(uuid) to anon, authenticated;

-- Control EFSRT: datos de contacto de estudiantes + agregar estudiantes manualmente.
-- PASO 1: ejecuta este archivo en el SQL Editor.
alter table efsrt.estudiantes add column if not exists dni text not null default '';
alter table efsrt.estudiantes add column if not exists tel text not null default '';
alter table efsrt.estudiantes add column if not exists correo text not null default '';

-- tabla temporal para importar el CSV (supabase/contactos_estudiantes.csv)
create table if not exists efsrt.contactos_tmp (codigo text, dni text, tel text, correo text);
alter table efsrt.contactos_tmp enable row level security;
revoke all on efsrt.contactos_tmp from anon, authenticated, public;
-- PASO 2: Table Editor > esquema efsrt > contactos_tmp > Insert > Import data from CSV > contactos_estudiantes.csv
-- PASO 3: ejecuta 17_contactos_funciones.sql

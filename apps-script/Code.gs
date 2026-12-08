/**
 * Control EFSRT - Apps Script (aplicación web).
 *  - upload: guarda el mejor trabajo en la carpeta de Drive y borra (papelera) el anterior de la misma sección.
 *  - borrar: manda a la papelera el archivo del mejor trabajo de una sección.
 *  - sync:   reescribe las hojas de Google (BBDD DOCENTES ALUMNOS MYPE y REPORTE) con los datos actuales de Supabase.
 * Antes de actuar valida con Supabase que la persona haya ingresado con su DNI y tenga permiso sobre esa sección.
 * SYNC_SECRET debe ser el mismo valor que guardó supabase/22_sync_hojas.sql (no lo subas a GitHub).
 */
const FOLDER_ID    = '19ub_2x60bkBK6uwB3tDb0v_VumCy92B_';
const SUPABASE_URL = 'https://fzwzgrrixboafqzyyvoj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_4SutqgCs0cAMGNgJMIwRFw_ELeZxTuD';
const SYNC_SECRET  = '__SYNC_SECRET__';
const SS_BBDD = '1qRhEpBrCdn1yYY3UVHKP1N3_Tj3_9gGRFtczVNM6b1M', GID_BBDD = 1634564871, GID_ASESORES = 974400240;
const SS_REP  = '16DRB32bvXVJHcU9y9RAqx9GuswZuHS7dFj2tLH5ifCE', GID_REP = 729089891;
const MAX_BYTES  = 15 * 1024 * 1024;
const PERMITIDOS = ['application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    const accion = d.accion || 'upload';
    if (!d.token) return salida({ error: 'datos_incompletos' });
    if (accion === 'sync') {
      if (rpc('efsrt_can_sync', { p_token: d.token }) !== true) return salida({ error: 'sin_permiso' });
      return salida(sincronizar());
    }
    if (!d.sec) return salida({ error: 'datos_incompletos' });
    if (rpc('efsrt_can_upload', { p_token: d.token, p_sec: d.sec }) !== true) return salida({ error: 'sin_permiso' });

    if (accion === 'borrar') return salida({ ok: true, borrado: papelera(d.url, d.sec) });

    // upload
    if (!d.name || !d.data) return salida({ error: 'datos_incompletos' });
    if (PERMITIDOS.indexOf(d.mime) < 0) return salida({ error: 'tipo_no_permitido' });
    const bytes = Utilities.base64Decode(d.data);
    if (bytes.length > MAX_BYTES) return salida({ error: 'archivo_muy_grande' });
    const nombre = String(d.name).replace(/[\/:*?"<>|]/g, '-').slice(0, 180);
    const archivo = DriveApp.getFolderById(FOLDER_ID).createFile(Utilities.newBlob(bytes, d.mime, nombre));
    try { archivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {}
    // un solo mejor trabajo por sección: el anterior (si estaba en esta carpeta) va a la papelera
    if (d.prev) papelera(d.prev, d.sec, archivo.getId());
    return salida({ url: archivo.getUrl(), name: archivo.getName() });
  } catch (err) {
    return salida({ error: String(err) });
  }
}

function rpc(fn, args) {
  const r = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/' + fn, {
    method: 'post', contentType: 'application/json', muteHttpExceptions: true,
    headers: { apikey: SUPABASE_KEY }, payload: JSON.stringify(args)
  });
  if (r.getResponseCode() !== 200) throw new Error(fn + ': ' + r.getContentText().slice(0, 200));
  return JSON.parse(r.getContentText());
}

function idDeUrl(u) { const m = String(u || '').match(/\/d\/([\w-]+)/) || String(u || '').match(/[?&]id=([\w-]+)/); return m ? m[1] : ''; }

// manda a la papelera SOLO si el archivo está en nuestra carpeta y es el trabajo actual de esa sección
function papelera(url, sec, exceptoId) {
  const id = idDeUrl(url);
  if (!id || id === exceptoId) return false;
  const datos = rpc('efsrt_sync_data', { p_secret: SYNC_SECRET });
  const actuales = [(datos.extra[sec] || {}).ref].concat(datos.mypes.filter(function (m) { return m.sec === sec; }).map(function (m) { return m.link; }));
  if (!actuales.some(function (u) { return idDeUrl(u) === id; })) return false;
  try {
    const f = DriveApp.getFileById(id), ps = f.getParents();
    while (ps.hasNext()) if (ps.next().getId() === FOLDER_ID) { f.setTrashed(true); return true; }
  } catch (err) {}
  return false;
}

// ---------- hojas de Google ----------
function hoja(ss, gid) { return ss.getSheets().filter(function (s) { return s.getSheetId() === gid; })[0]; }

function escribir(sh, filas, ncols) {
  const max = Math.max(sh.getMaxRows(), 2);
  sh.getRange(2, 1, max - 1, Math.max(ncols, sh.getMaxColumns())).breakApart().clearContent();
  if (!filas.length) return;
  if (sh.getMaxRows() < filas.length + 1) sh.insertRowsAfter(sh.getMaxRows(), filas.length + 1 - sh.getMaxRows());
  sh.getRange(2, 1, filas.length, ncols).setValues(filas);
}

function sincronizar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { error: 'ocupado' };
  try {
    const D = rpc('efsrt_sync_data', { p_secret: SYNC_SECRET });
    const docs = {}, secs = {};
    D.docentes.forEach(function (x) { docs[x.key] = x; });
    D.secciones.forEach(function (x) { secs[x.id] = x; });
    const mypes = D.mypes.slice().sort(function (a, b) {
      return ((docs[a.doc] || {}).name || '').localeCompare((docs[b.doc] || {}).name || '') || ((secs[a.sec] || {}).nrc || '').localeCompare((secs[b.sec] || {}).nrc || '');
    });
    const trabajo = function (m) { return ((D.extra[m.sec] || {}).ref) || m.link || ''; };

    // BBDD DOCENTES ALUMNOS MYPE: una fila por integrante / mejor estudiante
    let n = 0; const filasB = [];
    mypes.forEach(function (m) {
      const d = docs[m.doc] || {};
      const ints = (m.integ && m.integ.length) ? m.integ : ((D.extra[m.sec] || {}).estSel || []);
      (ints.length ? ints : [{}]).forEach(function (i) {
        filasB.push([++n, i.nombre || '', i.dni || '', i.tel || '', i.correo || '', m.ciclo || (secs[m.sec] || {}).ciclo || '', m.asesoria || '', m.ruc || '',
          m.empresario || '', m.mype || '', m.correoEmp || '', m.telEmp || '', d.name || '', d.dni || '', d.tel || '', d.correo || '']);
      });
    });
    const ssB = SpreadsheetApp.openById(SS_BBDD);
    escribir(hoja(ssB, GID_BBDD), filasB, 16);

    // pestaña de asesores: un docente por fila con sus asesorías y cantidad de secciones
    const porDoc = {};
    mypes.forEach(function (m) {
      const o = porDoc[m.doc] = porDoc[m.doc] || { ase: [], secs: {} };
      if (m.asesoria && o.ase.indexOf(m.asesoria) < 0) o.ase.push(m.asesoria);
      o.secs[m.sec] = 1;
    });
    let k = 0;
    const filasA = Object.keys(porDoc).map(function (key) { const d = docs[key] || {};
      return [++k, d.name || '', porDoc[key].ase.join(' / '), d.correo || '', d.tel || '', d.dni || '', 'Docente', Object.keys(porDoc[key].secs).length]; });
    const hA = hoja(ssB, GID_ASESORES); if (hA) escribir(hA, filasA, 8);

    // REPORTE
    let p = 0;
    const filasR = mypes.map(function (m) { const s = secs[m.sec] || {}, d = docs[m.doc] || {};
      return ['', m.ciclo || s.ciclo || '', m.asesoria || '', m.carrera || '', s.seccion || '', s.nrc || '', s.sede || '', d.name || '', m.ruc || '', m.mype || '', m.empresario || '', trabajo(m), ++p]; });
    escribir(hoja(SpreadsheetApp.openById(SS_REP), GID_REP), filasR, 13);
    SpreadsheetApp.flush();
    return { ok: true, bbdd: filasB.length, reporte: filasR.length };
  } finally { lock.releaseLock(); }
}

function salida(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/*
 INSTRUCCIONES al cambiar este código: Implementar > Administrar implementaciones > Editar > Nueva versión > Implementar.
 (Hace falta aceptar de nuevo los permisos: ahora también edita tus hojas de Google.)
*/

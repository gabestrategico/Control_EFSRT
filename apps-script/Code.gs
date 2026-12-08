/**
 * Control EFSRT - Apps Script (aplicación web): upload / borrar / sync (en las dos direcciones).
 *  - upload: guarda el mejor trabajo en la carpeta de Drive y manda a la papelera el anterior de la misma sección.
 *  - borrar: manda a la papelera el archivo del mejor trabajo de una sección.
 *  - sync:   1) trae a la base los cambios que alguien hizo directamente en las hojas de Google (comparando con la
 *               última copia que escribió este script) y 2) vuelve a escribir las hojas con los datos de la base.
 * Antes de actuar valida con Supabase que la persona haya ingresado con su DNI. SYNC_SECRET debe ser el mismo valor
 * que guardó supabase/22_sync_hojas.sql (no lo subas a GitHub).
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

    if (!d.name || !d.data) return salida({ error: 'datos_incompletos' });
    if (PERMITIDOS.indexOf(d.mime) < 0) return salida({ error: 'tipo_no_permitido' });
    const bytes = Utilities.base64Decode(d.data);
    if (bytes.length > MAX_BYTES) return salida({ error: 'archivo_muy_grande' });
    const nombre = String(d.name).replace(/[\/:*?"<>|]/g, '-').slice(0, 180);
    const archivo = DriveApp.getFolderById(FOLDER_ID).createFile(Utilities.newBlob(bytes, d.mime, nombre));
    try { archivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) {}
    if (d.prev) papelera(d.prev, d.sec, archivo.getId());
    return salida({ url: archivo.getUrl(), name: archivo.getName() });
  } catch (err) {
    return salida({ error: String(err) });
  }
}

// Enlace "Actualizar" dentro de las hojas de Google: ?a=sync&k=<clave>
function doGet(e) {
  const p = (e && e.parameter) || {};
  if (p.a === 'sync' && p.k === SYNC_SECRET.slice(0, 10)) {
    try {
      const r = sincronizar();
      return ContentService.createTextOutput(r.ok ? 'Listo: hojas y panel sincronizados (' + r.aplicados + ' cambio(s) de la hoja aplicados al panel). Vuelve a la hoja.' : 'No se pudo: ' + (r.error || ''));
    } catch (err) { return ContentService.createTextOutput('Error: ' + err); }
  }
  return ContentService.createTextOutput('Control EFSRT');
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
const txt = function (v) { return String(v == null ? '' : v).trim(); };

function escribir(sh, filas, ncols, textoCols, primeraOculta, nOcultas) {
  if (sh.getMaxColumns() < ncols + 6) sh.insertColumnsAfter(sh.getMaxColumns(), ncols + 6 - sh.getMaxColumns());
  const max = Math.max(sh.getMaxRows(), 2);
  sh.getRange(2, 1, max - 1, ncols).breakApart().clearContent();
  if (!filas.length) return;
  if (sh.getMaxRows() < filas.length + 1) sh.insertRowsAfter(sh.getMaxRows(), filas.length + 1 - sh.getMaxRows());
  (textoCols || []).forEach(function (c) { sh.getRange(2, c, filas.length, 1).setNumberFormat('@'); });
  sh.getRange(2, 1, filas.length, ncols).setValues(filas);
  if (primeraOculta) sh.hideColumns(primeraOculta, nOcultas);
}

// copia de lo último que escribió el script: sirve para saber qué cambió alguien en la hoja
function guardarCopia(ss, nombre, filas, ncols) {
  let sn = ss.getSheetByName(nombre) || ss.insertSheet(nombre);
  sn.clear();
  if (filas.length) {
    sn.getRange(1, 1, filas.length, ncols).setNumberFormat('@').setValues(filas.map(function (r) { return r.map(function (v) { return txt(v); }); }));
  }
  sn.hideSheet();
}

function enlaceActualizar(sh, col) {
  const url = ScriptApp.getService().getUrl() + '?a=sync&k=' + SYNC_SECRET.slice(0, 10);
  if (sh.getMaxColumns() < col) sh.insertColumnsAfter(sh.getMaxColumns(), col - sh.getMaxColumns());
  sh.getRange(1, col).setFormula('=HYPERLINK("' + url + '","🔄 Actualizar (panel ⇄ hoja)")');
  sh.getRange(1, col).setNote('Pulsa para enviar al panel lo que editaste aquí y traer lo último del panel.\nLas columnas ocultas (identificadores) no se tocan. Las filas nuevas se agregan desde el panel.');
}

// --- columnas que se pueden editar desde la hoja (índice desde 0) ---
const EDIT_BBDD = { integ: { 1: 'nombre', 2: 'dni', 3: 'tel', 4: 'correo' }, mype: { 5: 'ciclo', 6: 'asesoria', 7: 'ruc', 8: 'empresario', 9: 'mype', 10: 'correoEmp', 11: 'telEmp' }, doc: { 14: 'tel', 15: 'correo' } };
const EDIT_REP  = { mype: { 1: 'ciclo', 2: 'asesoria', 3: 'carrera', 8: 'ruc', 9: 'mype', 10: 'empresario', 11: 'link' } };

function llaveBBDD(r) { return txt(r[16]) + '|' + txt(r[17]); }
function llaveREP(r)  { return txt(r[13]); }

// Trae a la base los cambios hechos en las hojas. Devuelve cuántos cambios aplicó.
function traerCambios() {
  const secDe = {};
  rpc('efsrt_sync_data', { p_secret: SYNC_SECRET }).mypes.forEach(function (m) { secDe[m.id] = m.sec; });
  let aplicados = 0;
  const aplicar = function (kind, id, sec, patch) {
    if (!Object.keys(patch).length) return;
    if (kind === 'mype' && patch.link !== undefined && patch._oldLink) { papelera(patch._oldLink, secDe[id], ''); }
    delete patch._oldLink;
    rpc('efsrt_sheet_apply', { p_secret: SYNC_SECRET, p_kind: kind, p_id: id, p_sec: sec || '', p_patch: patch });
    aplicados++;
  };
  [{ ss: SS_BBDD, gid: GID_BBDD, snap: '_snap_bbdd', n: 19, ed: EDIT_BBDD, llave: llaveBBDD, bbdd: true },
   { ss: SS_REP,  gid: GID_REP,  snap: '_snap_rep',  n: 14, ed: EDIT_REP,  llave: llaveREP,  bbdd: false }].forEach(function (c) {
    const ss = SpreadsheetApp.openById(c.ss), sh = hoja(ss, c.gid), sn = ss.getSheetByName(c.snap);
    if (!sh || !sn || sn.getLastRow() < 1 || sh.getLastRow() < 2) return;
    const actual = sh.getRange(2, 1, sh.getLastRow() - 1, c.n).getDisplayValues();
    const copia = {}; sn.getRange(1, 1, sn.getLastRow(), c.n).getValues().forEach(function (r) { copia[c.llave(r)] = r; });
    actual.forEach(function (r) {
      const o = copia[c.llave(r)]; if (!o) return;
      const cambios = function (mapa) { const p = {}; let hay = false;
        Object.keys(mapa).forEach(function (i) { if (txt(r[i]) !== txt(o[i])) { p[mapa[i]] = txt(r[i]); hay = true; if (mapa[i] === 'link') p._oldLink = txt(o[i]); } });
        return hay ? p : {}; };
      const mid = c.bbdd ? txt(r[16]) : txt(r[13]);
      if (!mid) return;
      aplicar('mype', mid, '', cambios(c.ed.mype));
      if (c.bbdd) {
        const origen = txt(r[17]).split('|'), pi = cambios(c.ed.integ);
        if (Object.keys(pi).length) {
          if (origen[0] === 'e') aplicar('est', origen[1], origen[2], pi);
          else if (origen[0] === 'i') { pi.idx = Number(origen[1]); aplicar('integ', mid, '', pi); }
        }
        aplicar('doc', txt(r[18]), '', cambios(c.ed.doc));
      }
    });
  });
  return aplicados;
}

function sincronizar() {
  const lock = LockService.getScriptLock();
  if (!lock.tryLock(25000)) return { error: 'ocupado' };
  try {
    const aplicados = traerCambios();   // 1) hoja -> panel
    const D = rpc('efsrt_sync_data', { p_secret: SYNC_SECRET });   // 2) panel -> hoja
    const docs = {}, secs = {};
    D.docentes.forEach(function (x) { docs[x.key] = x; });
    D.secciones.forEach(function (x) { secs[x.id] = x; });
    const mypes = D.mypes.slice().sort(function (a, b) {
      return ((docs[a.doc] || {}).name || '').localeCompare((docs[b.doc] || {}).name || '') || ((secs[a.sec] || {}).nrc || '').localeCompare((secs[b.sec] || {}).nrc || '');
    });
    const trabajo = function (m) { return ((D.extra[m.sec] || {}).ref) || m.link || ''; };

    // BBDD DOCENTES ALUMNOS MYPE: una fila por integrante / mejor estudiante (cols Q,R,S = identificadores ocultos)
    let n = 0; const filasB = [];
    mypes.forEach(function (m) {
      const d = docs[m.doc] || {};
      const integ = (m.integ && m.integ.length) ? m.integ.map(function (i, k) { return { i: i, o: 'i|' + k }; })
        : ((D.extra[m.sec] || {}).estSel || []).map(function (i) { return { i: i, o: 'e|' + i.codigo + '|' + m.sec }; });
      (integ.length ? integ : [{ i: {}, o: '-' }]).forEach(function (x) {
        const i = x.i;
        filasB.push([++n, i.nombre || '', i.dni || '', i.tel || '', i.correo || '', m.ciclo || (secs[m.sec] || {}).ciclo || '', m.asesoria || '', m.ruc || '',
          m.empresario || '', m.mype || '', m.correoEmp || '', m.telEmp || '', d.name || '', d.dni || '', d.tel || '', d.correo || '', m.id, x.o, m.doc || '']);
      });
    });
    const ssB = SpreadsheetApp.openById(SS_BBDD), shB = hoja(ssB, GID_BBDD);
    escribir(shB, filasB, 19, [3, 4, 8, 12, 14, 15], 17, 3);
    guardarCopia(ssB, '_snap_bbdd', filasB, 19);
    enlaceActualizar(shB, 21);

    // pestaña de asesores: un docente por fila (solo lectura, se regenera)
    const porDoc = {};
    mypes.forEach(function (m) {
      const o = porDoc[m.doc] = porDoc[m.doc] || { ase: [], secs: {} };
      if (m.asesoria && o.ase.indexOf(m.asesoria) < 0) o.ase.push(m.asesoria);
      o.secs[m.sec] = 1;
    });
    let k = 0;
    const filasA = Object.keys(porDoc).map(function (key) { const d = docs[key] || {};
      return [++k, d.name || '', porDoc[key].ase.join(' / '), d.correo || '', d.tel || '', d.dni || '', 'Docente', Object.keys(porDoc[key].secs).length]; });
    const hA = hoja(ssB, GID_ASESORES); if (hA) escribir(hA, filasA, 8, [5, 6]);

    // REPORTE (col N = identificador oculto)
    let p = 0;
    const filasR = mypes.map(function (m) { const s = secs[m.sec] || {}, d = docs[m.doc] || {};
      return ['', m.ciclo || s.ciclo || '', m.asesoria || '', m.carrera || '', s.seccion || '', s.nrc || '', s.sede || '', d.name || '', m.ruc || '', m.mype || '', m.empresario || '', trabajo(m), ++p, m.id]; });
    const ssR = SpreadsheetApp.openById(SS_REP), shR = hoja(ssR, GID_REP);
    escribir(shR, filasR, 14, [9], 14, 1);
    guardarCopia(ssR, '_snap_rep', filasR, 14);
    enlaceActualizar(shR, 16);
    SpreadsheetApp.flush();
    return { ok: true, aplicados: aplicados, bbdd: filasB.length, reporte: filasR.length };
  } finally { lock.releaseLock(); }
}

function salida(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/*
 Al cambiar este código: Implementar > Administrar implementaciones > Editar > Nueva versión > Implementar.
*/

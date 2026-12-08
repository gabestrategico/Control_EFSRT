/**
 * Control EFSRT - guardar archivos en la carpeta de Drive.
 * Se publica una sola vez como "Aplicación web" desde tu cuenta de Google (ver instrucciones al final).
 * Antes de guardar, valida con Supabase que la persona haya ingresado con su DNI y tenga permiso sobre esa sección.
 */
const FOLDER_ID    = '19ub_2x60bkBK6uwB3tDb0v_VumCy92B_';
const SUPABASE_URL = 'https://fzwzgrrixboafqzyyvoj.supabase.co';
const SUPABASE_KEY = 'sb_publishable_4SutqgCs0cAMGNgJMIwRFw_ELeZxTuD';
const MAX_BYTES    = 15 * 1024 * 1024;
const PERMITIDOS   = ['application/pdf', 'application/msword',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document'];

function doPost(e) {
  try {
    const d = JSON.parse(e.postData.contents);
    if (!d.token || !d.sec || !d.name || !d.data) return salida({ error: 'datos_incompletos' });
    if (PERMITIDOS.indexOf(d.mime) < 0) return salida({ error: 'tipo_no_permitido' });

    // 1) validar la sesión en Supabase
    const r = UrlFetchApp.fetch(SUPABASE_URL + '/rest/v1/rpc/efsrt_can_upload', {
      method: 'post', contentType: 'application/json', muteHttpExceptions: true,
      headers: { apikey: SUPABASE_KEY },
      payload: JSON.stringify({ p_token: d.token, p_sec: d.sec })
    });
    if (r.getResponseCode() !== 200 || JSON.parse(r.getContentText()) !== true) return salida({ error: 'sin_permiso' });

    // 2) guardar en la carpeta
    const bytes = Utilities.base64Decode(d.data);
    if (bytes.length > MAX_BYTES) return salida({ error: 'archivo_muy_grande' });
    const nombre = String(d.name).replace(/[\/:*?"<>|]/g, '-').slice(0, 180);
    const archivo = DriveApp.getFolderById(FOLDER_ID).createFile(Utilities.newBlob(bytes, d.mime, nombre));
    try { archivo.setSharing(DriveApp.Access.ANYONE_WITH_LINK, DriveApp.Permission.VIEW); } catch (err) { /* si tu organización lo bloquea, el archivo hereda el permiso de la carpeta */ }
    return salida({ url: archivo.getUrl(), name: archivo.getName() });
  } catch (err) {
    return salida({ error: String(err) });
  }
}

function salida(o) {
  return ContentService.createTextOutput(JSON.stringify(o)).setMimeType(ContentService.MimeType.JSON);
}

/*
 INSTRUCCIONES (una sola vez, con la cuenta dueña de la carpeta de Drive):
 1. Entra a https://script.google.com > Nuevo proyecto. Borra el código de ejemplo y pega todo este archivo.
 2. Implementar > Nueva implementación > tipo "Aplicación web".
      Ejecutar como: Yo (tu cuenta)      Quién tiene acceso: Cualquier persona
 3. Autoriza los permisos que pide (Drive y conexión externa).
 4. Copia la URL que termina en /exec y pégala en config.js, en driveUrl.
 Si cambias este código después, usa Implementar > Administrar implementaciones > Editar > Nueva versión.
*/

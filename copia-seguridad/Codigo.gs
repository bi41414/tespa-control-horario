/**
 * TESPA · Control horario — Copia de seguridad diaria en Google Sheets.
 *
 * Cada madrugada copia los fichajes, correcciones y validaciones de la jornada de anteayer
 * a una hoja de cálculo de tu Google Drive ("TESPA - Copia de seguridad fichajes"),
 * con una pestaña por mes. Es una segunda copia: los datos originales siguen en Firebase.
 *
 * Puesta en marcha (una sola vez): ejecuta la función `instalar` y acepta los permisos.
 */
const PROYECTO = 'tespa-control-horario';
const BASE = 'https://firestore.googleapis.com/v1/projects/' + PROYECTO + '/databases/(default)/documents';
const ZONA = 'Europe/Madrid';
const NOMBRE_HOJA = 'TESPA - Copia de seguridad fichajes';

function instalar() {
  const ss = hoja_();
  ScriptApp.getProjectTriggers().forEach(function (t) { ScriptApp.deleteTrigger(t); });
  ScriptApp.newTrigger('copiaDiaria').timeBased().everyDays(1).atHour(3).inTimezone(ZONA).create();
  copiaDiaria();
  Logger.log('Listo. Hoja: ' + ss.getUrl());
}

function copiaDiaria() {
  // Se copia la jornada de anteayer: así ya están cerradas las jornadas que pasan de medianoche
  // (la salida puede llegar hasta 16 h después de la entrada) y validadas por el responsable.
  const anteayer = Utilities.formatDate(new Date(Date.now() - 48 * 3600 * 1000), ZONA, 'yyyy-MM-dd');
  copiarFecha_(anteayer);
}

/** Para copiar días pasados a mano, por ejemplo: copiarRango('2026-12-01', '2026-12-31') */
function copiarRango(desde, hasta) {
  var d = new Date(desde + 'T12:00:00Z');
  const fin = new Date(hasta + 'T12:00:00Z');
  while (d <= fin) {
    copiarFecha_(Utilities.formatDate(d, 'UTC', 'yyyy-MM-dd'));
    d = new Date(d.getTime() + 24 * 3600 * 1000);
  }
}

function copiarFecha_(fecha) {
  const ss = hoja_();
  const registro = pestana_(ss, 'Registro de copias', ['Fecha copiada', 'Copiado el', 'Fichajes', 'Correcciones', 'Validaciones']);
  const hechas = registro.getLastRow() > 1 ? registro.getRange(2, 1, registro.getLastRow() - 1, 1).getDisplayValues().map(function (r) { return String(r[0]).replace(/^'/, ''); }) : [];
  if (hechas.indexOf(fecha) >= 0) return; // ya copiada

  const mes = fecha.slice(0, 7);
  const f_ = "'" + fecha; // como texto, para que la hoja no la convierta en fecha
  const fichajes = [], correcciones = [], validaciones = [];
  listarUsuarios_().forEach(function (u) {
    consulta_(u.id, 'fichajes', fecha).forEach(function (f) {
      fichajes.push([f_, u.nombre, u.dni, u.equipo, f.tipo, hora_(f.ts), f.ts || '', f.geo ? f.geo.lat : '', f.geo ? f.geo.lng : '', f.geo ? f.geo.precision : '', f.geoError || '', f._id]);
    });
    consulta_(u.id, 'correcciones', fecha).forEach(function (c) {
      correcciones.push([f_, u.nombre, c.tipo, c.accion, c.hora ? hora_(c.hora) : '', c.motivo, c.autorNombre || c.autor, c.creado || '']);
    });
    consulta_(u.id, 'jornadas', fecha).forEach(function (j) {
      validaciones.push([f_, u.nombre, j.estado, j.motivo || '', j.nota || '', ((j.horasMs || 0) / 3600000).toFixed(2), j.validadoPorNombre || j.validadoPor, j.validadoEn || '']);
    });
  });
  anadir_(pestana_(ss, 'Fichajes ' + mes, ['Fecha', 'Persona', 'DNI', 'Equipo', 'Tipo', 'Hora (Madrid)', 'Hora servidor (UTC)', 'Latitud', 'Longitud', 'Precisión (m)', 'Error ubicación', 'ID']), fichajes);
  anadir_(pestana_(ss, 'Correcciones ' + mes, ['Fecha', 'Persona', 'Fichaje', 'Acción', 'Hora nueva', 'Motivo', 'Corregido por', 'Cuándo (UTC)']), correcciones);
  anadir_(pestana_(ss, 'Validaciones ' + mes, ['Fecha', 'Persona', 'Estado', 'Motivo ausencia', 'Nota', 'Horas', 'Validado por', 'Cuándo (UTC)']), validaciones);
  registro.appendRow([f_, Utilities.formatDate(new Date(), ZONA, 'yyyy-MM-dd HH:mm'), fichajes.length, correcciones.length, validaciones.length]);
}

// ---------- Firestore (con tu propia cuenta de Google, propietaria del proyecto) ----------
function api_(ruta, cuerpo) {
  const opciones = { method: cuerpo ? 'post' : 'get', headers: { Authorization: 'Bearer ' + ScriptApp.getOAuthToken() }, muteHttpExceptions: true };
  if (cuerpo) { opciones.contentType = 'application/json'; opciones.payload = JSON.stringify(cuerpo); }
  const r = UrlFetchApp.fetch(BASE + ruta, opciones);
  if (r.getResponseCode() >= 300) throw new Error('Firestore ' + r.getResponseCode() + ': ' + r.getContentText().slice(0, 300));
  return JSON.parse(r.getContentText() || '{}');
}

function listarUsuarios_() {
  const res = [];
  var token = '';
  do {
    const r = api_('/usuarios?pageSize=300' + (token ? '&pageToken=' + token : ''));
    (r.documents || []).forEach(function (d) {
      const u = convertir_({ mapValue: { fields: d.fields || {} } });
      u.id = d.name.split('/').pop();
      res.push({ id: u.id, nombre: u.nombre || '', dni: u.dni || '', equipo: u.equipo || '' });
    });
    token = r.nextPageToken || '';
  } while (token);
  return res;
}

function consulta_(uid, coleccion, fecha) {
  const r = api_('/usuarios/' + uid + ':runQuery', {
    structuredQuery: {
      from: [{ collectionId: coleccion }],
      where: { fieldFilter: { field: { fieldPath: 'fecha' }, op: 'EQUAL', value: { stringValue: fecha } } },
    },
  });
  return (r || []).filter(function (x) { return x.document; }).map(function (x) {
    const o = convertir_({ mapValue: { fields: x.document.fields || {} } });
    o._id = x.document.name.split('/').pop();
    return o;
  });
}

function convertir_(v) {
  if (v == null) return null;
  if ('stringValue' in v) return v.stringValue;
  if ('integerValue' in v) return Number(v.integerValue);
  if ('doubleValue' in v) return v.doubleValue;
  if ('booleanValue' in v) return v.booleanValue;
  if ('timestampValue' in v) return v.timestampValue;
  if ('nullValue' in v) return null;
  if ('arrayValue' in v) return (v.arrayValue.values || []).map(convertir_);
  if ('mapValue' in v) {
    const o = {};
    Object.keys(v.mapValue.fields || {}).forEach(function (k) { o[k] = convertir_(v.mapValue.fields[k]); });
    return o;
  }
  return null;
}

// ---------- Hoja de cálculo ----------
function hoja_() {
  const props = PropertiesService.getScriptProperties();
  const id = props.getProperty('HOJA_ID');
  if (id) { try { return SpreadsheetApp.openById(id); } catch (e) { /* se creará otra */ } }
  const ss = SpreadsheetApp.create(NOMBRE_HOJA);
  ss.setSpreadsheetTimeZone(ZONA);
  props.setProperty('HOJA_ID', ss.getId());
  const primera = ss.getSheets()[0];
  primera.setName('Léeme');
  primera.getRange('A1').setValue('Copia de seguridad automática de TESPA Control horario. No edites estas pestañas: se rellenan solas cada noche.');
  return ss;
}

function pestana_(ss, nombre, cabecera) {
  var h = ss.getSheetByName(nombre);
  if (!h) {
    h = ss.insertSheet(nombre);
    h.appendRow(cabecera);
    h.getRange(1, 1, 1, cabecera.length).setFontWeight('bold').setBackground('#4DBFE6').setFontColor('#FFFFFF');
    h.setFrozenRows(1);
  }
  return h;
}

function anadir_(h, filas) {
  if (!filas.length) return;
  h.getRange(h.getLastRow() + 1, 1, filas.length, filas[0].length).setValues(filas);
}

function hora_(iso) {
  return iso ? Utilities.formatDate(new Date(iso), ZONA, 'HH:mm') : '';
}

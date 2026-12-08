import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, signInWithEmailAndPassword, signOut, sendPasswordResetEmail,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, doc, getDoc, setDoc, collection, query, where, orderBy, getDocs, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import {
  TIPOS, fechaMadrid, horaMadrid, sumarDias, lunesDe, nombreDia,
  siguienteAccion, calcularDia, horasExtra, formatoHoras, aplicarCorrecciones, jornadaActual, JORNADA,
} from './calculos.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);

const $ = (id) => document.getElementById(id);
let usuario = null;      // datos de usuarios/{uid}
let fichajesHoy = [];
let jornadaEnCurso = null; // fecha de la jornada abierta (hoy, o ayer si es un turno de noche)
let semanaCuadrante = lunesDe(fechaMadrid());
let ocupado = false;

function mostrar(vista) {
  for (const v of ['vista-login', 'vista-app', 'vista-error']) $(v).hidden = v !== vista;
}

function msg(id, texto, tipo = '') {
  const el = $(id);
  el.textContent = texto;
  el.className = 'msg ' + tipo;
}

// ---------- Sesión ----------
$('form-login').addEventListener('submit', async (e) => {
  e.preventDefault();
  msg('login-msg', 'Entrando…');
  try {
    await signInWithEmailAndPassword(auth, $('login-email').value.trim(), $('login-pass').value);
  } catch (err) {
    msg('login-msg', 'Correo o contraseña incorrectos.', 'error');
  }
});

$('btn-olvido').addEventListener('click', async () => {
  const email = $('login-email').value.trim();
  if (!email) return msg('login-msg', 'Escribe tu correo y vuelve a pulsar.', 'error');
  try {
    await sendPasswordResetEmail(auth, email);
    msg('login-msg', 'Te hemos enviado un correo para cambiar la contraseña.', 'ok');
  } catch {
    msg('login-msg', 'No se pudo enviar el correo. Revisa la dirección.', 'error');
  }
});

for (const id of ['btn-salir', 'btn-salir-error']) $(id).addEventListener('click', () => signOut(auth));

onAuthStateChanged(auth, async (user) => {
  if (!user) { usuario = null; return mostrar('vista-login'); }
  try {
    const snap = await getDoc(doc(db, 'usuarios', user.uid));
    if (!snap.exists() || snap.data().activo !== true) {
      msg('error-msg', 'Tu usuario no está dado de alta o está desactivado. Habla con tu responsable.', 'error');
      return mostrar('vista-error');
    }
    usuario = { uid: user.uid, ...snap.data() };
    $('usuario-nombre').textContent = usuario.nombre || user.email;
    // Las horas extra y el panel solo los ven responsables y administradores.
    const gestor = ['responsable', 'admin'].includes(usuario.rol);
    $('caja-extra').hidden = !gestor;
    $('enlace-panel').hidden = !gestor;
    mostrar('vista-app');
    await cargarHoy();
  } catch (err) {
    console.error(err);
    msg('error-msg', 'No se pudo cargar tu información. Comprueba la conexión.', 'error');
    mostrar('vista-error');
  }
});

// ---------- Datos ----------
async function fichajesDesde(fechaInicio, fechaFin) {
  const q = query(
    collection(db, 'usuarios', usuario.uid, 'fichajes'),
    where('fecha', '>=', fechaInicio), where('fecha', '<=', fechaFin), orderBy('fecha'),
  );
  const snap = await getDocs(q);
  return snap.docs
    .map((d) => ({ id: d.id, ...d.data(), ts: d.data().ts?.toDate() }))
    .filter((f) => f.ts)
    .sort((a, b) => a.ts - b.ts);
}

// Correcciones del responsable en un rango de fechas, agrupadas por día.
async function correccionesDesde(fechaInicio, fechaFin) {
  const q = query(
    collection(db, 'usuarios', usuario.uid, 'correcciones'),
    where('fecha', '>=', fechaInicio), where('fecha', '<=', fechaFin), orderBy('fecha'),
  );
  try {
    const snap = await getDocs(q);
    return agruparPorDia(snap.docs.map((d) => ({ ...d.data(), hora: d.data().hora?.toDate(), creado: d.data().creado?.toDate() || new Date() })));
  } catch { return {}; }
}

// Fichajes efectivos (originales + correcciones) por día.
async function efectivosDesde(fechaInicio, fechaFin) {
  const [fich, corr] = await Promise.all([fichajesDesde(fechaInicio, fechaFin), correccionesDesde(fechaInicio, fechaFin)]);
  const crudos = agruparPorDia(fich);
  const res = {};
  for (const fecha of new Set([...Object.keys(crudos), ...Object.keys(corr)])) {
    res[fecha] = aplicarCorrecciones(crudos[fecha] || [], corr[fecha] || []);
  }
  return { crudos, efectivos: res };
}

function agruparPorDia(fichajes) {
  const dias = {};
  for (const f of fichajes) (dias[f.fecha] ??= []).push(f);
  return dias;
}

async function cuadranteDe(lunes) {
  const snap = await getDoc(doc(db, 'cuadrantes', `${lunes}_${usuario.uid}`));
  return snap.exists() ? snap.data().dias || {} : {};
}

// ---------- Pestaña Hoy ----------
async function cargarHoy() {
  const hoy = fechaMadrid();
  const lunes = lunesDe(hoy);
  const ahora = new Date();
  // Se lee desde el día anterior al lunes por si hay un turno de noche abierto.
  const { crudos, efectivos: porDia } = await efectivosDesde(sumarDias(lunes, -1), hoy);
  jornadaEnCurso = jornadaActual(crudos, hoy, ahora);
  fichajesHoy = crudos[jornadaEnCurso] || [];          // para saber qué se puede fichar
  const efectivosHoy = porDia[jornadaEnCurso] || [];   // para horas y lista (con correcciones)

  let semanaMs = 0;
  for (const [fecha, lista] of Object.entries(porDia)) {
    if (fecha >= lunes) semanaMs += calcularDia(lista, ahora).trabajoMs;
  }
  const hoyMs = calcularDia(efectivosHoy, ahora).trabajoMs;
  $('horas-hoy').textContent = formatoHoras(hoyMs);
  $('horas-semana').textContent = formatoHoras(semanaMs);
  $('horas-extra').textContent = formatoHoras(horasExtra(semanaMs));

  $('hoy-fecha').textContent = jornadaEnCurso === hoy ? nombreDia(hoy) : `Jornada iniciada el ${nombreDia(jornadaEnCurso)}`;
  pintarBotones();
  pintarListaHoy(efectivosHoy);

  try {
    const dias = await cuadranteDe(lunes);
    pintarTarjetaCuadrante($('hoy-cuadrante'), dias[hoy], 'Tu cuadrante de hoy');
  } catch { /* sin cuadrante */ }
}

function pintarBotones() {
  const acc = siguienteAccion(fichajesHoy);
  $('hoy-estado').textContent = acc.estado;
  const b = $('btn-fichar');
  b.hidden = !acc.principal;
  if (!acc.principal) return;
  b.textContent = 'Fichar ' + TIPOS[acc.principal].toLowerCase();
  b.dataset.tipo = acc.principal;
  b.className = 'btn btn-fichar' + (acc.principal === 'salida' ? ' salida' : '');
  b.disabled = ocupado;
}

function pintarListaHoy(lista) {
  const ul = $('lista-hoy');
  ul.replaceChildren();
  if (!lista.length) {
    const li = document.createElement('li');
    li.textContent = 'Todavía no has fichado en esta jornada.';
    ul.append(li);
    return;
  }
  for (const f of lista) {
    const li = document.createElement('li');
    const izq = document.createElement('span');
    izq.textContent = TIPOS[f.tipo] + (f.corregido ? ' (corregido por tu responsable)' : '');
    if (!f.geo && !f.corregido) {
      const aviso = document.createElement('div');
      aviso.className = 'sin-geo';
      aviso.textContent = 'Sin ubicación';
      izq.append(aviso);
    }
    const der = document.createElement('strong');
    der.textContent = horaMadrid(f.ts);
    li.append(izq, der);
    ul.append(li);
  }
}

function pintarTarjetaCuadrante(el, dia, titulo) {
  if (!dia) { el.hidden = true; return; }
  el.hidden = false;
  el.replaceChildren();
  const h = document.createElement('strong');
  h.textContent = titulo;
  const dl = document.createElement('dl');
  const valores = {
    funcion: { operario: 'Operario', encargado: 'Encargado' }[dia.funcion] || '',
    tarea: dia.tarea || dia.trabajo || '',
    responsable: dia.responsable,
    observaciones: dia.observaciones,
  };
  for (const [k, etiqueta] of [['funcion', 'Función'], ['tarea', 'Tarea'], ['responsable', 'Responsable'], ['observaciones', 'Observaciones']]) {
    if (!valores[k]) continue;
    const dt = document.createElement('dt'); dt.textContent = etiqueta;
    const dd = document.createElement('dd'); dd.textContent = valores[k];
    dl.append(dt, dd);
  }
  el.append(h, dl);
}

// ---------- Fichar ----------
function obtenerUbicacion() {
  return new Promise((resolve) => {
    if (!('geolocation' in navigator)) return resolve({ geo: null, geoError: 'no_disponible' });
    navigator.geolocation.getCurrentPosition(
      (p) => resolve({ geo: { lat: p.coords.latitude, lng: p.coords.longitude, precision: Math.round(p.coords.accuracy) }, geoError: null }),
      (e) => resolve({ geo: null, geoError: e.code === 1 ? 'denegada' : e.code === 3 ? 'tiempo_agotado' : 'no_disponible' }),
      { enableHighAccuracy: true, timeout: 10000, maximumAge: 0 },
    );
  });
}

async function fichar(tipo) {
  if (ocupado) return;
  if (!navigator.onLine) return msg('fichar-msg', 'Sin conexión. Conéctate a internet para fichar.', 'error');
  ocupado = true; pintarBotones();
  msg('fichar-msg', 'Obteniendo ubicación…');
  const { geo, geoError } = await obtenerUbicacion();
  msg('fichar-msg', 'Guardando…');
  try {
    const ahora = new Date();
    // La salida va a la jornada abierta (puede ser la de ayer en un turno de noche); la entrada, a hoy.
    const fecha = tipo === 'salida' && jornadaEnCurso ? jornadaEnCurso : fechaMadrid(ahora);
    // ID fijo "<fecha>_<tipo>": la base de datos rechaza un segundo fichaje del mismo tipo en la misma jornada.
    await Promise.race([
      setDoc(doc(db, 'usuarios', usuario.uid, 'fichajes', `${fecha}_${tipo}`), {
        tipo,
        ts: serverTimestamp(),
        tsDispositivo: ahora,
        fecha,
        geo,
        geoError,
        origen: 'app',
      }),
      new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), 15000)),
    ]);
    msg('fichar-msg', `${TIPOS[tipo]} registrada a las ${horaMadrid(ahora)}` + (geo ? '.' : ' (sin ubicación).'), geo ? 'ok' : '');
    if (!geo && geoError === 'denegada') {
      msg('fichar-msg', `${TIPOS[tipo]} registrada, pero sin ubicación: activa el permiso de ubicación para esta app.`, 'error');
    }
  } catch (err) {
    console.error(err);
    msg('fichar-msg', err?.code === 'permission-denied'
      ? `No se puede fichar: ${TIPOS[tipo].toLowerCase()} ya registrada en esta jornada, fuera de orden o más de ${JORNADA.maxHoras} h después de la entrada. Avisa a tu responsable.`
      : 'No se pudo guardar el fichaje. Inténtalo de nuevo.', 'error');
  } finally {
    ocupado = false;
    await cargarHoy();
  }
}

$('btn-probar-gps').addEventListener('click', async () => {
  msg('fichar-msg', 'Comprobando ubicación…');
  const { geo, geoError } = await obtenerUbicacion();
  if (geo) msg('fichar-msg', `Ubicación correcta (precisión ${geo.precision} m). Ya puedes fichar.`, 'ok');
  else msg('fichar-msg', {
    denegada: 'El móvil bloquea la ubicación para esta web. Revisa los ajustes de ubicación de Safari o Chrome.',
    tiempo_agotado: 'No se pudo obtener la ubicación a tiempo. Prueba al aire libre o con el wifi activado.',
  }[geoError] || 'Este móvil no da la ubicación.', 'error');
});

$('btn-fichar').addEventListener('click', (e) => fichar(e.currentTarget.dataset.tipo));

// ---------- Cuadrante ----------
async function cargarCuadrante() {
  const cont = $('cuadrante-semana');
  const domingo = sumarDias(semanaCuadrante, 6);
  $('sem-titulo').textContent = `${nombreDia(semanaCuadrante, { day: 'numeric', month: 'short' })} – ${nombreDia(domingo, { day: 'numeric', month: 'short' })}`;
  if (vistaEmpresa) return cargarEmpresa();
  cont.textContent = 'Cargando…';
  try {
    const dias = await cuadranteDe(semanaCuadrante);
    cont.replaceChildren();
    for (let i = 0; i < 5; i++) {
      const f = sumarDias(semanaCuadrante, i);
      const tarjeta = document.createElement('div');
      tarjeta.className = 'tarjeta';
      if (dias[f]) pintarTarjetaCuadrante(tarjeta, dias[f], nombreDia(f));
      else { tarjeta.textContent = `${nombreDia(f)}: sin asignar`; }
      cont.append(tarjeta);
    }
  } catch {
    cont.textContent = 'No se pudo cargar el cuadrante.';
  }
}
// ---------- Cuadrante de toda la empresa ----------
const EQUIPOS = { obra: 'Obra', produccion: 'Producción', todos: 'Todos' };
let vistaEmpresa = false;
let diaEmpresa = Math.max(0, [0, 1, 2, 3, 4].findIndex((i) => sumarDias(lunesDe(fechaMadrid()), i) === fechaMadrid()));
let docsEmpresa = [];
function nodo(tag, clase, texto) { const e = document.createElement(tag); if (clase) e.className = clase; if (texto !== undefined) e.textContent = texto; return e; }

function cambiarVista(empresa) {
  vistaEmpresa = empresa;
  $('vista-mio').classList.toggle('activa', !empresa);
  $('vista-empresa').classList.toggle('activa', empresa);
  $('cuadrante-semana').hidden = empresa;
  $('cuadrante-empresa').hidden = !empresa;
  cargarCuadrante();
}
$('vista-mio').addEventListener('click', () => cambiarVista(false));
$('vista-empresa').addEventListener('click', () => cambiarVista(true));

async function cargarEmpresa() {
  $('emp-lista').textContent = 'Cargando…';
  try {
    const snap = await getDocs(query(collection(db, 'cuadrantes'), where('semana', '==', semanaCuadrante)));
    docsEmpresa = snap.docs.map((d) => d.data());
    pintarEmpresa();
  } catch (e) {
    console.error(e);
    $('emp-lista').textContent = 'No se pudo cargar el cuadrante de la empresa.';
  }
}

function pintarEmpresa() {
  const dias = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie'];
  $('emp-dias').replaceChildren(...dias.map((n, i) => {
    const b = nodo('button', i === diaEmpresa ? 'activa' : '', `${n} ${nombreDia(sumarDias(semanaCuadrante, i), { day: 'numeric' })}`);
    b.addEventListener('click', () => { diaEmpresa = i; pintarEmpresa(); });
    return b;
  }));
  const fecha = sumarDias(semanaCuadrante, diaEmpresa);
  const trabajos = new Map();
  for (const d of docsEmpresa) {
    const v = d.dias?.[fecha];
    const tarea = (v?.tarea ?? v?.trabajo ?? '').trim();
    if (!tarea) continue;
    if (!trabajos.has(tarea)) trabajos.set(tarea, { gente: [], responsables: new Set() });
    const t = trabajos.get(tarea);
    t.gente.push({ nombre: d.nombre || 'Sin nombre', encargado: v.funcion === 'encargado', equipo: d.equipo, yo: d.uid === usuario.uid });
    if (v.responsable) t.responsables.add(v.responsable);
  }
  const lista = $('emp-lista');
  lista.replaceChildren();
  if (!trabajos.size) { lista.append(nodo('p', 'msg', 'No hay trabajos asignados este día.')); return; }
  for (const [tarea, t] of [...trabajos.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'))) {
    const tarjeta = nodo('div', 'tarjeta tarjeta-trabajo');
    tarjeta.append(nodo('strong', '', tarea));
    if (t.responsables.size) tarjeta.append(nodo('p', 'nota', `Responsable: ${[...t.responsables].join(', ')}`));
    const ul = nodo('ul', 'gente');
    t.gente.sort((a, b) => (b.encargado - a.encargado) || a.nombre.localeCompare(b.nombre, 'es'));
    for (const g of t.gente) {
      const li = nodo('li', (g.encargado ? 'encargado ' : '') + (g.yo ? 'soy-yo' : ''), `${g.encargado ? '★ ' : ''}${g.nombre}${g.yo ? ' (tú)' : ''}`);
      li.append(nodo('small', '', ` · ${EQUIPOS[g.equipo] || ''}${g.encargado ? ' · Encargado' : ''}`));
      ul.append(li);
    }
    tarjeta.append(ul);
    lista.append(tarjeta);
  }
}

$('sem-ant').addEventListener('click', () => { semanaCuadrante = sumarDias(semanaCuadrante, -7); cargarCuadrante(); });
$('sem-sig').addEventListener('click', () => { semanaCuadrante = sumarDias(semanaCuadrante, 7); cargarCuadrante(); });

// ---------- Historial ----------
async function cargarHistorial() {
  const hoy = fechaMadrid();
  const desde = sumarDias(hoy, -30);
  const cuerpo = $('historial-cuerpo');
  cuerpo.innerHTML = '<tr><td colspan="4">Cargando…</td></tr>';
  try {
    const { efectivos: porDia } = await efectivosDesde(desde, hoy);
    cuerpo.replaceChildren();
    for (const fecha of Object.keys(porDia).sort().reverse()) {
      const r = calcularDia(porDia[fecha], new Date());
      const tr = document.createElement('tr');
      const celdas = [
        nombreDia(fecha, { weekday: 'short', day: 'numeric', month: 'short' }),
        r.entrada ? horaMadrid(r.entrada) : '—',
        r.salida ? horaMadrid(r.salida) : '—',
        formatoHoras(r.trabajoMs),
      ];
      for (const c of celdas) { const td = document.createElement('td'); td.textContent = c; tr.append(td); }
      if (r.incidencias.length) { tr.className = 'incidencia'; tr.title = r.incidencias.join(', '); }
      cuerpo.append(tr);
    }
    if (!cuerpo.children.length) cuerpo.innerHTML = '<tr><td colspan="4">Sin fichajes en este periodo.</td></tr>';
  } catch {
    cuerpo.innerHTML = '<tr><td colspan="4">No se pudo cargar el historial.</td></tr>';
  }
}

// ---------- Pestañas y reloj ----------
document.querySelectorAll('.pestanas button').forEach((b) => b.addEventListener('click', () => {
  document.querySelectorAll('.pestanas button').forEach((x) => x.classList.toggle('activa', x === b));
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== b.dataset.tab; });
  if (b.dataset.tab === 'tab-hoy') cargarHoy();
  if (b.dataset.tab === 'tab-cuadrante') cargarCuadrante();
  if (b.dataset.tab === 'tab-historial') cargarHistorial();
}));

setInterval(() => { $('hoy-reloj').textContent = new Intl.DateTimeFormat('es-ES', { timeZone: 'Europe/Madrid', hour: '2-digit', minute: '2-digit', second: '2-digit' }).format(new Date()); }, 1000);
document.addEventListener('visibilitychange', () => { if (!document.hidden && usuario) cargarHoy(); });

if ('serviceWorker' in navigator) navigator.serviceWorker.register('sw.js');

// Mostrar u ocultar la contraseña al escribirla
$('ver-pass').addEventListener('click', () => {
  const i = $('login-pass');
  const ver = i.type === 'password';
  i.type = ver ? 'text' : 'password';
  $('ver-pass').textContent = ver ? 'Ocultar' : 'Ver';
  $('ver-pass').setAttribute('aria-label', ver ? 'Ocultar contraseña' : 'Mostrar contraseña');
});

import { initializeApp } from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-app.js';
import {
  getAuth, onAuthStateChanged, createUserWithEmailAndPassword, signOut,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-auth.js';
import {
  getFirestore, doc, getDoc, setDoc, addDoc, collection, query, where, getDocs, serverTimestamp,
} from 'https://www.gstatic.com/firebasejs/10.12.2/firebase-firestore.js';
import { firebaseConfig } from './firebase-config.js';
import {
  TIPOS, MOTIVOS_AUSENCIA, fechaMadrid, horaMadrid, sumarDias, lunesDe, nombreDia,
  calcularDia, formatoHoras, aplicarCorrecciones, fechaHoraMadrid,
} from './calculos.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
// Segunda instancia solo para crear usuarios sin cerrar la sesión del administrador.
const authAltas = getAuth(initializeApp(firebaseConfig, 'altas'));

const $ = (id) => document.getElementById(id);
const EQUIPOS = { obra: 'Obra', produccion: 'Producción' };
const ROLES = { operario: 'Operario', responsable: 'Responsable', admin: 'Administrador' };

let yo = null;
let personas = [];            // usuarios visibles para mí
let fechaVal = fechaMadrid();
let semana = lunesDe(fechaMadrid());
let diaCua = 0;               // 0 = lunes
let cuadrante = {};           // uid -> { fecha -> {responsable, puesto, trabajo, observaciones} }

function el(tag, props = {}, ...hijos) {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) {
    if (k === 'class') e.className = v;
    else if (k.startsWith('on')) e.addEventListener(k.slice(2), v);
    else if (v !== undefined && v !== null && v !== false) e.setAttribute(k, v === true ? '' : v);
  }
  for (const h of hijos.flat()) if (h !== null && h !== undefined && h !== false) e.append(h);
  return e;
}
function msg(id, texto, tipo = '') { const e = $(id); e.textContent = texto; e.className = 'msg ' + tipo; }
const esAdmin = () => yo?.rol === 'admin';
function mostrar(v) { for (const id of ['vista-cargando', 'vista-sin-permiso', 'vista-panel']) $(id).hidden = id !== v; }

// ---------- Arranque ----------
onAuthStateChanged(auth, async (user) => {
  if (!user) { location.href = './'; return; }
  const snap = await getDoc(doc(db, 'usuarios', user.uid));
  if (!snap.exists() || snap.data().activo !== true || !['responsable', 'admin'].includes(snap.data().rol)) {
    return mostrar('vista-sin-permiso');
  }
  yo = { uid: user.uid, ...snap.data() };
  $('usuario-nombre').textContent = `${yo.nombre} · ${ROLES[yo.rol]}${esAdmin() ? '' : ' de ' + EQUIPOS[yo.equipo]}`;
  document.querySelectorAll('.solo-admin').forEach((e) => { e.hidden = !esAdmin(); });
  mostrar('vista-panel');
  await cargarPersonas();
  await cargarListas();
  $('val-fecha').value = fechaVal;
  cargarValidacion();
});

async function cargarPersonas() {
  const q = esAdmin() ? collection(db, 'usuarios') : query(collection(db, 'usuarios'), where('equipo', '==', yo.equipo));
  const snap = await getDocs(q);
  personas = snap.docs.map((d) => ({ uid: d.id, ...d.data() }))
    .sort((a, b) => (a.nombre || '').localeCompare(b.nombre || '', 'es'));
}

function personasFiltradas({ soloActivos = true } = {}) {
  const f = esAdmin() ? $('filtro-equipo').value : yo.equipo;
  return personas.filter((p) => (!f || p.equipo === f) && (!soloActivos || p.activo));
}

$('filtro-equipo').addEventListener('change', () => refrescarPestana());

// ---------- Pestañas ----------
let pestana = 'tab-validar';
document.querySelectorAll('.pestanas-arriba button').forEach((b) => b.addEventListener('click', () => {
  pestana = b.dataset.tab;
  document.querySelectorAll('.pestanas-arriba button').forEach((x) => x.classList.toggle('activa', x === b));
  document.querySelectorAll('.tab').forEach((t) => { t.hidden = t.id !== pestana; });
  refrescarPestana();
}));
function refrescarPestana() {
  if (pestana === 'tab-validar') cargarValidacion();
  if (pestana === 'tab-cuadrante') cargarCuadrante();
  if (pestana === 'tab-personas') pintarPersonas();
  if (pestana === 'tab-listas') cargarListas();
}

// ---------- Validación ----------
async function datosDia(p, fecha) {
  const base = ['usuarios', p.uid];
  const [fs, cs, js] = await Promise.all([
    getDocs(query(collection(db, ...base, 'fichajes'), where('fecha', '==', fecha))),
    getDocs(query(collection(db, ...base, 'correcciones'), where('fecha', '==', fecha))),
    getDoc(doc(db, ...base, 'jornadas', fecha)),
  ]);
  const fichajes = fs.docs.map((d) => ({ ...d.data(), ts: d.data().ts?.toDate() })).filter((f) => f.ts);
  const correcciones = cs.docs.map((d) => ({ ...d.data(), hora: d.data().hora?.toDate(), creado: d.data().creado?.toDate() || new Date() }));
  const efectivos = aplicarCorrecciones(fichajes, correcciones);
  const jornada = js.exists() ? js.data() : null;
  const esHoy = fecha === fechaMadrid();
  const calc = calcularDia(efectivos, esHoy ? new Date() : null);
  return { p, fecha, fichajes, correcciones, efectivos, jornada, calc };
}

let datosVal = [];
async function cargarValidacion() {
  $('val-fecha').value = fechaVal;
  const lista = $('val-lista');
  lista.replaceChildren(el('p', { class: 'msg' }, 'Cargando…'));
  const gente = personasFiltradas();
  const findeSemana = [0, 6].includes(new Date(fechaVal + 'T12:00:00Z').getUTCDay());
  try {
    datosVal = await Promise.all(gente.map((p) => datosDia(p, fechaVal)));
  } catch (err) {
    console.error(err);
    lista.replaceChildren(el('p', { class: 'msg error' }, 'No se pudieron cargar los fichajes. Revisa la conexión y que las reglas estén publicadas.'));
    return;
  }
  const pend = datosVal.filter((d) => !d.jornada).length;
  const inc = datosVal.filter((d) => d.calc.incidencias.length || (!d.efectivos.length && !d.jornada && !findeSemana)).length;
  msg('val-resumen', `${nombreDia(fechaVal)} · ${datosVal.length} personas · ${pend} sin validar · ${inc} con incidencias`);
  lista.replaceChildren(...datosVal.map((d) => tarjetaValidacion(d, findeSemana)));
}

function chipEstado(d, findeSemana) {
  if (d.jornada?.estado === 'ausencia') return el('span', { class: 'chip chip-gris' }, d.jornada.motivo);
  if (d.jornada?.estado === 'validada') return el('span', { class: 'chip chip-verde' }, 'Validada');
  if (d.calc.incidencias.length) return el('span', { class: 'chip chip-rojo' }, 'Incidencia');
  if (!d.efectivos.length) return el('span', { class: 'chip chip-gris' }, findeSemana ? 'Sin fichajes' : 'Sin fichar');
  return el('span', { class: 'chip chip-ambar' }, 'Pendiente');
}

function tarjetaValidacion(d, findeSemana) {
  const filas = ['entrada', 'inicio_comida', 'fin_comida', 'salida'].map((tipo) => {
    const f = d.efectivos.find((x) => x.tipo === tipo);
    const geo = f?.geo ? el('a', { href: `https://maps.google.com/?q=${f.geo.lat},${f.geo.lng}`, target: '_blank', rel: 'noopener', class: 'geo' }, '📍') : null;
    return el('div', { class: 'celda' },
      el('small', {}, TIPOS[tipo]),
      el('strong', {}, f ? horaMadrid(f.ts) : '—', f?.corregido ? el('span', { class: 'corregido', title: f.motivo }, ' (corregido)') : null, ' ', geo));
  });
  const inc = d.calc.incidencias.length
    ? el('p', { class: 'msg error' }, d.calc.incidencias.join(' · '))
    : (!d.efectivos.length && !findeSemana && !d.jornada ? el('p', { class: 'msg error' }, 'No ha fichado') : null);
  const validado = d.jornada ? el('p', { class: 'nota' },
    `${d.jornada.estado === 'ausencia' ? 'Marcado' : 'Validado'} por ${d.jornada.validadoPorNombre || ''}${d.jornada.nota ? ' · ' + d.jornada.nota : ''}`) : null;
  const historial = d.correcciones.length ? el('details', {},
    el('summary', {}, `${d.correcciones.length} corrección(es)`),
    el('ul', { class: 'lista' }, d.correcciones.sort((a, b) => a.creado - b.creado).map((c) =>
      el('li', {}, `${TIPOS[c.tipo]}: ${c.accion === 'anular' ? 'anulado' : horaMadrid(c.hora)} · ${c.motivo} · ${c.autorNombre || ''}`)))) : null;
  return el('div', { class: 'tarjeta tarjeta-val' },
    el('div', { class: 'tarjeta-cab' }, el('strong', {}, d.p.nombre), chipEstado(d, findeSemana)),
    el('div', { class: 'rejilla4' }, filas),
    el('p', { class: 'horas' }, 'Horas: ', el('strong', {}, formatoHoras(d.calc.trabajoMs)), d.calc.comidaMs ? ` · comida ${formatoHoras(d.calc.comidaMs)}` : ''),
    inc, validado, historial,
    el('div', { class: 'acciones' },
      el('button', { class: 'btn btn-principal btn-peq', onclick: () => validar(d) }, d.jornada?.estado === 'validada' ? 'Revalidar' : 'Validar'),
      el('button', { class: 'btn btn-secundario btn-peq', onclick: () => abrirCorreccion(d) }, 'Corregir'),
      el('button', { class: 'btn btn-secundario btn-peq', onclick: () => abrirAusencia(d) }, 'Ausencia')));
}

async function guardarJornada(d, extra) {
  await setDoc(doc(db, 'usuarios', d.p.uid, 'jornadas', d.fecha), {
    uid: d.p.uid, fecha: d.fecha, equipo: d.p.equipo,
    horasMs: d.calc.trabajoMs, comidaMs: d.calc.comidaMs,
    validadoPor: yo.uid, validadoPorNombre: yo.nombre, validadoEn: serverTimestamp(),
    motivo: null, nota: null,
    ...extra,
  });
}

async function validar(d) {
  if (d.calc.incidencias.length && !confirm(`${d.p.nombre} tiene incidencias (${d.calc.incidencias.join(', ')}). ¿Validar igualmente?`)) return;
  try { await guardarJornada(d, { estado: 'validada' }); } catch (e) { console.error(e); alert('No se pudo validar.'); }
  cargarValidacion();
}

$('val-todos').addEventListener('click', async () => {
  const ok = datosVal.filter((d) => !d.jornada && d.efectivos.length && !d.calc.incidencias.length);
  if (!ok.length) return alert('No hay días pendientes sin incidencias.');
  if (!confirm(`Validar ${ok.length} día(s) sin incidencias?`)) return;
  await Promise.all(ok.map((d) => guardarJornada(d, { estado: 'validada' }).catch(console.error)));
  cargarValidacion();
});

// Diálogo de corrección / ausencia
const dlg = $('dlg');
let dlgAccion = null;
$('dlg-motivo-aus').append(...MOTIVOS_AUSENCIA.map((m) => el('option', { value: m }, m)));
$('dlg-accion').addEventListener('change', () => { $('dlg-hora-label').hidden = $('dlg-accion').value === 'anular'; });

function abrirCorreccion(d) {
  $('dlg-titulo').textContent = `Corregir · ${d.p.nombre} · ${nombreDia(d.fecha, { day: 'numeric', month: 'short' })}`;
  $('dlg-correccion').hidden = false; $('dlg-ausencia').hidden = true;
  $('dlg-accion').value = 'fijar'; $('dlg-hora-label').hidden = false;
  const falta = ['entrada', 'inicio_comida', 'fin_comida', 'salida'].find((t) => !d.efectivos.some((f) => f.tipo === t)) || 'entrada';
  $('dlg-tipo').value = falta;
  $('dlg-hora').value = { entrada: '09:00', inicio_comida: '14:00', fin_comida: '15:00', salida: '18:00' }[falta];
  $('dlg-motivo').value = '';
  dlgAccion = async () => {
    const accion = $('dlg-accion').value;
    if (accion === 'fijar' && !$('dlg-hora').value) throw new Error('Falta la hora');
    await addDoc(collection(db, 'usuarios', d.p.uid, 'correcciones'), {
      fecha: d.fecha, tipo: $('dlg-tipo').value, accion,
      hora: accion === 'fijar' ? fechaHoraMadrid(d.fecha, $('dlg-hora').value) : null,
      motivo: $('dlg-motivo').value.trim(),
      autor: yo.uid, autorNombre: yo.nombre, creado: serverTimestamp(),
    });
    const nuevo = await datosDia(d.p, d.fecha);
    await guardarJornada(nuevo, { estado: 'corregida', nota: 'Corregido: ' + $('dlg-motivo').value.trim() });
  };
  dlg.showModal();
}

function abrirAusencia(d) {
  $('dlg-titulo').textContent = `Ausencia · ${d.p.nombre} · ${nombreDia(d.fecha, { day: 'numeric', month: 'short' })}`;
  $('dlg-correccion').hidden = true; $('dlg-ausencia').hidden = false;
  $('dlg-motivo').value = '';
  dlgAccion = () => guardarJornada(d, { estado: 'ausencia', motivo: $('dlg-motivo-aus').value, nota: $('dlg-motivo').value.trim() });
  dlg.showModal();
}

dlg.addEventListener('close', async () => {
  if (dlg.returnValue !== 'ok' || !dlgAccion) return;
  if ($('dlg-motivo').value.trim().length < 3) { alert('Escribe una explicación.'); return; }
  try { await dlgAccion(); } catch (e) { console.error(e); alert('No se pudo guardar: ' + (e.message || e)); }
  dlgAccion = null;
  cargarValidacion();
});

$('val-fecha').addEventListener('change', (e) => { fechaVal = e.target.value; cargarValidacion(); });
$('val-ant').addEventListener('click', () => { fechaVal = sumarDias(fechaVal, -1); cargarValidacion(); });
$('val-sig').addEventListener('click', () => { fechaVal = sumarDias(fechaVal, 1); cargarValidacion(); });

// ---------- Cuadrante ----------
const DIAS = ['Lun', 'Mar', 'Mié', 'Jue', 'Vie'];

async function cargarCuadrante() {
  $('cua-titulo').textContent = `${nombreDia(semana, { day: 'numeric', month: 'short' })} – ${nombreDia(sumarDias(semana, 4), { day: 'numeric', month: 'short' })}`;
  $('cua-dias').replaceChildren(...DIAS.map((n, i) => el('button', {
    class: i === diaCua ? 'activa' : '',
    onclick: () => { diaCua = i; pintarCuadrante(); cargarCuadranteDias(); },
  }, `${n} ${nombreDia(sumarDias(semana, i), { day: 'numeric' })}`)));
  $('cua-lista').replaceChildren(el('p', { class: 'msg' }, 'Cargando…'));
  cuadrante = await leerSemana(semana);
  pintarCuadrante();
}
function cargarCuadranteDias() {
  [...$('cua-dias').children].forEach((b, i) => b.classList.toggle('activa', i === diaCua));
}

async function leerSemana(lunes) {
  const res = {};
  await Promise.all(personasFiltradas().filter((p) => p.rol !== 'admin').map(async (p) => {
    const s = await getDoc(doc(db, 'cuadrantes', `${lunes}_${p.uid}`));
    res[p.uid] = s.exists() ? (s.data().dias || {}) : {};
  }));
  return res;
}

function responsablesDe(equipo) {
  return personas.filter((p) => p.activo && (p.rol === 'admin' || (p.rol === 'responsable' && p.equipo === equipo)));
}

function pintarCuadrante() {
  const fecha = sumarDias(semana, diaCua);
  const gente = personasFiltradas().filter((p) => p.rol !== 'admin');
  if (!gente.length) { $('cua-lista').replaceChildren(el('p', { class: 'msg' }, 'No hay operarios en este equipo.')); return; }
  $('cua-lista').replaceChildren(...gente.map((p) => {
    const v = (cuadrante[p.uid] ||= {})[fecha] || {};
    const set = (campo) => (e) => {
      const dia = (cuadrante[p.uid][fecha] ||= {});
      dia[campo] = e.target.value;
    };
    const selResp = el('select', { onchange: set('responsable') },
      el('option', { value: '' }, '— Responsable —'),
      responsablesDe(p.equipo).map((r) => el('option', { value: r.nombre, selected: v.responsable === r.nombre }, r.nombre)));
    return el('div', { class: 'tarjeta tarjeta-cua' },
      el('div', { class: 'tarjeta-cab' }, el('strong', {}, p.nombre), el('span', { class: 'chip chip-gris' }, EQUIPOS[p.equipo] || '')),
      el('div', { class: 'rejilla-cua' },
        selResp,
        el('input', { placeholder: 'Puesto', list: 'dl-puestos', value: v.puesto || '', oninput: set('puesto') }),
        el('input', { placeholder: 'Trabajo', list: 'dl-trabajos', value: v.trabajo || '', oninput: set('trabajo') }),
        el('input', { placeholder: 'Observaciones', value: v.observaciones || '', oninput: set('observaciones') })));
  }));
}

$('cua-ant').addEventListener('click', () => { semana = sumarDias(semana, -7); cargarCuadrante(); });
$('cua-sig').addEventListener('click', () => { semana = sumarDias(semana, 7); cargarCuadrante(); });

$('cua-copiar-semana').addEventListener('click', async () => {
  const anterior = await leerSemana(sumarDias(semana, -7));
  for (const [uid, dias] of Object.entries(anterior)) {
    cuadrante[uid] = {};
    for (const [f, v] of Object.entries(dias)) cuadrante[uid][sumarDias(f, 7)] = { ...v };
  }
  pintarCuadrante();
  msg('cua-msg', 'Copiada la semana anterior. Revisa y pulsa Guardar.', 'ok');
});

$('cua-copiar-dia').addEventListener('click', () => {
  const origen = sumarDias(semana, diaCua);
  for (const uid of Object.keys(cuadrante)) {
    for (let i = 0; i < 5; i++) {
      const f = sumarDias(semana, i);
      if (f !== origen) cuadrante[uid][f] = { ...(cuadrante[uid][origen] || {}) };
    }
  }
  msg('cua-msg', 'Copiado a toda la semana. Revisa y pulsa Guardar.', 'ok');
});

$('cua-guardar').addEventListener('click', async () => {
  msg('cua-msg', 'Guardando…');
  try {
    await Promise.all(Object.entries(cuadrante).map(([uid, dias]) => {
      const p = personas.find((x) => x.uid === uid);
      const limpio = {};
      for (const [f, v] of Object.entries(dias)) {
        if (f >= semana && f <= sumarDias(semana, 6) && Object.values(v).some((x) => x)) limpio[f] = v;
      }
      return setDoc(doc(db, 'cuadrantes', `${semana}_${uid}`), { uid, equipo: p?.equipo || null, semana, dias: limpio, actualizadoPor: yo.nombre, actualizadoEn: serverTimestamp() });
    }));
    msg('cua-msg', 'Cuadrante guardado. Los operarios ya lo ven en su app.', 'ok');
  } catch (e) {
    console.error(e);
    msg('cua-msg', 'No se pudo guardar el cuadrante.', 'error');
  }
});

// ---------- Personas ----------
let editando = null;
function pintarPersonas() {
  const gente = personasFiltradas({ soloActivos: false });
  $('per-lista').replaceChildren(el('table', { class: 'tabla' },
    el('thead', {}, el('tr', {}, ['Nombre', 'Papel', 'Equipo', 'Estado', ''].map((t) => el('th', {}, t)))),
    el('tbody', {}, gente.map((p) => el('tr', { class: p.activo ? '' : 'inactivo' },
      el('td', {}, p.nombre, el('br'), el('small', {}, p.email || '')),
      el('td', {}, ROLES[p.rol] || p.rol),
      el('td', {}, EQUIPOS[p.equipo] || p.equipo),
      el('td', {}, p.activo ? 'Activo' : 'Baja'),
      el('td', {}, el('button', { class: 'btn-enlace', onclick: () => abrirPersona(p) }, 'Editar')))))));
}

function abrirPersona(p = null) {
  editando = p;
  $('per-form').hidden = false;
  $('per-form-titulo').textContent = p ? `Editar · ${p.nombre}` : 'Nueva persona';
  $('per-nombre').value = p?.nombre || '';
  $('per-dni').value = p?.dni || '';
  $('per-email').value = p?.email || '';
  $('per-email').disabled = !!p;
  $('per-pass-label').hidden = !!p;
  $('per-pass').required = !p;
  $('per-pass').value = '';
  $('per-rol').value = p?.rol || 'operario';
  $('per-equipo').value = p?.equipo || ($('filtro-equipo').value || 'obra');
  $('per-activo').checked = p ? !!p.activo : true;
  msg('per-msg', p ? '' : 'Después de guardar, dale a la persona su correo y esta contraseña. Podrá cambiarla con "He olvidado mi contraseña".');
  $('per-form').scrollIntoView({ behavior: 'smooth' });
}
$('per-nuevo').addEventListener('click', () => abrirPersona(null));
$('per-cancelar').addEventListener('click', () => { $('per-form').hidden = true; });

$('per-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const datos = {
    nombre: $('per-nombre').value.trim(), dni: $('per-dni').value.trim(),
    rol: $('per-rol').value, equipo: $('per-equipo').value, activo: $('per-activo').checked,
  };
  msg('per-msg', 'Guardando…');
  try {
    let uid = editando?.uid;
    if (!editando) {
      datos.email = $('per-email').value.trim().toLowerCase();
      const cred = await createUserWithEmailAndPassword(authAltas, datos.email, $('per-pass').value);
      uid = cred.user.uid;
      await signOut(authAltas);
      datos.alta = serverTimestamp();
    } else {
      datos.email = editando.email || null;
    }
    await setDoc(doc(db, 'usuarios', uid), datos, { merge: true });
    msg('per-msg', editando ? 'Cambios guardados.' : `Alta hecha. Correo: ${datos.email}`, 'ok');
    await cargarPersonas();
    pintarPersonas();
    if (editando) $('per-form').hidden = true;
  } catch (err) {
    console.error(err);
    const textos = {
      'auth/email-already-in-use': 'Ese correo ya tiene una cuenta.',
      'auth/weak-password': 'La contraseña debe tener al menos 6 caracteres.',
      'auth/invalid-email': 'El correo no es válido.',
    };
    msg('per-msg', textos[err.code] || 'No se pudo guardar.', 'error');
  }
});

// ---------- Listas ----------
let listas = { puestos: [], trabajos: [] };
async function cargarListas() {
  const [p, t] = await Promise.all([getDoc(doc(db, 'catalogos', 'puestos')), getDoc(doc(db, 'catalogos', 'trabajos'))]);
  listas = { puestos: p.exists() ? p.data().items || [] : [], trabajos: t.exists() ? t.data().items || [] : [] };
  $('dl-puestos').replaceChildren(...listas.puestos.map((x) => el('option', { value: x })));
  $('dl-trabajos').replaceChildren(...listas.trabajos.map((x) => el('option', { value: x })));
  $('lis-puestos').value = listas.puestos.join('\n');
  $('lis-trabajos').value = listas.trabajos.join('\n');
}
$('lis-guardar').addEventListener('click', async () => {
  const leer = (id) => [...new Set($(id).value.split('\n').map((s) => s.trim()).filter(Boolean))];
  try {
    await Promise.all([
      setDoc(doc(db, 'catalogos', 'puestos'), { items: leer('lis-puestos') }),
      setDoc(doc(db, 'catalogos', 'trabajos'), { items: leer('lis-trabajos') }),
    ]);
    msg('lis-msg', 'Listas guardadas.', 'ok');
    cargarListas();
  } catch (e) { console.error(e); msg('lis-msg', 'No se pudieron guardar.', 'error'); }
});

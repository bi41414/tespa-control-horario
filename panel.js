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
  resumenDia, resumenMes, rangoMes, diferenciaJornada, JORNADA, HORAS_SEMANA,
} from './calculos.js';

const app = initializeApp(firebaseConfig);
const auth = getAuth(app);
const db = getFirestore(app);
// Segunda instancia solo para crear usuarios sin cerrar la sesión del administrador.
const authAltas = getAuth(initializeApp(firebaseConfig, 'altas'));

const $ = (id) => document.getElementById(id);
const EQUIPOS = { obra: 'Obra', produccion: 'Producción', todos: 'Todos' };
const ROLES = { operario: 'Operario', responsable: 'Responsable', admin: 'Administrador' };

let yo = null;
let personas = [];            // usuarios visibles para mí
let fechaVal = fechaMadrid();
let semana = lunesDe(fechaMadrid());
let diaCua = 0;               // 0 = lunes
let cuadrante = {};           // uid -> { fecha -> {funcion, tarea, responsable, observaciones} }
const FUNCIONES = { operario: 'Operario', encargado: 'Encargado' };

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
// Máximo de personas activas con cada papel de gestión.
const MAXIMOS = { admin: 2, responsable: 2 };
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
  if (pestana === 'tab-permisos' && esAdmin()) pintarPapeles();
  if (pestana === 'tab-informes' && esAdmin()) prepararInformes();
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
  const calc = calcularDia(efectivos, new Date());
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

// Hora de un fichaje; si es del día siguiente a la jornada (turno de noche), se indica.
function horaDe(ts, fecha) {
  return horaMadrid(ts) + (fechaMadrid(ts) !== fecha ? ' (día sig.)' : '');
}
// Texto de comparación con las 9 h de la jornada.
function textoNueve(trabajoMs) {
  const dif = diferenciaJornada(trabajoMs);
  if (Math.abs(dif) <= JORNADA.margenMin * 60000) return `✓ cumple las ${JORNADA.horasDia} h`;
  return dif < 0 ? `faltan ${formatoHoras(-dif)} para las ${JORNADA.horasDia} h` : `${formatoHoras(dif)} más de las ${JORNADA.horasDia} h`;
}
const faltanHoras = (d) => d.calc.entrada && d.calc.salida && diferenciaJornada(d.calc.trabajoMs) < -JORNADA.margenMin * 60000;

function chipEstado(d, findeSemana) {
  if (d.jornada?.estado === 'ausencia') return el('span', { class: 'chip chip-gris' }, d.jornada.motivo);
  if (d.jornada?.estado === 'validada') return el('span', { class: 'chip chip-verde' }, 'Validada');
  if (d.calc.incidencias.length) return el('span', { class: 'chip chip-rojo' }, 'Incidencia');
  if (d.calc.enCurso) return el('span', { class: 'chip chip-gris' }, 'Trabajando');
  if (faltanHoras(d)) return el('span', { class: 'chip chip-ambar' }, `Faltan ${formatoHoras(-diferenciaJornada(d.calc.trabajoMs))}`);
  if (!d.efectivos.length) return el('span', { class: 'chip chip-gris' }, findeSemana ? 'Sin fichajes' : 'Sin fichar');
  return el('span', { class: 'chip chip-ambar' }, 'Pendiente');
}

function tarjetaValidacion(d, findeSemana) {
  const filas = ['entrada', 'salida'].map((tipo) => {
    const f = d.efectivos.find((x) => x.tipo === tipo);
    const geo = f?.geo ? el('a', { href: `https://maps.google.com/?q=${f.geo.lat},${f.geo.lng}`, target: '_blank', rel: 'noopener', class: 'geo' }, '📍') : null;
    return el('div', { class: 'celda' },
      el('small', {}, TIPOS[tipo]),
      el('strong', {}, f ? horaDe(f.ts, d.fecha) : '—', f?.corregido ? el('span', { class: 'corregido', title: f.motivo }, ' (corregido)') : null, ' ', geo));
  });
  const inc = d.calc.incidencias.length
    ? el('p', { class: 'msg error' }, d.calc.incidencias.join(' · '))
    : (!d.efectivos.length && !findeSemana && !d.jornada ? el('p', { class: 'msg error' }, 'No ha fichado') : null);
  const validado = d.jornada ? el('p', { class: 'nota' },
    `${d.jornada.estado === 'ausencia' ? 'Marcado' : 'Validado'} por ${d.jornada.validadoPorNombre || ''}${d.jornada.nota ? ' · ' + d.jornada.nota : ''}`) : null;
  const historial = d.correcciones.length ? el('details', {},
    el('summary', {}, `${d.correcciones.length} corrección(es)`),
    el('ul', { class: 'lista' }, d.correcciones.sort((a, b) => a.creado - b.creado).map((c) =>
      el('li', {}, `${TIPOS[c.tipo] || c.tipo}: ${c.accion === 'anular' ? 'anulado' : horaDe(c.hora, d.fecha)} · ${c.motivo} · ${c.autorNombre || ''}`)))) : null;
  return el('div', { class: 'tarjeta tarjeta-val' },
    el('div', { class: 'tarjeta-cab' }, el('strong', {}, d.p.nombre), chipEstado(d, findeSemana)),
    el('div', { class: 'rejilla2' }, filas),
    el('p', { class: 'horas' }, 'Horas: ', el('strong', {}, formatoHoras(d.calc.trabajoMs)),
      d.calc.entrada && d.calc.salida ? el('span', { class: faltanHoras(d) ? 'aviso' : 'bien' }, ' · ' + textoNueve(d.calc.trabajoMs)) : d.calc.enCurso ? ' · en curso' : ''),
    inc, validado, historial,
    el('div', { class: 'acciones' },
      el('button', { class: 'btn btn-principal btn-peq', onclick: () => validar(d) }, d.jornada?.estado === 'validada' ? 'Revalidar' : 'Validar'),
      el('button', { class: 'btn btn-secundario btn-peq', onclick: () => abrirCorreccion(d) }, 'Corregir'),
      el('button', { class: 'btn btn-secundario btn-peq', onclick: () => abrirAusencia(d) }, 'Ausencia')));
}

async function guardarJornada(d, extra) {
  await setDoc(doc(db, 'usuarios', d.p.uid, 'jornadas', d.fecha), {
    uid: d.p.uid, fecha: d.fecha, equipo: d.p.equipo,
    horasMs: d.calc.trabajoMs,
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
  const ok = datosVal.filter((d) => !d.jornada && d.efectivos.length && !d.calc.incidencias.length && !d.calc.enCurso);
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
  const falta = ['entrada', 'salida'].find((t) => !d.efectivos.some((f) => f.tipo === t)) || 'entrada';
  $('dlg-tipo').value = falta;
  $('dlg-hora').value = '';
  $('dlg-motivo').value = '';
  dlgAccion = async () => {
    const accion = $('dlg-accion').value;
    if (accion === 'fijar' && !$('dlg-hora').value) throw new Error('Falta la hora');
    await addDoc(collection(db, 'usuarios', d.p.uid, 'correcciones'), {
      fecha: d.fecha, tipo: $('dlg-tipo').value, accion,
      hora: accion === 'fijar' ? horaCorregida(d, $('dlg-tipo').value, $('dlg-hora').value) : null,
      motivo: $('dlg-motivo').value.trim(),
      autor: yo.uid, autorNombre: yo.nombre, creado: serverTimestamp(),
    });
    const nuevo = await datosDia(d.p, d.fecha);
    await guardarJornada(nuevo, { estado: 'corregida', nota: 'Corregido: ' + $('dlg-motivo').value.trim() });
  };
  dlg.showModal();
}

// La salida corregida es del día siguiente si queda antes (o igual) que la entrada: turno de noche.
function horaCorregida(d, tipo, hhmm) {
  const hora = fechaHoraMadrid(d.fecha, hhmm);
  const entrada = d.efectivos.find((f) => f.tipo === 'entrada')?.ts;
  if (tipo === 'salida' && entrada && hora <= entrada) return fechaHoraMadrid(sumarDias(d.fecha, 1), hhmm);
  return hora;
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
      if (campo === 'tarea') delete dia.trabajo;
      if (campo === 'funcion') e.target.closest('.tarjeta-cua').classList.toggle('cua-encargado', e.target.value === 'encargado');
    };
    const selFuncion = el('select', { onchange: set('funcion'), title: 'Función del día' },
      el('option', { value: '' }, '— Función —'),
      Object.entries(FUNCIONES).map(([k, n]) => el('option', { value: k, selected: v.funcion === k }, n)));
    const selResp = el('select', { onchange: set('responsable'), title: 'Responsable' },
      el('option', { value: '' }, '— Responsable —'),
      responsablesDe(p.equipo).map((r) => el('option', { value: r.nombre, selected: v.responsable === r.nombre }, r.nombre)));
    return el('div', { class: 'tarjeta tarjeta-cua' + (v.funcion === 'encargado' ? ' cua-encargado' : '') },
      el('div', { class: 'tarjeta-cab' }, el('strong', {}, p.nombre), el('span', { class: 'chip chip-gris' }, EQUIPOS[p.equipo] || '')),
      el('div', { class: 'rejilla-cua' },
        selFuncion,
        el('input', { placeholder: 'Tarea del día', list: 'dl-trabajos', value: v.tarea ?? v.trabajo ?? '', oninput: set('tarea') }),
        selResp,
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
      return setDoc(doc(db, 'cuadrantes', `${semana}_${uid}`), { uid, nombre: p?.nombre || '', equipo: p?.equipo || null, semana, dias: limpio, actualizadoPor: yo.nombre, actualizadoEn: serverTimestamp() });
    }));
    msg('cua-msg', 'Cuadrante guardado. Los operarios ya lo ven en su app.', 'ok');
  } catch (e) {
    console.error(e);
    msg('cua-msg', 'No se pudo guardar el cuadrante.', 'error');
  }
});

// ---------- Cronograma en Excel ----------
function cargarExcelJS() {
  if (window.ExcelJS) return Promise.resolve(window.ExcelJS);
  return new Promise((ok, mal) => {
    const sc = document.createElement('script');
    sc.src = 'vendor/exceljs.min.js';
    sc.onload = () => ok(window.ExcelJS);
    sc.onerror = mal;
    document.head.append(sc);
  });
}

$('cua-excel').addEventListener('click', async () => {
  msg('cua-msg', 'Preparando el Excel…');
  try {
    const ExcelJS = await cargarExcelJS();
    const fechas = [0, 1, 2, 3, 4].map((i) => sumarDias(semana, i));
    const cabDias = fechas.map((f) => nombreDia(f, { weekday: 'long', day: 'numeric', month: 'short' }));
    const gente = personasFiltradas().filter((p) => p.rol !== 'admin')
      .sort((a, b) => (a.equipo || '').localeCompare(b.equipo || '') || (a.nombre || '').localeCompare(b.nombre || '', 'es'));
    const tareaDe = (v) => (v?.tarea ?? v?.trabajo ?? '').trim();
    const titulo = `Cronograma semana ${nombreDia(semana, { day: 'numeric', month: 'long' })} – ${nombreDia(fechas[4], { day: 'numeric', month: 'long', year: 'numeric' })}`;

    const wb = new ExcelJS.Workbook();
    wb.creator = 'TESPA Control horario';
    const AZUL = 'FF4DBFE6', AZUL_CLARO = 'FFEEF9FD', GRIS = 'FFF2F4F5';
    const borde = { style: 'thin', color: { argb: 'FFD0D7DB' } };
    const bordes = { top: borde, left: borde, bottom: borde, right: borde };
    const preparar = (ws, cabeceras, anchos) => {
      ws.mergeCells(1, 1, 1, cabeceras.length);
      Object.assign(ws.getCell(1, 1), { value: `TESPA · ${titulo}` });
      ws.getCell(1, 1).font = { bold: true, size: 14 };
      ws.getRow(2).values = [`Generado el ${nombreDia(fechaMadrid(), { day: 'numeric', month: 'long', year: 'numeric' })} por ${yo.nombre}`];
      ws.getRow(2).font = { italic: true, color: { argb: 'FF6B7780' } };
      const cab = ws.getRow(4);
      cab.values = cabeceras;
      cab.eachCell((c) => {
        c.font = { bold: true, color: { argb: 'FFFFFFFF' } };
        c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: AZUL } };
        c.alignment = { vertical: 'middle', horizontal: 'center', wrapText: true };
        c.border = bordes;
      });
      cab.height = 30;
      anchos.forEach((w, i) => { ws.getColumn(i + 1).width = w; });
      ws.views = [{ state: 'frozen', xSplit: 2, ySplit: 4 }];
      ws.pageSetup = { orientation: 'landscape', fitToPage: true, fitToWidth: 1, fitToHeight: 0, paperSize: 9 };
    };
    const ajustarAlto = (fila) => {
      let lineas = 1;
      fila.eachCell((c) => { lineas = Math.max(lineas, String(c.value ?? '').split('\n').length); });
      fila.height = Math.max(20, lineas * 15 + 4);
    };
    const estilo = (c, fondo) => {
      c.alignment = { vertical: 'top', wrapText: true };
      c.border = bordes;
      if (fondo) c.fill = { type: 'pattern', pattern: 'solid', fgColor: { argb: fondo } };
    };

    // Hoja 1: por trabajador
    const ws1 = wb.addWorksheet('Por trabajador');
    preparar(ws1, ['Trabajador', 'Equipo', ...cabDias], [26, 12, 28, 28, 28, 28, 28]);
    for (const p of gente) {
      const dias = cuadrante[p.uid] || {};
      const celdas = fechas.map((f) => {
        const v = dias[f] || {};
        const partes = [];
        if (tareaDe(v)) partes.push(tareaDe(v));
        if (v.funcion === 'encargado') partes.push('★ Encargado');
        if (v.responsable) partes.push(`Resp.: ${v.responsable}`);
        if (v.observaciones) partes.push(`Obs.: ${v.observaciones}`);
        return partes.join('\n');
      });
      const fila = ws1.addRow([p.nombre, EQUIPOS[p.equipo] || '', ...celdas]);
      fila.eachCell({ includeEmpty: true }, (c, n) => {
        const v = n > 2 ? (dias[fechas[n - 3]] || {}) : {};
        estilo(c, n <= 2 ? GRIS : (v.funcion === 'encargado' ? AZUL_CLARO : null));
        if (n === 1) c.font = { bold: true };
      });
      ajustarAlto(fila);
    }

    // Hoja 2: por trabajo / proyecto
    const trabajos = new Map(); // tarea -> { fecha -> {personas:[], encargados:[]}, responsables:Set }
    for (const p of gente) {
      for (const f of fechas) {
        const v = (cuadrante[p.uid] || {})[f];
        const t = tareaDe(v);
        if (!t) continue;
        if (!trabajos.has(t)) trabajos.set(t, { dias: {}, responsables: new Set(), encargados: new Set() });
        const tr = trabajos.get(t);
        const d = (tr.dias[f] ||= []);
        d.push(v.funcion === 'encargado' ? `★ ${p.nombre}` : p.nombre);
        if (v.responsable) tr.responsables.add(v.responsable);
        if (v.funcion === 'encargado') tr.encargados.add(p.nombre);
      }
    }
    const ws2 = wb.addWorksheet('Por trabajo');
    preparar(ws2, ['Trabajo / proyecto', 'Responsable(s)', ...cabDias, 'Encargado(s)'], [30, 22, 24, 24, 24, 24, 24, 22]);
    ws2.views = [{ state: 'frozen', xSplit: 2, ySplit: 4 }];
    for (const [t, tr] of [...trabajos.entries()].sort((a, b) => a[0].localeCompare(b[0], 'es'))) {
      const fila = ws2.addRow([t, [...tr.responsables].join('\n'), ...fechas.map((f) => (tr.dias[f] || []).join('\n')), [...tr.encargados].join('\n')]);
      fila.eachCell({ includeEmpty: true }, (c, n) => {
        estilo(c, n <= 2 ? GRIS : (n >= 3 && n <= 7 && c.value ? AZUL_CLARO : null));
        if (n === 1) c.font = { bold: true };
      });
      ajustarAlto(fila);
    }
    if (!trabajos.size) ws2.addRow(['No hay tareas asignadas esta semana.']);
    ws1.addRow([]);
    ws1.addRow(['★ = encargado ese día. Fondo azul = encargado.']).font = { italic: true, color: { argb: 'FF6B7780' } };

    const buf = await wb.xlsx.writeBuffer();
    const a = document.createElement('a');
    a.href = URL.createObjectURL(new Blob([buf], { type: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet' }));
    a.download = `TESPA-cronograma-${semana}.xlsx`;
    document.body.append(a); a.click(); a.remove();
    setTimeout(() => URL.revokeObjectURL(a.href), 5000);
    msg('cua-msg', 'Excel descargado. Incluye lo que ves en pantalla; si has cambiado algo, recuerda también Guardar.', 'ok');
  } catch (e) {
    console.error(e);
    msg('cua-msg', 'No se pudo generar el Excel.', 'error');
  }
});

// ---------- Personas ----------
let editando = null;
function pintarPersonas() {
  const gente = personasFiltradas({ soloActivos: !$('per-ver-bajas').checked });
  $('per-lista').replaceChildren(el('table', { class: 'tabla' },
    el('thead', {}, el('tr', {}, ['Nombre', 'Papel', 'Equipo', 'Estado', ''].map((t) => el('th', {}, t)))),
    el('tbody', {}, gente.map((p) => el('tr', { class: p.activo ? '' : 'inactivo' },
      el('td', {}, p.nombre, el('br'), el('small', {}, p.email || '')),
      el('td', {}, ROLES[p.rol] || p.rol),
      el('td', {}, EQUIPOS[p.equipo] || p.equipo),
      el('td', {}, p.activo ? 'Activo' : 'Baja'),
      el('td', { class: 'acciones-persona' },
        el('button', { class: 'btn-enlace', onclick: () => abrirPersona(p) }, 'Editar'),
        p.uid !== yo.uid ? el('button', { class: 'btn-enlace', onclick: () => cambiarAlta(p) }, p.activo ? 'Dar de baja' : 'Reactivar') : null,
        null))))),
    el('p', { class: 'nota' }, '«Dar de baja» quita a la persona de la app: ya no puede entrar ni fichar, y deja de salir en validación y cuadrante. Sus registros se conservan, como exige la ley (4 años), y siguen saliendo en los informes de los meses que trabajó.'));
}

// Aviso (no bloqueo) si se pasa del máximo de administradores o responsables activos.
// Devuelve true si se puede seguir.
function superaMaximo(rol, uid) {
  const max = MAXIMOS[rol];
  if (!max) return true;
  const otros = personas.filter((x) => x.activo === true && x.rol === rol && x.uid !== uid);
  if (otros.length < max) return true;
  const nombre = rol === 'admin' ? 'administradores' : 'responsables';
  return confirm(`Ya hay ${otros.length} ${nombre} activos: ${otros.map((x) => x.nombre).join(', ')}.\n\nEl máximo previsto es ${max}. ¿Quieres continuar de todas formas? (Puedes dar de baja a uno después.)`);
}

async function cambiarAlta(p) {
  const baja = p.activo;
  if (baja && !confirm(`¿Dar de baja a ${p.nombre}? No podrá entrar ni fichar. Sus registros se conservan.`)) return;
  if (!baja) {
    if (!superaMaximo(p.rol, p.uid)) return;
  }
  try {
    await setDoc(doc(db, 'usuarios', p.uid), { activo: !baja }, { merge: true });
    await cargarPersonas();
    pintarPersonas();
  } catch (e) { console.error(e); alert('No se pudo guardar el cambio.'); }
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
  ajustarEquipoSegunPapel();
  $('per-activo').checked = p ? !!p.activo : true;
  msg('per-msg', p ? '' : 'Después de guardar, dale a la persona su correo y esta contraseña. Podrá cambiarla con "He olvidado mi contraseña".');
  $('per-form').scrollIntoView({ behavior: 'smooth' });
}
// El administrador controla a todos: su equipo es siempre "todos". El resto, Obra o Producción.
function ajustarEquipoSegunPapel() {
  const sel = $('per-equipo');
  if ($('per-rol').value === 'admin') sel.value = 'todos';
  else if (sel.value === 'todos') sel.value = $('filtro-equipo').value || 'obra';
}
$('per-rol').addEventListener('change', ajustarEquipoSegunPapel);
$('per-equipo').addEventListener('change', () => {
  if ($('per-equipo').value === 'todos') $('per-rol').value = 'admin';
  else if ($('per-rol').value === 'admin') $('per-rol').value = 'responsable';
});
$('per-nuevo').addEventListener('click', () => abrirPersona(null));
$('per-ver-bajas').addEventListener('change', () => pintarPersonas());
$('per-cancelar').addEventListener('click', () => { $('per-form').hidden = true; });

$('per-form').addEventListener('submit', async (e) => {
  e.preventDefault();
  const datos = {
    nombre: $('per-nombre').value.trim(), dni: $('per-dni').value.trim(),
    rol: $('per-rol').value, equipo: $('per-rol').value === 'admin' ? 'todos' : $('per-equipo').value, activo: $('per-activo').checked,
  };
  if (datos.activo && !superaMaximo(datos.rol, editando?.uid)) return;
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

// ---------- Permisos ----------
function pintarPapeles() {
  const activos = personas.filter((p) => p.activo);
  const bloque = (rol, titulo) => {
    const gente = activos.filter((p) => p.rol === rol);
    return el('div', { class: 'tarjeta' },
      el('strong', {}, `${titulo} (${gente.length} de ${MAXIMOS[rol]})`),
      el('ul', {}, gente.length ? gente.map((p) => el('li', {}, p.nombre, rol === 'responsable' ? ` · ${EQUIPOS[p.equipo] || ''}` : '')) : el('li', {}, 'Nadie todavía')));
  };
  $('per-papeles').replaceChildren(el('h2', {}, 'Quién tiene cada papel ahora'),
    bloque('admin', 'Administradores'), bloque('responsable', 'Responsables'),
    el('p', { class: 'nota' }, 'Para cambiar el papel de alguien, ve a Personas y pulsa Editar.'));
}

// ---------- Listas ----------
let listas = { trabajos: [] };
async function cargarListas() {
  const t = await getDoc(doc(db, 'catalogos', 'trabajos'));
  listas = { trabajos: t.exists() ? t.data().items || [] : [] };
  $('dl-trabajos').replaceChildren(...listas.trabajos.map((x) => el('option', { value: x })));
  $('lis-trabajos').value = listas.trabajos.join('\n');
}
$('lis-guardar').addEventListener('click', async () => {
  const leer = (id) => [...new Set($(id).value.split('\n').map((s) => s.trim()).filter(Boolean))];
  try {
    await setDoc(doc(db, 'catalogos', 'trabajos'), { items: leer('lis-trabajos') });
    msg('lis-msg', 'Listas guardadas.', 'ok');
    cargarListas();
  } catch (e) { console.error(e); msg('lis-msg', 'No se pudieron guardar.', 'error'); }
});

// ---------- Informes ----------
let informe = null; // [{ p, r }]

function prepararInformes() {
  if (!$('inf-mes').value) $('inf-mes').value = fechaMadrid().slice(0, 7);
  const actual = $('inf-persona').value;
  $('inf-persona').replaceChildren(el('option', { value: '' }, 'Todas'),
    ...personasFiltradas({ soloActivos: false }).map((p) => el('option', { value: p.uid, selected: p.uid === actual }, p.nombre)));
}

async function leerRango(p, desde, hasta) {
  const rango = (col) => getDocs(query(collection(db, 'usuarios', p.uid, col), where('fecha', '>=', desde), where('fecha', '<=', hasta)));
  const [fs, cs, js] = await Promise.all([rango('fichajes'), rango('correcciones'), rango('jornadas')]);
  const porFecha = (docs, map) => {
    const r = {};
    for (const d of docs) { const x = map(d.data()); (r[x.fecha] ||= []).push(x); }
    return r;
  };
  const fich = porFecha(fs.docs, (x) => ({ ...x, ts: x.ts?.toDate() }));
  const corr = porFecha(cs.docs, (x) => ({ ...x, hora: x.hora?.toDate(), creado: x.creado?.toDate() || new Date() }));
  const jor = {};
  for (const d of js.docs) jor[d.data().fecha] = d.data();
  const hoy = fechaMadrid();
  const dias = {};
  for (let f = desde; f <= hasta && f <= hoy; f = sumarDias(f, 1)) {
    const ef = aplicarCorrecciones((fich[f] || []).filter((x) => x.ts), corr[f] || []);
    dias[f] = resumenDia(f, ef, jor[f] || null, hoy);
  }
  return dias;
}

$('inf-generar').addEventListener('click', generarInforme);
async function generarInforme() {
  const mes = $('inf-mes').value;
  if (!mes) return;
  const uid = $('inf-persona').value;
  const gente = personasFiltradas({ soloActivos: false }).filter((p) => !uid || p.uid === uid);
  const { desde, hasta } = rangoMes(mes);
  msg('inf-msg', 'Calculando…');
  $('inf-salida').replaceChildren();
  try {
    informe = await Promise.all(gente.map(async (p) => ({ p, r: resumenMes(mes, await leerRango(p, desde, hasta)) })));
  } catch (e) {
    console.error(e);
    msg('inf-msg', 'No se pudo generar el informe. Revisa que las reglas estén publicadas.', 'error');
    return;
  }
  informe = informe.filter(({ p, r }) => p.activo || r.trabajoMs > 0);
  msg('inf-msg', '');
  for (const id of ['inf-excel', 'inf-pdf', 'inf-nomina']) $(id).disabled = !informe.length;
  pintarInforme(mes);
}

const h = (ms) => formatoHoras(ms);
const hDec = (ms) => (ms / 3600000).toFixed(2).replace('.', ',');
const nombreMes = (mes) => new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' }).format(new Date(mes + '-15T12:00:00Z'));

function pintarInforme(mes) {
  const titulo = el('h2', { class: 'titulo-informe' }, `Informe de ${nombreMes(mes)}`);
  const resumen = el('table', { class: 'tabla' },
    el('thead', {}, el('tr', {}, ['Persona', 'Equipo', 'Días', 'Horas', 'Extra', `Días con menos de ${JORNADA.horasDia} h`, 'Ausencias', 'Sin fichar', 'Sin validar'].map((t) => el('th', {}, t)))),
    el('tbody', {}, informe.map(({ p, r }) => el('tr', {},
      el('td', {}, p.nombre), el('td', {}, EQUIPOS[p.equipo] || ''), el('td', {}, r.diasTrabajados),
      el('td', {}, h(r.trabajoMs)), el('td', { class: r.extraMs ? 'destacado' : '' }, h(r.extraMs)),
      el('td', { class: r.incompletos ? 'incidencia' : '' }, r.incompletos ? `${r.incompletos} (faltan ${h(r.faltaMs)})` : '0'),
      el('td', {}, Object.entries(r.ausencias).map(([k, v]) => `${k}: ${v}`).join(', ') || '0'),
      el('td', { class: r.sinFichar ? 'incidencia' : '' }, r.sinFichar),
      el('td', {}, r.sinValidar)))));
  const detalles = informe.map(({ p, r }) => el('details', { class: 'tarjeta detalle-persona' },
    el('summary', {}, el('strong', {}, p.nombre), ` · ${h(r.trabajoMs)} · extra ${h(r.extraMs)}`),
    el('h3', {}, 'Horas extra por semana'),
    el('table', { class: 'tabla' },
      el('thead', {}, el('tr', {}, ['Semana', 'Trabajadas', 'Referencia', 'Extra'].map((t) => el('th', {}, t)))),
      el('tbody', {}, r.semanas.map((w) => el('tr', {},
        el('td', {}, `${nombreDia(w.lunes, { day: 'numeric', month: 'short' })} – ${nombreDia(sumarDias(w.lunes, 6), { day: 'numeric', month: 'short' })}`),
        el('td', {}, h(w.trabajoMs)), el('td', {}, `${w.referenciaH} h`), el('td', { class: w.extraMs ? 'destacado' : '' }, h(w.extraMs)))))),
    el('h3', {}, 'Día a día'),
    el('table', { class: 'tabla tabla-dias' },
      el('thead', {}, el('tr', {}, ['Día', 'Entrada', 'Salida', 'Horas', `Dif. ${JORNADA.horasDia} h`, 'Observaciones'].map((t) => el('th', {}, t)))),
      el('tbody', {}, r.dias.map((d) => el('tr', { class: d.sinFichar || d.incidencias.length ? 'incidencia' : '' },
        el('td', {}, nombreDia(d.fecha, { weekday: 'short', day: 'numeric' })),
        el('td', {}, d.entrada ? horaMadrid(d.entrada) : '—'),
        el('td', {}, d.salida ? horaDe(d.salida, d.fecha) : '—'),
        el('td', {}, d.trabajoMs ? h(d.trabajoMs) : '—'),
        el('td', { class: d.faltaMs ? 'incidencia' : '' }, d.diferenciaMs === null ? '—' : (d.diferenciaMs >= 0 ? '+' : '') + h(d.diferenciaMs)),
        el('td', {}, observaciones(d))))))));
  $('inf-salida').replaceChildren(titulo, resumen,
    el('p', { class: 'nota' }, `Jornada: ${JORNADA.horasDia} h de la entrada a la salida (la comida va incluida). Horas extra: lo que pasa de ${HORAS_SEMANA} h en la semana (lunes a domingo); cada día de vacaciones, festivo, baja o permiso resta ${JORNADA.horasDia} h. Cada semana cuenta en el mes en que cae su lunes. Las jornadas que pasan de medianoche cuentan en el día de la entrada.`),
    ...detalles);
}

function observaciones(d) {
  const o = [];
  if (d.ausencia) o.push(d.ausencia);
  if (d.sinFichar) o.push('No fichó');
  if (d.faltaMs) o.push(`Faltan ${formatoHoras(d.faltaMs)} para las ${JORNADA.horasDia} h`);
  if (d.incidencias.length) o.push(d.incidencias.join(', '));
  if (d.corregido) o.push('Corregido');
  if (d.estado === 'pendiente') o.push('Sin validar');
  return o.join(' · ');
}

// Excel: CSV con separador ";" y BOM, que Excel en español abre directamente.
$('inf-excel').addEventListener('click', () => {
  const mes = $('inf-mes').value;
  const filas = [['Persona', 'DNI', 'Equipo', 'Fecha', 'Entrada', 'Salida', 'Horas (h)', `Diferencia con ${JORNADA.horasDia} h`, 'Ausencia', 'Estado', 'Observaciones']];
  for (const { p, r } of informe) {
    for (const d of r.dias) {
      filas.push([p.nombre, p.dni || '', EQUIPOS[p.equipo] || '', d.fecha, d.entrada ? horaMadrid(d.entrada) : '', d.salida ? horaDe(d.salida, d.fecha) : '',
        hDec(d.trabajoMs), d.diferenciaMs === null ? '' : hDec(d.diferenciaMs), d.ausencia || '', d.estado || '', observaciones(d)]);
    }
  }
  filas.push([]);
  filas.push(['Persona', 'DNI', 'Semana (lunes)', 'Horas trabajadas', 'Horas de referencia', 'Horas extra']);
  for (const { p, r } of informe) for (const w of r.semanas) filas.push([p.nombre, p.dni || '', w.lunes, hDec(w.trabajoMs), w.referenciaH, hDec(w.extraMs)]);
  const csv = '\ufeff' + filas.map((f) => f.map((c) => `"${String(c ?? '').replace(/"/g, '""')}"`).join(';')).join('\r\n');
  const a = el('a', { href: URL.createObjectURL(new Blob([csv], { type: 'text/csv;charset=utf-8' })), download: `TESPA-fichajes-${mes}.csv` });
  document.body.append(a); a.click(); a.remove();
});

$('inf-pdf').addEventListener('click', () => {
  document.querySelectorAll('#inf-salida details').forEach((d) => { d.open = true; });
  window.print();
});

// Hoja por persona con el total de horas extra del mes, para entregar con la nómina.
$('inf-nomina').addEventListener('click', () => {
  const mes = $('inf-mes').value;
  const hojas = informe.filter(({ r }) => r.extraMs > 0 || r.trabajoMs > 0).map(({ p, r }) => el('section', { class: 'hoja-nomina' },
    el('img', { src: 'icons/logo.png', alt: 'TESPA', class: 'logo-peq' }),
    el('h2', {}, `Resumen de horas extraordinarias · ${nombreMes(mes)}`),
    el('p', {}, el('strong', {}, 'Trabajador: '), p.nombre, p.dni ? ` · DNI ${p.dni}` : ''),
    el('table', { class: 'tabla' },
      el('thead', {}, el('tr', {}, ['Semana', 'Horas trabajadas', 'Referencia', 'Horas extra'].map((t) => el('th', {}, t)))),
      el('tbody', {}, r.semanas.map((w) => el('tr', {},
        el('td', {}, `${nombreDia(w.lunes, { day: 'numeric', month: 'short' })} – ${nombreDia(sumarDias(w.lunes, 6), { day: 'numeric', month: 'short' })}`),
        el('td', {}, h(w.trabajoMs)), el('td', {}, `${w.referenciaH} h`), el('td', {}, h(w.extraMs)))))),
    el('p', { class: 'total' }, 'Total horas extra del mes: ', el('strong', {}, h(r.extraMs))),
    el('div', { class: 'firmas' }, el('div', {}, 'Firma de la empresa'), el('div', {}, 'Recibí, el trabajador'))));
  // Se muestran en una capa dentro del propio panel (sin ventanas nuevas, que en el móvil no tienen botón de volver).
  if (!hojas.length) return alert('No hay horas este mes.');
  $('nomina-hojas').replaceChildren(...hojas);
  $('capa-nomina').hidden = false;
  document.body.classList.add('con-capa');
  window.scrollTo(0, 0);
});
function cerrarNomina() {
  $('capa-nomina').hidden = true;
  document.body.classList.remove('con-capa');
}
$('nomina-volver').addEventListener('click', cerrarNomina);
$('nomina-imprimir').addEventListener('click', () => window.print());
document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !$('capa-nomina').hidden) cerrarNomina(); });

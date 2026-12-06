// Cálculos de jornada. Sin dependencias de Firebase para poder probarlos aparte.

export const ZONA = 'Europe/Madrid';
export const HORAS_SEMANA = 40;
export const TIPOS = {
  entrada: 'Entrada',
  inicio_comida: 'Inicio comida',
  fin_comida: 'Fin comida',
  salida: 'Salida',
};

// 'YYYY-MM-DD' de una fecha en hora de Madrid.
export function fechaMadrid(d = new Date()) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: ZONA, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

export function horaMadrid(d) {
  return new Intl.DateTimeFormat('es-ES', { timeZone: ZONA, hour: '2-digit', minute: '2-digit' }).format(d);
}

export function sumarDias(fecha, n) {
  const d = new Date(fecha + 'T12:00:00Z');
  d.setUTCDate(d.getUTCDate() + n);
  return d.toISOString().slice(0, 10);
}

// Lunes de la semana de una fecha 'YYYY-MM-DD'.
export function lunesDe(fecha) {
  const dia = new Date(fecha + 'T12:00:00Z').getUTCDay(); // 0 domingo
  return sumarDias(fecha, dia === 0 ? -6 : 1 - dia);
}

export function nombreDia(fecha, opciones = { weekday: 'long', day: 'numeric', month: 'long' }) {
  return new Intl.DateTimeFormat('es-ES', { ...opciones, timeZone: 'UTC' }).format(new Date(fecha + 'T12:00:00Z'));
}

// Qué botón mostrar según los fichajes del día. Cada tipo solo se puede fichar una vez al día.
export function siguienteAccion(fichajesDia) {
  const hechos = new Set(fichajesDia.map((f) => f.tipo));
  const ultimo = hechos.has('salida') ? 'salida'
    : hechos.has('fin_comida') ? 'fin_comida'
    : hechos.has('inicio_comida') ? 'inicio_comida'
    : hechos.has('entrada') ? 'entrada' : null;
  switch (ultimo) {
    case null: return { principal: 'entrada', secundario: null, estado: 'Sin fichar hoy' };
    case 'entrada': return { principal: 'inicio_comida', secundario: 'salida', estado: 'Trabajando' };
    case 'inicio_comida': return { principal: 'fin_comida', secundario: null, estado: 'En la comida' };
    case 'fin_comida': return { principal: 'salida', secundario: null, estado: 'Trabajando (comida hecha)' };
    case 'salida': return { principal: null, secundario: null, estado: 'Jornada terminada. ¡Hasta mañana!' };
    default: return { principal: 'entrada', secundario: null, estado: '' };
  }
}

// Resumen de un día. fichajes: [{tipo, ts: Date}] ordenados por hora.
// ahora: si se pasa, un tramo abierto cuenta hasta ese momento (día en curso).
export function calcularDia(fichajes, ahora = null) {
  let trabajoMs = 0, comidaMs = 0;
  let inicioTramo = null, inicioComida = null;
  let entrada = null, salida = null;
  const incidencias = [];

  for (const f of fichajes) {
    const t = f.ts.getTime();
    switch (f.tipo) {
      case 'entrada':
        if (inicioTramo !== null) incidencias.push('Entrada sin salida previa');
        inicioTramo = t;
        if (entrada === null) entrada = f.ts;
        break;
      case 'inicio_comida':
        if (inicioTramo === null) { incidencias.push('Comida sin entrada'); break; }
        trabajoMs += t - inicioTramo; inicioTramo = null; inicioComida = t;
        break;
      case 'fin_comida':
        if (inicioComida === null) { incidencias.push('Fin de comida sin inicio'); }
        else { comidaMs += t - inicioComida; inicioComida = null; }
        inicioTramo = t;
        break;
      case 'salida':
        if (inicioTramo === null) { incidencias.push('Salida sin entrada'); break; }
        trabajoMs += t - inicioTramo; inicioTramo = null; salida = f.ts;
        break;
    }
  }

  const fin = ahora ? ahora.getTime() : null;
  if (inicioTramo !== null) {
    if (fin !== null) trabajoMs += Math.max(0, fin - inicioTramo);
    else incidencias.push('Falta la salida');
  }
  if (inicioComida !== null) {
    if (fin !== null) comidaMs += Math.max(0, fin - inicioComida);
    else incidencias.push('Falta el fin de la comida');
  }
  if (salida && comidaMs === 0 && !fichajes.some(f => f.tipo === 'inicio_comida')) {
    incidencias.push('Comida sin fichar');
  }
  return { trabajoMs, comidaMs, entrada, salida, incidencias };
}

export function horasExtra(semanaMs, referenciaHoras = HORAS_SEMANA) {
  return Math.max(0, semanaMs - referenciaHoras * 3600000);
}

export function formatoHoras(ms) {
  const min = Math.round(ms / 60000);
  return `${Math.floor(min / 60)} h ${String(min % 60).padStart(2, '0')} min`;
}

// Convierte 'YYYY-MM-DD' + 'HH:MM' (hora de Madrid) en un Date.
export function fechaHoraMadrid(fecha, hhmm) {
  const [h, m] = hhmm.split(':').map(Number);
  const guess = new Date(`${fecha}T${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}:00Z`);
  for (const off of [1, 2]) {
    const d = new Date(guess.getTime() - off * 3600000);
    if (fechaMadrid(d) === fecha && horaMadrid(d) === `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`) return d;
  }
  return new Date(guess.getTime() - 3600000);
}

// Aplica las correcciones del responsable a los fichajes originales de un día.
// Los originales no se tocan nunca; la corrección más reciente de cada tipo manda.
// correcciones: [{tipo, accion: 'fijar'|'anular', hora: Date, creado: Date}]
export function aplicarCorrecciones(fichajes, correcciones = []) {
  const porTipo = {};
  for (const f of [...fichajes].sort((a, b) => a.ts - b.ts)) {
    if (!porTipo[f.tipo]) porTipo[f.tipo] = { ...f, corregido: false };
  }
  for (const c of [...correcciones].sort((a, b) => a.creado - b.creado)) {
    if (c.accion === 'anular') delete porTipo[c.tipo];
    else if (c.accion === 'fijar') porTipo[c.tipo] = { tipo: c.tipo, ts: c.hora, geo: porTipo[c.tipo]?.geo ?? null, corregido: true, motivo: c.motivo };
  }
  return Object.values(porTipo).sort((a, b) => a.ts - b.ts);
}

export const MOTIVOS_AUSENCIA = ['Vacaciones', 'Festivo', 'Baja médica', 'Permiso retribuido', 'Ausencia no justificada', 'Otro'];

// ---------- Informes ----------
export const JORNADA = { entrada: '09:00', salida: '18:00', margenMin: 5, horasDia: 8 };
// Motivos que reducen las horas de referencia de la semana (no cuentan como falta).
export const AUSENCIAS_JUSTIFICADAS = ['Vacaciones', 'Festivo', 'Baja médica', 'Permiso retribuido'];

function minutosDelDia(d) {
  const [h, m] = horaMadrid(d).split(':').map(Number);
  return h * 60 + m;
}
const aMin = (hhmm) => { const [h, m] = hhmm.split(':').map(Number); return h * 60 + m; };
export const esLaborable = (fecha) => ![0, 6].includes(new Date(fecha + 'T12:00:00Z').getUTCDay());

// Resumen de un día ya con correcciones aplicadas.
export function resumenDia(fecha, efectivos, jornada, hoy) {
  const esHoy = fecha === hoy;
  const calc = calcularDia(efectivos, esHoy ? new Date() : null);
  const entrada = efectivos.find((f) => f.tipo === 'entrada')?.ts || null;
  const salida = efectivos.find((f) => f.tipo === 'salida')?.ts || null;
  const retrasoMin = entrada ? Math.max(0, minutosDelDia(entrada) - aMin(JORNADA.entrada)) : 0;
  const anticipadaMin = salida ? Math.max(0, aMin(JORNADA.salida) - minutosDelDia(salida)) : 0;
  const ausencia = jornada?.estado === 'ausencia' ? jornada.motivo || 'Ausencia' : null;
  return {
    fecha, entrada, salida,
    trabajoMs: calc.trabajoMs, comidaMs: calc.comidaMs,
    incidencias: esHoy ? [] : calc.incidencias,
    retrasoMin: retrasoMin > JORNADA.margenMin ? retrasoMin : 0,
    anticipadaMin: anticipadaMin > JORNADA.margenMin ? anticipadaMin : 0,
    ausencia,
    justificada: !!ausencia && AUSENCIAS_JUSTIFICADAS.includes(ausencia),
    sinFichar: esLaborable(fecha) && !efectivos.length && !ausencia && fecha < hoy,
    estado: jornada?.estado || (efectivos.length ? 'pendiente' : null),
    corregido: efectivos.some((f) => f.corregido),
  };
}

// Horas extra de una semana (lunes a domingo): lo que pase de 40 h, restando 8 h
// por cada día laborable con ausencia justificada (vacaciones, festivo, baja, permiso).
export function resumenSemana(lunes, dias) {
  let trabajoMs = 0, justificados = 0;
  for (let i = 0; i < 7; i++) {
    const d = dias[sumarDias(lunes, i)];
    if (!d) continue;
    trabajoMs += d.trabajoMs;
    if (d.justificada && i < 5) justificados++;
  }
  const referenciaH = Math.max(0, HORAS_SEMANA - JORNADA.horasDia * justificados);
  return { lunes, trabajoMs, referenciaH, extraMs: horasExtra(trabajoMs, referenciaH) };
}

// Informe de un mes 'YYYY-MM'. diasPorFecha: { fecha: resumenDia }.
// Las semanas se asignan al mes en que cae su lunes.
export function resumenMes(mes, diasPorFecha) {
  const primero = mes + '-01';
  const ultimo = sumarDias(sumarDias(primero, 32).slice(0, 8) + '01', -1);
  const dias = Object.values(diasPorFecha).filter((d) => d.fecha >= primero && d.fecha <= ultimo).sort((a, b) => a.fecha.localeCompare(b.fecha));
  const semanas = [];
  for (let l = lunesDe(primero); l <= ultimo; l = sumarDias(l, 7)) {
    if (l >= primero) semanas.push(resumenSemana(l, diasPorFecha));
  }
  const ausencias = {};
  for (const d of dias) if (d.ausencia) ausencias[d.ausencia] = (ausencias[d.ausencia] || 0) + 1;
  return {
    mes, primero, ultimo, dias, semanas, ausencias,
    trabajoMs: dias.reduce((s, d) => s + d.trabajoMs, 0),
    extraMs: semanas.reduce((s, w) => s + w.extraMs, 0),
    diasTrabajados: dias.filter((d) => d.trabajoMs > 0).length,
    retrasos: dias.filter((d) => d.retrasoMin).length,
    retrasoMin: dias.reduce((s, d) => s + d.retrasoMin, 0),
    anticipadas: dias.filter((d) => d.anticipadaMin).length,
    sinFichar: dias.filter((d) => d.sinFichar).length,
    incidencias: dias.filter((d) => d.incidencias.length).length,
    sinValidar: dias.filter((d) => d.estado === 'pendiente').length,
  };
}

// Rango de fechas que hay que leer para el informe de un mes (semanas completas).
export function rangoMes(mes) {
  const primero = mes + '-01';
  const ultimo = sumarDias(sumarDias(primero, 32).slice(0, 8) + '01', -1);
  let ultimoLunes = lunesDe(ultimo);
  return { desde: lunesDe(primero), hasta: sumarDias(ultimoLunes, 6), primero, ultimo };
}

// Cálculos de jornada. Sin dependencias de Firebase para poder probarlos aparte.

export const ZONA = 'Europe/Madrid';
// Jornada de 9 h al día (la hora de comer va incluida y no se ficha), sin horario fijo:
// se puede trabajar de día o de noche. Horas extra: lo que pase de 45 h en la semana.
export const JORNADA = { horasDia: 9, maxHoras: 16, margenMin: 5 };
export const HORAS_SEMANA = 5 * JORNADA.horasDia;
export const TIPOS = {
  entrada: 'Entrada',
  salida: 'Salida',
};
const H = 3600000;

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

// La jornada pertenece al día en que se ficha la entrada. Si ayer se fichó la entrada y no la salida,
// y no han pasado 16 h, la jornada en curso sigue siendo la de ayer (turno de noche).
export function jornadaActual(crudosPorDia, hoy, ahora = new Date()) {
  const ayer = sumarDias(hoy, -1);
  const lista = crudosPorDia[ayer] || [];
  const entrada = lista.find((f) => f.tipo === 'entrada');
  const abierta = entrada && !lista.some((f) => f.tipo === 'salida') && ahora - entrada.ts < JORNADA.maxHoras * H;
  return abierta ? ayer : hoy;
}

// Qué botón mostrar según los fichajes de la jornada. Una entrada y una salida por jornada.
export function siguienteAccion(fichajesDia) {
  const hechos = new Set(fichajesDia.map((f) => f.tipo));
  if (hechos.has('salida')) return { principal: null, estado: 'Jornada terminada. ¡Hasta la próxima!' };
  if (hechos.has('entrada')) return { principal: 'salida', estado: 'Trabajando' };
  return { principal: 'entrada', estado: 'Sin fichar hoy' };
}

// Horas de una jornada: de la entrada a la salida (puede pasar de medianoche).
// fichajes: [{tipo, ts: Date}]. ahora: si la jornada sigue abierta (menos de 16 h), cuenta hasta ese momento.
export function calcularDia(fichajes, ahora = null) {
  const entrada = fichajes.filter((f) => f.tipo === 'entrada').sort((a, b) => a.ts - b.ts)[0]?.ts || null;
  const salida = fichajes.filter((f) => f.tipo === 'salida').sort((a, b) => a.ts - b.ts)[0]?.ts || null;
  const incidencias = [];
  let trabajoMs = 0, enCurso = false;
  if (entrada && salida) {
    trabajoMs = salida - entrada;
    if (trabajoMs < 0) { incidencias.push('Salida anterior a la entrada'); trabajoMs = 0; }
    if (trabajoMs > JORNADA.maxHoras * H) incidencias.push(`Más de ${JORNADA.maxHoras} h seguidas`);
  } else if (entrada) {
    const transcurrido = ahora ? ahora - entrada : Infinity;
    if (transcurrido < JORNADA.maxHoras * H) { trabajoMs = Math.max(0, transcurrido); enCurso = true; }
    else incidencias.push('Falta la salida');
  } else if (salida) {
    incidencias.push('Salida sin entrada');
  }
  return { trabajoMs, entrada, salida, incidencias, enCurso };
}

// Diferencia con las 9 h de la jornada (negativo: faltan horas).
export function diferenciaJornada(trabajoMs) {
  return trabajoMs - JORNADA.horasDia * H;
}

export function horasExtra(semanaMs, referenciaHoras = HORAS_SEMANA) {
  return Math.max(0, semanaMs - referenciaHoras * 3600000);
}

export function formatoHoras(ms) {
  if (ms < 0) return '−' + formatoHoras(-ms);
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
// Motivos que reducen las horas de referencia de la semana (no cuentan como falta).
export const AUSENCIAS_JUSTIFICADAS = ['Vacaciones', 'Festivo', 'Baja médica', 'Permiso retribuido'];
export const esLaborable = (fecha) => ![0, 6].includes(new Date(fecha + 'T12:00:00Z').getUTCDay());

// Resumen de una jornada ya con correcciones aplicadas.
export function resumenDia(fecha, efectivos, jornada, hoy, ahora = new Date()) {
  const calc = calcularDia(efectivos, ahora);
  const ausencia = jornada?.estado === 'ausencia' ? jornada.motivo || 'Ausencia' : null;
  const completa = !!(calc.entrada && calc.salida);
  const diferenciaMs = completa && !ausencia ? diferenciaJornada(calc.trabajoMs) : null;
  const margen = JORNADA.margenMin * 60000;
  return {
    fecha, entrada: calc.entrada, salida: calc.salida,
    trabajoMs: calc.trabajoMs,
    enCurso: calc.enCurso,
    incidencias: calc.enCurso ? [] : calc.incidencias,
    diferenciaMs,
    faltaMs: diferenciaMs !== null && diferenciaMs < -margen ? -diferenciaMs : 0,
    ausencia,
    justificada: !!ausencia && AUSENCIAS_JUSTIFICADAS.includes(ausencia),
    sinFichar: esLaborable(fecha) && !efectivos.length && !ausencia && fecha < hoy,
    estado: jornada?.estado || (efectivos.length ? 'pendiente' : null),
    corregido: efectivos.some((f) => f.corregido),
  };
}

// Horas extra de una semana (lunes a domingo): lo que pase de 45 h, restando 9 h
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
    incompletos: dias.filter((d) => d.faltaMs).length,
    faltaMs: dias.reduce((s, d) => s + d.faltaMs, 0),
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

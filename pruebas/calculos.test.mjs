import test from 'node:test';
import assert from 'node:assert/strict';
import {
  fechaMadrid, lunesDe, siguienteAccion, calcularDia, horasExtra, formatoHoras, jornadaActual,
  fechaHoraMadrid, aplicarCorrecciones, resumenDia, resumenMes, rangoMes,
} from '../calculos.js';

const H = 3600000;
const t = (h, fecha = '2026-12-07') => new Date(`${fecha}T${h}:00+01:00`);

test('jornada de día 9:00-18:00 son 9 h, sin descontar comida', () => {
  const r = calcularDia([{ tipo: 'entrada', ts: t('09:00') }, { tipo: 'salida', ts: t('18:00') }]);
  assert.equal(r.trabajoMs, 9 * H);
  assert.deepEqual(r.incidencias, []);
});

test('turno de noche que pasa de medianoche', () => {
  const r = calcularDia([{ tipo: 'entrada', ts: t('22:00') }, { tipo: 'salida', ts: t('07:00', '2026-12-08') }]);
  assert.equal(r.trabajoMs, 9 * H);
  assert.deepEqual(r.incidencias, []);
});

test('jornada abierta: cuenta hasta ahora; pasadas 16 h es «falta la salida»', () => {
  const f = [{ tipo: 'entrada', ts: t('22:00') }];
  const enCurso = calcularDia(f, t('02:30', '2026-12-08'));
  assert.equal(enCurso.trabajoMs, 4.5 * H);
  assert.ok(enCurso.enCurso);
  assert.ok(calcularDia(f, t('15:00', '2026-12-08')).incidencias.includes('Falta la salida'));
  assert.ok(calcularDia(f).incidencias.includes('Falta la salida'));
});

test('jornada en curso: la de ayer si sigue abierta (noche), si no la de hoy', () => {
  const crudos = { '2026-12-07': [{ tipo: 'entrada', ts: t('22:00') }] };
  assert.equal(jornadaActual(crudos, '2026-12-08', t('06:00', '2026-12-08')), '2026-12-07');
  assert.equal(jornadaActual(crudos, '2026-12-08', t('15:00', '2026-12-08')), '2026-12-08'); // más de 16 h
  const cerrada = { '2026-12-07': [{ tipo: 'entrada', ts: t('22:00') }, { tipo: 'salida', ts: t('07:00', '2026-12-08') }] };
  assert.equal(jornadaActual(cerrada, '2026-12-08', t('08:00', '2026-12-08')), '2026-12-08');
});

test('botón siguiente: solo entrada y salida', () => {
  assert.equal(siguienteAccion([]).principal, 'entrada');
  assert.equal(siguienteAccion([{ tipo: 'entrada' }]).principal, 'salida');
  assert.equal(siguienteAccion([{ tipo: 'entrada' }, { tipo: 'salida' }]).principal, null);
});

test('horas extra semanales por encima de 45 h', () => {
  assert.equal(horasExtra(47.5 * H), 2.5 * H);
  assert.equal(horasExtra(44 * H), 0);
  assert.equal(formatoHoras(2.5 * H), '2 h 30 min');
  assert.equal(formatoHoras(-0.5 * H), '−0 h 30 min');
});

test('fechas en hora de Madrid y lunes de la semana', () => {
  assert.equal(fechaMadrid(new Date('2026-12-06T23:30:00Z')), '2026-12-07');
  assert.equal(lunesDe('2026-12-06'), '2026-11-30');
  assert.equal(lunesDe('2026-12-09'), '2026-12-07');
});

test('hora de Madrid a Date, invierno y verano', () => {
  assert.equal(fechaHoraMadrid('2026-12-07', '09:00').toISOString(), '2026-12-07T08:00:00.000Z');
  assert.equal(fechaHoraMadrid('2026-07-07', '09:00').toISOString(), '2026-07-07T07:00:00.000Z');
});

test('correcciones: fijar cambia la hora, anular la quita, el original no se toca', () => {
  const orig = [{ tipo: 'entrada', ts: t('09:10') }, { tipo: 'salida', ts: t('18:00') }];
  const r = aplicarCorrecciones(orig, [{ tipo: 'entrada', accion: 'fijar', hora: t('09:00'), creado: new Date(1), motivo: 'Olvido' }]);
  assert.equal(calcularDia(r).trabajoMs, 9 * H);
  assert.equal(orig[0].ts.getTime(), t('09:10').getTime());
  assert.deepEqual(aplicarCorrecciones(orig, [{ tipo: 'salida', accion: 'anular', creado: new Date(1) }]).map((f) => f.tipo), ['entrada']);
});

const dia = (fecha, ent, sal, extra = {}) => {
  const ef = ent ? [{ tipo: 'entrada', ts: t(ent, fecha) }, { tipo: 'salida', ts: t(sal, extra.salidaDia || fecha) }] : [];
  return resumenDia(fecha, ef, extra.jornada || null, '2027-01-01', new Date('2027-01-01T12:00:00Z'));
};

test('rango de diciembre 2026 cubre semanas completas', () => {
  assert.deepEqual(rangoMes('2026-12'), { desde: '2026-11-30', hasta: '2027-01-03', primero: '2026-12-01', ultimo: '2026-12-31' });
});

test('control de las 9 h: faltan horas, cumple o sobran', () => {
  const corto = dia('2026-12-07', '09:00', '16:30');
  assert.equal(corto.diferenciaMs, -1.5 * H);
  assert.equal(corto.faltaMs, 1.5 * H);
  assert.equal(dia('2026-12-07', '09:00', '17:57').faltaMs, 0); // dentro del margen de 5 min
  assert.equal(dia('2026-12-07', '21:00', '07:00', { salidaDia: '2026-12-08' }).diferenciaMs, H);
});

test('horas extra semanales con festivo y día sin fichar', () => {
  const dias = {};
  // Semana del 7 al 11 de diciembre: lunes 11 h, martes festivo, miércoles a viernes 10 h
  dias['2026-12-07'] = dia('2026-12-07', '08:00', '19:00'); // 11 h
  dias['2026-12-08'] = dia('2026-12-08', null, null, { jornada: { estado: 'ausencia', motivo: 'Festivo' } });
  for (const f of ['2026-12-09', '2026-12-10', '2026-12-11']) dias[f] = dia(f, '09:00', '19:00'); // 10 h
  const r = resumenMes('2026-12', dias);
  const s = r.semanas.find((w) => w.lunes === '2026-12-07');
  assert.equal(s.trabajoMs, 41 * H);
  assert.equal(s.referenciaH, 36);
  assert.equal(s.extraMs, 5 * H);
  assert.equal(r.ausencias.Festivo, 1);
  assert.equal(r.semanas.length, 4);
  assert.ok(resumenDia('2026-12-14', [], null, '2027-01-01').sinFichar);
});

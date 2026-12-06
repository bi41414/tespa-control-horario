import test from 'node:test';
import assert from 'node:assert/strict';
import { fechaMadrid, lunesDe, siguienteAccion, calcularDia, horasExtra, formatoHoras } from '../calculos.js';

const t = (h) => new Date(`2026-12-07T${h}:00+01:00`);

test('jornada normal 9-18 con comida 14-15 da 8 h', () => {
  const r = calcularDia([
    { tipo: 'entrada', ts: t('09:00') }, { tipo: 'inicio_comida', ts: t('14:00') },
    { tipo: 'fin_comida', ts: t('15:00') }, { tipo: 'salida', ts: t('18:00') },
  ]);
  assert.equal(r.trabajoMs, 8 * 3600000);
  assert.equal(r.comidaMs, 3600000);
  assert.deepEqual(r.incidencias, []);
});

test('salida sin comida es incidencia', () => {
  const r = calcularDia([{ tipo: 'entrada', ts: t('09:00') }, { tipo: 'salida', ts: t('18:00') }]);
  assert.equal(r.trabajoMs, 9 * 3600000);
  assert.ok(r.incidencias.includes('Comida sin fichar'));
});

test('día pasado sin salida es incidencia; día en curso cuenta hasta ahora', () => {
  const f = [{ tipo: 'entrada', ts: t('09:00') }];
  assert.ok(calcularDia(f).incidencias.includes('Falta la salida'));
  assert.equal(calcularDia(f, t('11:30')).trabajoMs, 2.5 * 3600000);
});

test('horas extra semanales por encima de 40 h', () => {
  assert.equal(horasExtra(42.5 * 3600000), 2.5 * 3600000);
  assert.equal(horasExtra(38 * 3600000), 0);
  assert.equal(formatoHoras(2.5 * 3600000), '2 h 30 min');
});

test('fechas en hora de Madrid y lunes de la semana', () => {
  assert.equal(fechaMadrid(new Date('2026-12-06T23:30:00Z')), '2026-12-07'); // 00:30 en Madrid
  assert.equal(lunesDe('2026-12-06'), '2026-11-30'); // domingo
  assert.equal(lunesDe('2026-12-09'), '2026-12-07');
});

test('botón siguiente', () => {
  assert.equal(siguienteAccion([]).principal, 'entrada');
  const e = siguienteAccion([{ tipo: 'entrada' }]);
  assert.equal(e.principal, 'inicio_comida'); assert.equal(e.secundario, 'salida');
  assert.equal(siguienteAccion([{ tipo: 'entrada' }, { tipo: 'inicio_comida' }]).principal, 'fin_comida');
  // Tras la salida no se puede volver a fichar ese día
  assert.equal(siguienteAccion([{ tipo: 'entrada' }, { tipo: 'salida' }]).principal, null);
  // Aunque haya fichajes duplicados antiguos, cuenta lo ya hecho
  assert.equal(siguienteAccion([{ tipo: 'entrada' }, { tipo: 'salida' }, { tipo: 'entrada' }]).principal, null);
});

import { fechaHoraMadrid, aplicarCorrecciones } from '../calculos.js';

test('hora de Madrid a Date, invierno y verano', () => {
  assert.equal(fechaHoraMadrid('2026-12-07', '09:00').toISOString(), '2026-12-07T08:00:00.000Z');
  assert.equal(fechaHoraMadrid('2026-07-07', '09:00').toISOString(), '2026-07-07T07:00:00.000Z');
});

test('correcciones: fijar cambia la hora, anular la quita, el original no se toca', () => {
  const orig = [
    { tipo: 'entrada', ts: t('09:10') }, { tipo: 'entrada', ts: t('09:12') }, { tipo: 'salida', ts: t('18:00') },
  ];
  const corr = [
    { tipo: 'entrada', accion: 'fijar', hora: t('09:00'), creado: new Date(1), motivo: 'Olvido' },
    { tipo: 'inicio_comida', accion: 'fijar', hora: t('14:00'), creado: new Date(2), motivo: 'x' },
    { tipo: 'fin_comida', accion: 'fijar', hora: t('15:00'), creado: new Date(3), motivo: 'x' },
  ];
  const r = aplicarCorrecciones(orig, corr);
  assert.deepEqual(r.map((f) => f.tipo), ['entrada', 'inicio_comida', 'fin_comida', 'salida']);
  assert.equal(r[0].ts.getTime(), t('09:00').getTime());
  assert.equal(calcularDia(r).trabajoMs, 8 * 3600000);
  assert.equal(orig[0].ts.getTime(), t('09:10').getTime());
  const anulada = aplicarCorrecciones(orig, [{ tipo: 'salida', accion: 'anular', creado: new Date(1) }]);
  assert.deepEqual(anulada.map((f) => f.tipo), ['entrada']);
});

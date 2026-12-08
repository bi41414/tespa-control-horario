// Pruebas de las reglas de seguridad con el emulador de Firestore:
//   npm i @firebase/rules-unit-testing firebase
//   firebase emulators:exec --only firestore --project demo-tespa "node pruebas/reglas.test.mjs"
import { initializeTestEnvironment, assertSucceeds, assertFails } from '@firebase/rules-unit-testing';
import { readFileSync } from 'node:fs';
import { doc, setDoc, getDoc, updateDoc, deleteDoc, collection, query, where, getDocs, addDoc, serverTimestamp, Timestamp } from 'firebase/firestore';

const env = await initializeTestEnvironment({ projectId: 'demo-tespa', firestore: { rules: readFileSync(new URL('../firestore.rules', import.meta.url), 'utf8'), host: '127.0.0.1', port: 8085 } });
const hoy = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
await env.withSecurityRulesDisabled(async (c) => {
  const db = c.firestore();
  await setDoc(doc(db, 'usuarios/admin'), { rol: 'admin', equipo: 'obra', activo: true, nombre: 'A' });
  await setDoc(doc(db, 'usuarios/respObra'), { rol: 'responsable', equipo: 'obra', activo: true, nombre: 'RO' });
  await setDoc(doc(db, 'usuarios/op1'), { rol: 'operario', equipo: 'obra', activo: true, nombre: 'O1' });
  await setDoc(doc(db, 'usuarios/op2'), { rol: 'operario', equipo: 'produccion', activo: true, nombre: 'O2' });
  await setDoc(doc(db, 'usuarios/baja'), { rol: 'operario', equipo: 'obra', activo: false, nombre: 'B' });
});
const db = (u) => env.authenticatedContext(u).firestore();
const f = (tipo, fecha = hoy) => ({ tipo, ts: serverTimestamp(), tsDispositivo: new Date(), fecha, geo: null, geoError: null, origen: 'app' });
const fich = (u, tipo, fecha = hoy, id) => setDoc(doc(db(u), `usuarios/${u}/fichajes/${id || fecha + '_' + tipo}`), f(tipo, fecha));
let ok = 0, ko = 0;
async function t(nombre, p) { try { await p; ok++; console.log('ok  ', nombre); } catch (e) { ko++; console.log('FAIL', nombre, e.message?.slice(0, 120)); } }

await t('operario: salida sin entrada se rechaza', assertFails(fich('op1', 'salida')));
await t('operario: entrada', assertSucceeds(fich('op1', 'entrada')));
await t('operario: segunda entrada se rechaza', assertFails(fich('op1', 'entrada')));
await t('operario: ID distinto se rechaza', assertFails(fich('op1', 'entrada', hoy, 'otro')));
await t('operario: fecha de ayer se rechaza', assertFails(fich('op1', 'inicio_comida', '2026-01-01')));
await t('operario: fichar por otro se rechaza', assertFails(setDoc(doc(db('op1'), `usuarios/op2/fichajes/${hoy}_entrada`), f('entrada'))));
await t('operario de baja no ficha', assertFails(fich('baja', 'entrada')));
await t('operario: inicio comida', assertSucceeds(fich('op1', 'inicio_comida')));
await t('operario: salida sin fin de comida se rechaza', assertFails(fich('op1', 'salida')));
await t('operario: fin comida', assertSucceeds(fich('op1', 'fin_comida')));
await t('operario: salida', assertSucceeds(fich('op1', 'salida')));
await t('operario: no puede modificar', assertFails(updateDoc(doc(db('op1'), `usuarios/op1/fichajes/${hoy}_entrada`), { tipo: 'salida' })));
await t('operario: no puede borrar', assertFails(deleteDoc(doc(db('op1'), `usuarios/op1/fichajes/${hoy}_entrada`))));
await t('operario: hora del móvil en ts se rechaza', assertFails(setDoc(doc(db('op2'), `usuarios/op2/fichajes/${hoy}_entrada`), { ...f('entrada'), ts: Timestamp.fromDate(new Date(2020, 1, 1)) })));
await t('op2: entrada y salida sin comida', assertSucceeds(fich('op2', 'entrada').then(() => fich('op2', 'salida'))));
await t('operario lee lo suyo', assertSucceeds(getDocs(query(collection(db('op1'), 'usuarios/op1/fichajes'), where('fecha', '>=', hoy)))));
await t('operario no lee a otro', assertFails(getDocs(collection(db('op1'), 'usuarios/op2/fichajes'))));
await t('operario no lista usuarios', assertFails(getDocs(collection(db('op1'), 'usuarios'))));
await t('resp obra lee fichajes de obra', assertSucceeds(getDocs(query(collection(db('respObra'), 'usuarios/op1/fichajes'), where('fecha', '==', hoy)))));
await t('resp obra NO lee producción', assertFails(getDocs(collection(db('respObra'), 'usuarios/op2/fichajes'))));
await t('resp lista su equipo', assertSucceeds(getDocs(query(collection(db('respObra'), 'usuarios'), where('equipo', '==', 'obra')))));
await t('resp NO lista todos', assertFails(getDocs(collection(db('respObra'), 'usuarios'))));
await t('admin lista todos', assertSucceeds(getDocs(collection(db('admin'), 'usuarios'))));
await t('resp NO da altas', assertFails(setDoc(doc(db('respObra'), 'usuarios/nuevo'), { rol: 'operario' })));
await t('admin da altas', assertSucceeds(setDoc(doc(db('admin'), 'usuarios/nuevo'), { rol: 'operario', equipo: 'obra', activo: true, nombre: 'N' })));
const corr = (u, extra = {}) => ({ fecha: hoy, tipo: 'entrada', accion: 'fijar', hora: Timestamp.fromDate(new Date()), motivo: 'Olvido', autor: u, autorNombre: u, creado: serverTimestamp(), ...extra });
await t('resp corrige a su equipo', assertSucceeds(addDoc(collection(db('respObra'), 'usuarios/op1/correcciones'), corr('respObra'))));
await t('resp NO corrige otro equipo', assertFails(addDoc(collection(db('respObra'), 'usuarios/op2/correcciones'), corr('respObra'))));
await t('operario NO se corrige', assertFails(addDoc(collection(db('op1'), 'usuarios/op1/correcciones'), corr('op1'))));
await t('corrección sin motivo se rechaza', assertFails(addDoc(collection(db('respObra'), 'usuarios/op1/correcciones'), corr('respObra', { motivo: '' }))));
await t('anular sin hora', assertSucceeds(addDoc(collection(db('admin'), 'usuarios/op2/correcciones'), corr('admin', { accion: 'anular', hora: null, tipo: 'salida' }))));
await t('operario lee sus correcciones', assertSucceeds(getDocs(query(collection(db('op1'), 'usuarios/op1/correcciones'), where('fecha', '>=', hoy)))));
const jor = (u, extra = {}) => ({ uid: 'op1', fecha: hoy, estado: 'validada', validadoPor: u, validadoPorNombre: u, validadoEn: serverTimestamp(), ...extra });
await t('resp valida jornada', assertSucceeds(setDoc(doc(db('respObra'), `usuarios/op1/jornadas/${hoy}`), jor('respObra'))));
await t('operario NO valida', assertFails(setDoc(doc(db('op1'), `usuarios/op1/jornadas/${hoy}`), jor('op1'))));
await t('resp marca ausencia', assertSucceeds(setDoc(doc(db('respObra'), `usuarios/op1/jornadas/2026-12-07`), jor('respObra', { estado: 'ausencia', motivo: 'Vacaciones' }))));
await t('lee cuadrante inexistente', assertSucceeds(getDoc(doc(db('op1'), 'cuadrantes/2026-11-30_op1'))));
await t('resp guarda cuadrante de su equipo', assertSucceeds(setDoc(doc(db('respObra'), 'cuadrantes/2026-11-30_op1'), { uid: 'op1', semana: '2026-11-30', dias: {} })));
await t('resp NO guarda cuadrante de otro equipo', assertFails(setDoc(doc(db('respObra'), 'cuadrantes/2026-11-30_op2'), { uid: 'op2', semana: '2026-11-30', dias: {} })));
await t('operario lee su cuadrante', assertSucceeds(getDoc(doc(db('op1'), 'cuadrantes/2026-11-30_op1'))));
await t('operario lee cuadrante de un compañero', assertSucceeds(getDoc(doc(db('op1'), 'cuadrantes/2026-11-30_op2'))));
await t('operario lista el cuadrante de la semana', assertSucceeds(getDocs(query(collection(db('op1'), 'cuadrantes'), where('semana', '==', '2026-11-30')))));
await t('sin sesión NO lee cuadrante', assertFails(getDoc(doc(env.unauthenticatedContext().firestore(), 'cuadrantes/2026-11-30_op1'))));
await t('operario NO edita cuadrante', assertFails(setDoc(doc(db('op1'), 'cuadrantes/2026-11-30_op1'), { uid: 'op1', dias: {} })));
await t('admin guarda listas', assertSucceeds(setDoc(doc(db('admin'), 'catalogos/puestos'), { items: ['A'] })));
await t('operario lee listas', assertSucceeds(getDoc(doc(db('op1'), 'catalogos/puestos'))));
await t('resp NO edita listas', assertFails(setDoc(doc(db('respObra'), 'catalogos/puestos'), { items: [] })));
console.log(`\n${ok} correctas, ${ko} fallidas`);
await env.cleanup();
process.exit(ko ? 1 : 0);

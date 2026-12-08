# TESPA · Control horario: puesta en marcha

App web que cada operario instala en su móvil. Ficha solo entrada y salida (la jornada puede pasar de medianoche), con la hora del servidor y la ubicación GPS. Jornada de referencia: 9 h, comida incluida. Muestra las horas de la jornada, de la semana, las horas extra (más de 45 h semanales, solo responsables y administradores), el cuadrante y el historial de 31 días.

## Qué tienes que hacer tú (unos 15 minutos)

Todo es gratis y se hace con tu cuenta de Google en https://console.firebase.google.com

1. **Crear el proyecto.** "Crear un proyecto" con el nombre `tespa-control-horario`. Puedes desactivar Google Analytics.
2. **Activar el acceso con correo.** Menú Compilación > Authentication > Comenzar > Correo electrónico/contraseña > Habilitar > Guardar.
3. **Crear la base de datos.** Compilación > Firestore Database > Crear base de datos. Ubicación `europe-southwest1 (Madrid)`. Modo **producción**.
4. **Poner las reglas de seguridad.** En Firestore Database > pestaña Reglas, borra lo que hay, pega el contenido de `firestore.rules` y pulsa Publicar.
5. **Registrar la app web.** Rueda dentada > Configuración del proyecto > Tus apps > icono `</>`. Nombre: `TESPA Fichajes`. Copia el bloque `firebaseConfig` y envíamelo (no es secreto).
6. **Crear los primeros usuarios** (en el paso 3 del plan esto se hará desde el panel):
   - Authentication > Usuarios > Agregar usuario: correo y contraseña. Copia su **UID**.
   - Firestore Database > Iniciar colección `usuarios` > ID del documento = el UID. Campos:
     - `nombre` (string): nombre y apellidos
     - `rol` (string): `operario`, `responsable` o `admin`
     - `equipo` (string): `obra` o `produccion`
     - `activo` (boolean): `true`
   - Empieza por ti (rol `admin`) y un operario de prueba.

## Qué hago yo después

- Pongo tu configuración en `firebase-config.js`.
- Publico la app en una dirección web gratuita con HTTPS (necesaria para el GPS) y añado ese dominio en Authentication > Configuración > Dominios autorizados.
- Te paso el enlace para probarla.

## Instalar en el móvil

- **Android (Chrome):** abrir el enlace > menú ⋮ > "Instalar aplicación" o "Añadir a pantalla de inicio".
- **iPhone (Safari):** abrir el enlace > botón Compartir > "Añadir a pantalla de inicio".
- La primera vez que fiche, el móvil pedirá permiso de ubicación: hay que aceptarlo.

## Antes de usarla con los operarios

- Informa por escrito a cada operario de que la app registra su ubicación **solo en el momento de fichar**, para qué se usa y cuánto tiempo se guarda (4 años). Tu gestoría puede darte el texto.

## Archivos

| Archivo | Para qué sirve |
| --- | --- |
| `index.html`, `styles.css`, `app.js` | La app del operario |
| `calculos.js` | Cálculo de horas, comida, horas extra e incidencias |
| `firebase-config.js` | Datos de tu proyecto de Firebase (pendiente) |
| `firestore.rules` | Reglas de seguridad: nadie borra ni modifica fichajes |
| `manifest.webmanifest`, `sw.js`, `icons/` | Instalación en el móvil con el logo de TESPA |
| `pruebas/` | Pruebas de los cálculos (`node --test pruebas/calculos.test.mjs`) |

## Cómo se guardan los datos

- `usuarios/{uid}`: ficha del trabajador.
- `usuarios/{uid}/fichajes/{id}`: cada fichaje con `tipo`, `ts` (hora del servidor), `tsDispositivo`, `fecha`, `geo` {lat, lng, precision}, `geoError`, `origen`.
- `cuadrantes/{lunes}_{uid}`: cuadrante semanal con `dias` { 'AAAA-MM-DD': {responsable, puesto, trabajo, observaciones} }.
- Las correcciones del responsable (paso 3) irán en una colección aparte y nunca modificarán el fichaje original.

## Copia de seguridad diaria en Google Drive (paso 4)

Una sola vez, desde el ordenador y con la misma cuenta de Google de Firebase:

1. Abre https://script.google.com y pulsa **Nuevo proyecto**. Ponle de nombre `TESPA copia de seguridad`.
2. Borra el contenido de `Código.gs` y pega el de `copia-seguridad/Codigo.gs`.
3. Rueda dentada **Configuración del proyecto** > marca **Mostrar el archivo de manifiesto "appsscript.json"**. Vuelve al editor, abre `appsscript.json` y sustituye su contenido por el de `copia-seguridad/appsscript.json`.
4. Arriba, en el desplegable de funciones, elige **instalar** y pulsa **Ejecutar**. Acepta los permisos (Google avisará de que la app no está verificada: es tu propio script; pulsa "Configuración avanzada" > "Ir a…").
5. Listo: en tu Drive aparece la hoja **TESPA - Copia de seguridad fichajes** y cada noche a las 3:00 se añade el día anterior.

Para copiar días anteriores, ejecuta `copiarRango('2026-12-01', '2026-12-31')` desde el editor.

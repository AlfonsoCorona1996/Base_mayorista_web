# FIX 25A · Última etapa del arranque administrativo

Sobre #83. El objetivo es acotar dónde se interrumpe un arranque. El mensaje de Safari no identifica el motivo y este registro tampoco permite inferir por sí solo una falta de memoria.

## Consulta

Abrir directamente /main o una ruta /main/... en una versión con este cambio. Al volver a cargar en la misma pestaña, consultar en la consola del navegador antes de otra recarga.

```js
window.bmBoot?.report()
```

- current y previous contienen la primera marca de cada etapa en milisegundos desde el inicio del documento correspondiente. Comparar los valores, no el orden de las claves. Las tres cargas de Inicio son paralelas.
- navigation describe cómo entró el documento actual según el navegador. Un reload también puede ser manual.
- stored indica si se pudo guardar la última marca. Sin acceso a sessionStorage se sigue midiendo en memoria. La clave bm.boot.v1 contiene solo el intento actual. El anterior vive en memoria tras recuperarse. No se envía el registro por red. No incluye rutas, usuarios, datos comerciales, cuerpos de error ni tokens.
- previousOutcome resume el intento anterior. unknown indica falta de registro válido. incomplete significa que no se observó una marca final. left indica que se recibió pagehide antes de terminar, incluso al entrar en la caché de navegación. retry identifica el botón de reintento durante la espera. Tras un error terminal se conserva ese error. ready marca el fin de las promesas iniciales de Inicio o el fin de navegación en otras vistas. No mide el primer fotograma útil ni garantiza que los datos vengan del servidor.
- Solo se registra la primera carga del documento administrativo. Una pestaña duplicada puede heredar una copia del almacenamiento. Si iOS descarta la sesión, si la página falla antes de ejecutar el primer script o si no se recibe pagehide, la evidencia puede faltar o ser ambigua.

## Interpretación

| Última evidencia | Qué comprobar |
|---|---|
| html sin main | Descarga, evaluación de módulos, estilos, red y service worker |
| main sin angular | Inicialización de Angular y proveedores |
| guard sin allowed o redirect | Estado de acceso. session, session_ok y session_error acotan la solicitud de sesión si fue necesaria |
| navigation y dashboard | Revisar cuáles de orders, customers y routes terminaron y cuál quedó pendiente |
| bootstrap_error, navigation_error o data_error | Fallo manejado de inicio, navegación o carga de datos |
| slow, hidden, visible, js_error, script_error y rejection | Señales auxiliares. slow es un temporizador de ocho segundos desde el script y puede retrasarse si el hilo está ocupado |

## Validación local

Chromium 133 a 390 × 844, sin service worker, autenticación y API simuladas, Firestore Emulator 1.19.8 con 50 pedidos, 180 clientas y una ruta. Se simuló una espera de acceso de 17 segundos. Para la segunda interrupción se pausó el emulador de datos. Se usó Page.crash en una pestaña desechable del laboratorio y Page.reload sobre el mismo destino de depuración.

| Caso | Resultado del intento anterior |
|---|---|
| Recargar después de completar Inicio | ready |
| Recargar manualmente durante la espera de acceso | left |
| Pulsar Reintentar con aviso de demora | slow a 8008 ms y retry a 8517 ms |
| Interrumpir durante el acceso | incomplete con guard a 105 ms |
| Interrumpir con las consultas pendientes | incomplete con dashboard a 248 ms y sin finalización de las tres cargas |

Los milisegundos señalan el inicio de la última etapa observada, no el instante del fallo. Una primera prueba con recarga de Playwright falló al encontrar la pestaña caída. Otra con interceptación de solicitudes se detuvo sin resultado. Los dos casos recuperados utilizaron recarga directa por CDP. Las pruebas controladas no reproducen la causa del reinicio en iPhone.

Pasaron 680 pruebas de Angular y ocho de Node, incluidas cinco del registro. Compilación correcta con avisos de CommonJS, paquete inicial de 812.96 kB frente a 800 kB y estilos de detalle de 110.95 kB frente a 96 kB. El script inicial también añade HTML. Medir su costo junto con las escrituras locales en FIX 25B.

```sh
node --test scripts/boot-trace.test.mjs scripts/boot-cache.test.mjs scripts/dashboard-index.test.mjs
npm test -- --watch=false --browsers=ChromeHeadless --progress=false
npm run build
```

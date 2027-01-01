# FIX 20 · Verificación de pedidos en Inicio

## Resultado

La consulta de Inicio antes cambiaba a una escucha de todo el historial si el conteo fallaba, tardaba ocho segundos o difería de la consulta filtrada. En un arranque sin red también abría esa escucha. El cambio se limita al servicio de Inicio. Si el usuario ya tenía abierta una escucha completa en Pedidos, Inicio sigue reutilizándola. El listado, las finanzas, la bitácora y las escrituras no se han modificado.

El panel espera la primera respuesta del servidor con los pedidos no cerrados. La compara con el total de pedidos del negocio menos los cerrados. Si falla la verificación se ocultan los indicadores y las alertas, y se permite reintentar en la misma página. La pausa evita presentar ausencia de datos como ventas o saldos en cero. La escucha inicial puede haber recibido documentos antes de cancelarse, por lo que tampoco se debe interpretar la pausa como cero lecturas.

Las agregaciones y la lectura de pedidos son independientes. Si una venta cambia el resultado entre consultas se repiten los dos conteos una sola vez, dentro del plazo original. Si todavía faltan registros, es posible que existan pedidos sin el campo status que la consulta filtrada omite. Para ese caso elegí un límite conservador de 300 pedidos históricos totales por ámbito consultado. La comprobación pide como máximo 301 documentos para detectar crecimiento concurrente. Se descarta cualquier respuesta truncada. El límite no aplica a la consulta habitual de pedidos no cerrados ni al listado de Pedidos.

Con más de 300 registros y una discrepancia persistente los indicadores quedan en pausa, incluso después de reintentar. Antes de publicar hay que comprobar cobertura real. No se propone cambiar estados antiguos ni ignorar pedidos sin estado.

## Prueba con Firestore Emulator

Se usaron dos builds locales de Angular, uno de la rama de la PR 78 y otro de FIX 20, con acceso simulado, Firestore Emulator 1.19.8, Chromium a 390 × 844 y caché inicialmente vacía. Se registraron 2,000 pedidos ficticios, 1,600 cerrados y 400 no cerrados. Los conteos se interrumpieron mediante un 403 simulado o una demora de 9.6 segundos. Se observó el tamaño del primer snapshot del servidor con bmPerf. Los tamaños de las respuestas son documentos observados, no lecturas facturadas.

| Escenario | Antes | FIX 20 |
|---|---|---|
| Conteos normales | 400 pedidos | 400 pedidos |
| Conteo rechazado | 2,000 pedidos | Pausa, luego 400 al reintentar |
| Conteo demorado | 2,000 pedidos | Pausa, luego 400 al reintentar |

En ambos reintentos se conservó una sola navegación del documento. Se verificó el botón a 360, 390, 768, 1024 y 1440 píxeles de ancho. En la variante anterior una medida inicial tomó los indicadores de caché antes de recibir datos definitivos. La comparación se repitió esperando explícitamente el snapshot del servidor.

## Validación previa al despliegue

- firebase.json apunta a firestore.indexes.json. Hay una definición de colección orders con business_id ascendente y status ascendente. La declaración local no demuestra que exista y esté lista en el proyecto desplegado.
- Comprobar en el entorno destino el estado READY del índice, el permiso de lectura por negocio y las tres consultas de Inicio con las cuentas de prueba. El emulador no certifica la disponibilidad del índice remoto ni los permisos reales.
- Comparar total menos cerrados contra pedidos con estado distinto de closed en cada ámbito sin escrituras simultáneas. Investigar diferencias persistentes antes de publicar.
- Confirmar en Safari físico que los indicadores se recuperan al reintentar tras una pérdida de red. Medir también la navegación de Pedidos a Inicio con la escucha compartida. No se ha determinado el origen del reinicio de Safari.

En dos pruebas de frontera se agregó un pedido ficticio sin status. Con 299 pedidos más ese registro, Inicio verificó los 300 documentos. Con 300 más ese registro, se pausaron los indicadores sin abrir la escucha de respaldo. Las pruebas unitarias también cubren una actualización que cruza el límite, una venta concurrente, cancelación y respuestas tardías.

Ejecutar `node --test scripts/dashboard-index.test.mjs` para revisar la declaración local del índice y `npm test -- --watch=false --browsers=ChromeHeadless` para la suite de Angular.

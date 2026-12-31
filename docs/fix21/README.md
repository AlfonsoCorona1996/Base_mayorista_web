# FIX 21 · Consultas activas al salir de una pantalla

Sobre #79. Devoluciones y embarques usaban servicios globales con una sola escucha por colección. Ninguna pantalla la soltaba al salir. No se encontró una escucha nueva por cada recorrido. El problema comprobado era conservar ambas cuando ya no había consumidores.

Cada vista registra su DestroyRef. Tras cinco segundos sin vistas se cancela la consulta y se vacían las filas locales. El plazo permite navegar entre lista y detalle sin volver a leer toda la colección. Una vista destruida durante una carga asíncrona ya no puede iniciar la escucha. Al solicitarla con una sesión distinta se descartan los datos anteriores. Tras un error terminal se permite volver a iniciar la consulta en la siguiente llamada a watch.

El plazo es una decisión provisional. Volver después del cierre puede aumentar las lecturas y mostrar la lista vacía mientras llega el primer resultado. Una pestaña oculta con la vista todavía montada sigue suscrita. No se cambió el ciclo de pedidos, el almacenamiento persistente ni el diseño.

## Comparación en laboratorio

Chromium 133, 390 × 844, sin service worker, Firestore local, permisos y API simulados, 180 clientas y 500 pedidos sintéticos. Recorrer Pedidos, detalle, Inventario, Administración e Inicio doce veces. Observar en Listen/channel los addTarget de returns y shipments y correlacionar sus identificadores con removeTarget. Esperar seis segundos en Inicio y volver al detalle.

| Observación | FIX 20 | FIX 21 |
|---|---:|---:|
| Aperturas de estas dos consultas durante los 12 recorridos | 2 | 2 |
| Consultas de las dos aún activas en Inicio tras la espera | 2 | 0 |
| Activas al reabrir el pedido | 2 | 2 |
| Heap JS en KiB tras GC en la vuelta 12, antes de la espera | 16 311 | 16 410 |
| Nodos informados por CDP en ese punto | 1 164 | 1 438 |
| Elementos en el documento en ese punto | 365 | 365 |

Una corrida por variante con otras pruebas concurrentes. La diferencia de nodos merece revisar referencias retenidas mediante perfiles de memoria. Estos resultados no demuestran una reducción de memoria ni explican el reinicio de Safari.

Con dos pestañas del mismo pedido en la versión intermedia y con pedidos diferentes de 60 artículos en la versión final se simuló cinco veces ocultar y mostrar el documento y recuperar el foco. Se conservó el modal de agregar producto sin recargar. Al regresar a Inicio no hubo desbordamiento horizontal del documento en 360, 390, 768, 1024 y 1440 px. Falta validar cambios simultáneos, suspensión real de iOS, teclado, fotos reales y retorno de WhatsApp.

## Control con imágenes y registros

Se añadieron 200 devoluciones y 200 embarques ficticios, 600 fichas sintéticas y 60 artículos en el detalle. Tras tres recorridos, una implementación intermedia retenía 14 672 nodos antes del vencimiento. Se separó la referencia al componente de los callbacks de la consulta y del temporizador. La versión final registró 1 438 nodos en ese punto frente a 1 136 del FIX 20. Las dos versiones finales de la comparación solicitaron 28 recursos de imagen locales con el mismo JPEG de prueba. Tras reposo y dos recolecciones, el heap de JavaScript fue de 16 545 KiB en FIX 20 y 16 259 KiB en FIX 21. Esto no mide la memoria total de imágenes ni la de WebKit.

## Verificación

- 670 pruebas Angular, incluidas cinco de ciclo de vida en view-listener.spec.ts.
- Tres pruebas de Node para la precarga y el índice de Inicio.
- Tres pruebas de ciclo de pedido con Firestore local y confirmación de artículos simulada.
- Antes de integrar, comparar la frecuencia de reaperturas y lecturas al alternar pantallas con pausas superiores a cinco segundos. Medir por separado la escucha completa de pedidos que Inicio puede heredar del listado.
- Compilación completada con avisos de CommonJS, paquete inicial de 812.60 kB frente a 800 kB y CSS de detalle de 127.66 kB frente a 96 kB.

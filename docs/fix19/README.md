# Base Mayorista · Revisión de regresiones al 25 de diciembre de 2026

## Decisión

Validar la candidata de la aplicación antes de añadir más funciones al buscador. FIX 19 parte de #74. No incorpora el adaptador del emulador ni requiere fichas privadas. Esta revisión no publicó cambios ni modificó pedidos.

La referencia de main en GitHub fue 2237c61839c000aca691881c4bc403f28a4dd4f8. La rama de #74 tenía siete commits adicionales y ninguno pendiente de main. Esto no identifica por sí solo la revisión servida por Cloudflare. #68 integra los cambios de #59 a #67. Evitar aplicar los mismos cambios dos veces. Las ramas #69 a #74 se encadenan sobre #68.

| Reporte original | Trabajo preparado | Falta para aceptar |
|---|---|---|
| Skeleton de unos 30 s, recarga de Safari y otra espera de 15 a 20 s | Instrumentación, consultas de Inicio, menos precarga, aviso de demora y reintento | Reproducir en iPhone real y distinguir descarga, autenticación, datos y cierre del proceso |
| Varias pestañas paralizan la operación | Caché compartida, conservación de la conexión y protección de respuestas antiguas | Abrir dos pedidos distintos, alternar con WhatsApp, suspender iOS y comprobar edición, actualización y consumo de memoria |
| Agregar producto se corta | Cambios de altura del editor y modal, teclado, rotación, fotos y carga bajo demanda | Verificar Safari, zoom de texto, teclado abierto y barra inferior. Confirmar que se alcanza el último campo y ambos botones |
| Recibir mercancía vuelve tras entregar | Bloqueo con evidencia de entrega, aviso de cierre, explicación de pendientes y acción de cierre elegible | Probar de proveedor a entrega con API de artículos, permisos, inventario y cobro reales de pruebas |
| Bitácora | Agrupación, artículos, filtros, paginación y barra de acciones fuera del historial | La búsqueda textual se limita a las páginas cargadas. Verificar eventos antiguos, permisos y etiquetas sin reconstruir datos ausentes |
| Buscar productos antiguos | #74 ofrece filtros locales hasta 12,000 fichas. #75 a #77 ensayan la consulta histórica con backend #89 a #93 | Validar cobertura del catálogo real, sincronización, seguridad y costos. El laboratorio no es un servicio para producción |

## Qué cambia en el arranque

- Firebase Storage queda fuera de la entrada principal. Las funciones de carga de evidencias e imágenes importan el módulo cuando lo necesitan.
- Al ejecutar `npm run build`, el manifiesto del service worker conserva la entrada, acceso, portada, layout, Inicio, lista y detalle de pedidos y sus dependencias estáticas. Los demás módulos se almacenan al pedirlos. Una pantalla secundaria nunca visitada puede requerir conexión para abrirse. Publicar solo dist/admin-web/browser. El comando directo ng build no ejecuta este ajuste posterior.
- Un aviso permite esperar o reintentar a partir de ocho segundos. Si falla la navegación, se muestra de inmediato. La acción manual vuelve a la URL original. No hay temporizador de recarga ni borrado de caché.
- El GET de sesión tiene un límite de 12 s que incluye token y reintentos HTTP. La inicialización previa de Firebase Auth y otras consultas no están incluidas. Una respuesta invalidada no repuebla la caché de sesión ni borra una consulta más nueva.
- La prueba simulada con guard de 10.5 s mostró el aviso a los 8.04 s y continuó sin intervención. Se forzó un error y se comprobó la recuperación a la página original. Se revisó el botón a anchos de 360, 390, 768, 1024, 1440 y en horizontal a 844 × 320.

## Orden de validación antes de publicar

1. Comprobar revisión desplegada, comando de build, service worker anterior y nuevo, índice de orders por business_id y status, y reglas del entorno de prueba. En dashboard-orders.ts, un error, diferencia de cobertura o demora de ocho segundos puede abrir una consulta del historial completo. Medir con muchos pedidos cerrados y sin conexión estable. No suprimir el control de cobertura sin resolver cómo contar pedidos sin estado.
2. Medir en Safari del iPhone afectado con caché fría, caliente y dos pestañas. Con ?perf=1 revisar bmPerf.print(), tiempos de sesión y primer snapshot, cantidad de pedidos y actividad de red. Si el proceso se reinicia, la telemetría en memoria se pierde. Registrar la traza desde el dispositivo y contrastarla con el servidor, sin adjuntar tokens, nombres ni datos de clientas.
3. Repetir entrega parcial y completa, anticipo, pago posterior, conciliación, devolución tras cierre y cierre simultáneo con pedidos de prueba. Exigir una sola afectación de inventario y de saldo. La devolución no debe reabrir el pedido ni modificar un corte cerrado.
4. Validar que el modal conserve sus controles con teclado y giro, y que el historial muestre el evento correcto. Verificar subida de imágenes, navegación a módulos aún no visitados y cambio de versión con una venta abierta. Conservar el despliegue y los archivos anteriores para poder regresar sin borrar datos de trabajo.

## Mediciones y límites

Las cifras de búsqueda de FIX 18 no miden la carga de la página. En la prueba inicial con 12,021 fichas sintéticas, la búsqueda de Abrigo pasó de 39.6 s a 0.85 s. Con dos pestañas ralentizadas el prototipo anterior a 18G llegó a mostrar solo las últimas 100 fichas. En 18G el servidor local agrupó la verificación de los documentos, con 370 a 404 ms en las primeras búsquedas y 400 búsquedas alternadas sin recargas. La consulta real requiere un backend autenticado y datos representativos.

En #68, con 500 pedidos simulados, el primer indicador en frío pasó de 1412 a 612 ms frente a main. La primera tarjeta de la lista de pedidos pasó de 61 a 86 ms y el detalle inmediato de 126 a 167 ms. Conviene repetir esas dos mediciones en la versión integrada. No mezclar esos datos con la comparación de FIX 19.

La compilación normal de FIX 19 funciona con advertencias. El paquete inicial ocupa 812.60 kB frente a un presupuesto de 800 kB. El CSS de detalle del pedido ocupa 127.66 kB frente al aviso de 96 kB y queda cerca del máximo de 128 kB. No se ajustaron esos presupuestos. El manifiesto normal conserva 48 JS en precarga y difiere 55. La compilación del laboratorio añade módulos de simulación y por ello los conteos varían.

En una instalación limpia con el service worker activo se verificó el contenido completo del grupo app en Cache Storage. En el laboratorio pasó de 102 a 49 archivos JavaScript. Ambas variantes volvieron a abrir la estructura de Inicio sin red con una sesión simulada. Esto no garantiza acceso sin conexión a datos, fuentes ni autenticación. La estimación de volumen de JavaScript en precarga es de 6.31 a 3.13 MB sin comprimir. No equivale a la transferencia inicial, porque el navegador puede reutilizar archivos.

En las pruebas de tiempos se bloqueó el service worker en ambas versiones para aislar la primera navegación. Se usó Chromium 133 a 390 × 844, perfil nuevo por apertura, 50 pedidos con 80 % cerrados y 180 clientas ficticias, sesión y servicios externos simulados. En cada serie se alternaron cinco aperturas por versión y perfil. El perfil limitado aplica cuatro veces menos CPU, 75 ms de latencia y 750 kB/s de descarga. El indicador use es el tiempo hasta la primera tarjeta de Inicio, en ms. clear incluye la retirada del esqueleto. Los archivos JSONL identifican #74 con i = 0 y FIX 19 con i = 1.

| Mediana hasta la primera tarjeta | #74 | FIX 19 |
|---|---:|---:|
| Normal con otras pruebas | 538 ms | 532 ms |
| Limitado con otras pruebas | 5021 ms | 5291 ms |
| Normal aislado | 657 ms | 599 ms |
| Limitado aislado | 5946 ms | 4167 ms |

La primera serie coincidió parcialmente con otras pruebas. La segunda corrió por separado y en orden alternado inverso. Hay variación suficiente para no prometer una mejora porcentual en producción. El JavaScript transferido hasta la medición bajó de 324,169 a 317,203 bytes en el laboratorio. El fallo nativo de Safari no se reprodujo.

Se aprobaron 661 pruebas de Angular, dos pruebas del manifiesto y tres pruebas aisladas del emulador de pedidos. Estas últimas simulan el artículo confirmado por la API de Node y cubren paginación con fechas idénticas y dos ciclos con anticipos de 100 y 300. Las pruebas no sustituyen la validación de permisos y del flujo real.

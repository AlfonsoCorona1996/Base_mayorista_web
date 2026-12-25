# 18F · Resultados locales

Se mantiene la implementación de la PR 75. La alternativa de una consulta por página queda en batch.patch para experimentación. No se aplica al compilar la app.

Sesión de Chromium Headless 133 a 390 × 844 con 12,021 fichas ficticias, Firebase Emulator 1.19.8, usuario y API de tablero simulados. Una corrida por escenario, con contextos nuevos y el mismo emulador. Se alternó el orden de los builds. Las pestañas compartieron caché dentro de cada contexto.

| Pestañas | Versión | Inicio más lento (ms) | Mediana de Abrigo (ms) | Máximo de Abrigo (ms) | POST Listen | Heap JS final total (MiB) |
|---:|---|---:|---:|---:|---:|---:|
| 1 | 18E | 851 | 417 | 536 | 69 | 12.7 |
| 1 | Lote | 540 | 2062 | 2228 | 21 | 12.5 |
| 2 | 18E | 739 | 652.5 | 1412 | 146 | 25.2 |
| 2 | Lote | 877 | 2278 | 2631 | 18 | 24.7 |
| 4 | 18E | 1141 | 1526 | 2725 | 188 | 47.2 |
| 4 | Lote | 1221 | 2202.5 | 2373 | 19 | 48.9 |

Cuatro consultas de Abrigo por pestaña, intercaladas con tres de MK00381. Cada búsqueda hizo una solicitud al índice por pestaña. Los POST incluyen las siete búsquedas y cualquier otra actividad del canal durante ese periodo. En cuatro pestañas el lote bajó el máximo observado y redujo 90% esos POST, pero subió 44% la mediana. No se puede inferir el costo de Firestore a partir de esos POST.

Solo una pestaña por contexto envió POST a Listen. Con cuatro pestañas en 18E esa pestaña encontró el primer Abrigo en 793 ms y las otras tres tardaron entre 2721 y 2725 ms. Conviene aislar el tiempo de propagación entre pestañas antes de cambiar el manejo de caché. En estas pruebas cortas no se observaron recargas espontáneas. No permiten descartar presión de memoria en Safari ni estimar la demora real de autenticación.

## Continuidad

- Al interrumpir solo el índice en una de dos pestañas, 18E mostró el respaldo en 814 ms. Después de restablecer el índice, encontró MK00381 en 220 ms y la otra pestaña en 194 ms.
- Cerrar la pestaña con tráfico Listen en 18E y buscar MK00381 en la superviviente tomó 2373 ms. La superviviente emitió dos POST.
- La variante agrupada superó la navegación de dos páginas sin repetidos, regreso, filtro por 2023, selección de la ficha histórica y recuperación de 503. No hubo desbordes horizontales detectados en los controles inspeccionados a 360, 390, 768, 1024 y 1440 píxeles de ancho. La simulación de escritura rápida de tres términos envió solo el último.
- La compilación de la variante agrupada terminó con advertencias, incluidas la descarga inicial de 834.75 kB y la hoja de pedidos de 127.66 kB. La suite aislada completó 666 pruebas. El primer intento simultáneo con dos compilaciones perdió conexión con Chromium.

## Índice local

En 120 peticiones repetidas y 120 mixtas, el percentil 95 fue de 10.37 y 11.88 ms respectivamente. El proceso Python compartido por servidor y cliente usó 313 y 385 ms de CPU por serie y alcanzó 26.6 MiB de memoria residente. No se midió el servidor del negocio.

## Dos pestañas con red lenta y CPU limitada

En las dos corridas de 18E apareció el aviso de respaldo en lugar de resultados históricos completos. En la repetición instrumentada, Abrigo mostró fichas recientes a los 7143 ms. La primera tarjeta del tablero tardó 4533 y 5272 ms. La activación del respaldo se considera fallo de la prueba, aunque se pueda seguir buscando entre las últimas 100 fichas. El límite del historial es de cinco segundos y la lectura de respaldo tiene su propio tiempo de espera. Queda pendiente separar el tiempo de red, la espera de Firestore y la coordinación entre pestañas.

La variante por lote completó ambas corridas sin respaldo. La primera búsqueda tardó entre 3122 y 4387 ms. Es una opción para investigar en condiciones lentas, con regresiones en las medianas de red normal. Dos corridas locales no bastan para seleccionar automáticamente una estrategia. Repetir con la opción --slow-only de compare.cjs.

# FIX 18G · Búsqueda con pestañas simultáneas

Usar la configuración de laboratorio de 18F, sin aplicar batch.patch. Servir 18E en 9200 y 18G en 9201. Usar el adaptador de la PR 93 del backend para ambas versiones y las 12,021 fichas ficticias del emulador demo-bm. Ver scripts/lab_bm_history/BATCH.md. No habilitar en producción.

```sh
node scripts/lab-bm-18f/compare.cjs --candidate-only
node scripts/lab-bm-18f/compare.cjs --candidate-only --slow-only
node scripts/lab-bm-18g/soak.cjs 200
```

Sin --candidate-only la comparación también ejecuta 18E, que puede fallar en el perfil lento. La versión 1 de comparacion.jsonl es 18G. La prueba de memoria alterna un producto histórico y una página con 20 fichas. Comprueba navegación, errores, cantidad de solicitudes, cierre de la pestaña con tráfico Listen y búsqueda en la superviviente.

## Observaciones

En una repetición de 18E con dos pestañas lentas, la respuesta del índice terminó a los 273 y 314 ms desde el inicio de la escritura. La pestaña que terminó primero la consulta al índice acabó mostrando el respaldo de 100 fichas a los 8995 ms. La otra mostró el historial completo a los 1745 ms. El mayor retraso observado ocurre después del índice. Esta prueba no separa la coordinación de IndexedDB de la espera de red de Firestore.

18G pide include=docs. El adaptador hace una lectura batchGet por nombres, omite fichas inválidas y conserva los identificadores de referencia. El navegador ordena según el índice y vuelve a comprobar negocio y validación. La caché general de la aplicación y el plazo de cinco segundos no cambiaron. El adaptador 18E original no admite este parámetro. Actualizar primero el laboratorio del backend.

| Pestañas | Mediana previa de Abrigo en 18F con 18E (ms) | Mediana de 18G (ms) | Máximo de 18G (ms) |
|---|---:|---:|---:|
| 1 | 417 | 230.5 | 247 |
| 2 | 652.5 | 223.5 | 262 |
| 4 | 1526 | 238.5 | 279 |

Son corridas separadas en Chromium móvil simulado. Cuatro búsquedas de Abrigo por pestaña en la red local. El perfil lento de dos pestañas se ejecutó dos veces con 75 ms de latencia, 750 kB/s de bajada y CPU cuatro veces más lenta. Las primeras búsquedas tardaron de 370 a 404 ms y el tablero mostró su primera tarjeta entre 3938 y 4522 ms. No se activó el respaldo durante el perfil lento. Un corte intencional del índice en el perfil normal activó el respaldo en 825 ms. Al volver el índice se encontró el SKU de 2023 en 199 ms.

En 200 búsquedas por pestaña, el heap JS combinado después de recolectar basura pasó de 24.83 MiB en el ciclo 10 a 25.48 MiB al final. No hubo recargas ni errores de página. Tras cerrar la pestaña con tráfico Listen, la superviviente mostró resultados a los 235 ms y se observó tráfico Listen a los 3634 ms desde el cierre. La prueba de memoria coincidió en parte con las pruebas unitarias. Es una prueba de repetición corta, no de uso durante horas.

Esto mide la consulta del historial, con sesión y API inicial simuladas. No se verificó Safari físico, autenticación real, el costo de documentos leídos ni el uso de memoria total del dispositivo. Cada pestaña conserva su propia solicitud. Antes de usar datos reales se necesita un servicio autenticado, proyección de campos permitidos y validación de la sincronización y del volumen real.

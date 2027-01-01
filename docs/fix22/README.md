# FIX 22 · Historial de pedidos al regresar a Inicio

Sobre #80. El panel anterior reutilizaba indefinidamente la escucha completa de Pedidos. Cada creación del panel también registraba un observador de calidad sin liberarlo. Firestore puede compartir el mismo destino de red entre observadores. El número de callbacks y el número de lecturas facturables son métricas distintas.

## Cambios y límites

- Al abrir Inicio directamente se conserva la consulta verificada de FIX 20. Si hay una escucha completa, Inicio la aprovecha para mostrar datos y espera cinco segundos antes de intentar el cambio.
- Se cancela el temporizador al salir. Si la vista sigue abierta se prepara la consulta local. La cobertura se valida con el servidor antes de liberar el historial. Solo Inicio y sus alertas usan la lista local.
- Se conserva la consulta completa si la verificación falla, si solo hay caché, si hay escrituras pendientes o si otro consumidor solicitó el historial. La comprobación se intenta una vez por carga. Si el historial falla, el reintento del panel usa la consulta local.
- Al salir se cancela la escucha de calidad. Volver al listado o detalle después del cambio vuelve a pedir el historial completo. El plazo de cinco segundos es provisional. Puede haber un pico de memoria durante la superposición y más lecturas al alternar pantallas lentamente. Medir estos costos antes de publicar.
- No hay migraciones, escrituras nuevas ni cambios visuales. Sigue pendiente limitar la consulta inicial del listado sin perder filtros, cálculos ni acceso a pedidos antiguos.

## Comparación en Chromium 133

Firestore local, cuentas y API simuladas, sin service worker, 390 × 844. Con 180 clientas y 500 pedidos sintéticos, 400 cerrados, recorrer doce veces Pedidos, detalle, Inventario, Administración e Inicio. Comparar los destinos addTarget y removeTarget de Listen/channel y el texto de las tarjetas antes y después de ocho segundos de reposo. Volver al detalle.

| Medición | #80 | FIX 22 |
|---|---:|---:|
| Pedidos cubiertos por la escucha en Inicio tras el reposo | 500 | 100 |
| Indicadores con el mismo texto al finalizar la espera | 5/5 | 5/5 |
| Heap JS tras recolección en reposo, KiB | 16 405 | 15 609 |
| Nodos en reposo según CDP | 1 438 | 1 438 |
| Destino de calidad activo al regresar al detalle | Sí | No |
| Consulta completa activa al regresar al detalle | Sí | Sí |

Una corrida comparativa con otras pruebas concurrentes. Los tamaños son del heap de JavaScript y no demuestran una mejora estable en iOS. Los resultados describen el alcance de la consulta activa, no las lecturas facturadas acumuladas. Otra comprobación con 2 000 pedidos mantuvo las cinco tarjetas, incluidos 400 pedidos por cobrar. Inicio no presentó desbordamiento horizontal del documento en 360, 390, 768, 1024 y 1440 px.

## Elementos fuera del documento

Al terminar en Inicio, ambas versiones conservaron árboles de Administración e Inventario. Un perfil de heap mostró referencias desde navigationTransitions.lastSuccessfulNavigation y previousNavigation a través de canDeactivateChecks. La inspección de nodos se habilita al final de cada corrida para evitar que el depurador retenga las vistas inspeccionadas.

Al añadir dos navegaciones, al listado y al detalle, en otra sesión con la inspección habilitada únicamente al final, los dos árboles anteriores se sustituyeron por Inicio y Pedidos. No se observó acumulación progresiva en esta prueba. No se cambió el enrutador. Las vistas recientes pueden ser pesadas y falta medir el proceso de Safari en iPhone físico.

## Pruebas y seguimiento

- 678 pruebas de Angular, incluidas ocho nuevas de relevo, cancelación, reintento, pérdida de red, escrituras y concurrencia.
- Tres pruebas Node de índice y precarga. Tres de ciclo de pedido en el emulador con confirmación de artículos simulada.
- Build de producción correcto al repetirlo tras una interrupción de Google Fonts. Persisten los avisos de CommonJS, paquete inicial de 812.60 kB frente a 800 kB y CSS de detalle de 127.66 kB frente a 96 kB.
- Probar con dos pestañas, cambios simultáneos y suspensión de iOS. Comparar los picos de memoria y el costo de volver a leer Pedidos con datos de prueba representativos antes de elegir el plazo definitivo.

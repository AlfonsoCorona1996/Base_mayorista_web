# 07 · Estrategia y trazabilidad inicial

[Plan maestro](README.md) · Casos diseñados, pendientes de ejecución · Datos ficticios

P0 bloquea el piloto. P1 requiere revisión y seguimiento. Los identificadores de esta matriz vinculan requisitos y casos dentro de BM 3.0.

| Requisito | Prioridad | Caso y estímulo | Resultado observable |
|---|---|---|---|
| R01 · Conservar pendientes | P0 | TC01 · Ejecutar el [ejemplo de tres sábanas](02-OPERACION.md) | Tras el primer cierre queda una en expediente y lista global. Tras el segundo, cero. Se conservan dos notas |
| R02 · Reserva exclusiva | P0 | TC02 · Dos empleadas asignan la última pieza en paralelo | Una sola asignación válida. La otra sesión explica el conflicto y permite actualizar |
| R03 · Aumento durante empaque | P0 | TC03 · Subir de una empacada a dos | La nueva se empaca o queda explícitamente fuera de la entrega como pendiente. Nunca se cobran dos por entregar una |
| R04 · Alta tardía trazable | P0 | TC04 · Convertir manual a inventario con nota, sin nota y cancelando | Se conserva el origen y existe una acción válida, sin doble reserva. Cancelar no produce movimientos |
| R05 · Cierre protegido | P0 | TC05 · Reenviar una edición antigua después de entregar y liquidar | Servidor rechaza escritura, nota intacta y sin botón de recibir mercancía |
| R06 · Pago único | P0 | TC06 · Interrumpir respuesta después de guardar pago y volver a intentar | Un solo movimiento. Anticipo aplicado una vez y saldo conciliado |
| R07 · Postventa | P0 | TC07 · Devolver en otro mes una pieza pagada | Ajuste en periodo actual, mes cerrado intacto, sin nueva demanda automática |
| R08 · Captura IA | P0 | TC08 · Reenviar el mismo evento y recibir otra solicitud legítima de la misma variante | Un registro por intención validada. Ambigüedad a revisión sin reservar |
| R09 · Búsqueda | P1 | TC09 · Localizar pendiente fuera de primera página y volver desde detalle | Resultado correcto con antigüedad original. Se conservan filtros y posición |
| R10 · Interacción móvil | P1 | TC10 · Retrasar carga secundaria, abrir menú y seleccionar otra clienta | Interacción disponible y ninguna respuesta tardía reemplaza la selección |
| R11 · Aislamiento | P0 | TC11 · Intentar usar una reserva de otro negocio o con rol de consulta | Operación rechazada sin alterar saldo, inventario ni entrega |
| R12 · Entrega conjunta | P1 | TC12 · Marcar esperar todo y recibir solo dos de tres | No se propone salida parcial automática. Se conserva seguimiento de reserva |
| R13 · Consolidación | P0 | TC13 · Incluir dos solicitudes de distintas fechas en una salida y rechazar una pieza al entregar | Cada cantidad conserva origen. Rechazo registrado, cobro conciliado y decisión explícita sobre reprogramación |
| R14 · Parcial de proveedor | P0 | TC14 · Pedir tres, confirmar dos. Alternar espera, agotado y cancelación | Una en seguimiento en los dos primeros casos, con motivo distinto. Cero abiertas solo tras resolver la última. Las dos confirmadas siguen su curso |
| R15 · Recepción física | P0 | TC15 · Confirmar tres, recibir dos, repetir comprobante y recibir una con otro comprobante | Ingresos de 2, 0 y 1. Reservas acumuladas 2, 2 y 3. Nada se puede empacar dos veces |
| R16 · Edición simultánea | P0 | TC16 · Dos sesiones modifican la cantidad del mismo artículo y guardan cajas distintas | Preservar ambas intenciones o mostrar conflicto recuperable. Nunca perder una caja silenciosamente |
| R17 · Recuperación | P0 | TC17 · Interrumpir tras confirmar en servidor el alta reservada, antes de recibir respuesta | Consultar el resultado y mantener una sola reserva vinculada. Si hubo rechazo definitivo, liberar solo esa reserva |

## Cómo validar

- Probar aritmética y transiciones por unidad, contratos y conflictos en integración, recorrido completo en navegador y aceptación por rol. Comparar interfaz, registros persistidos, bitácora, inventario y movimientos financieros después de cada reintento.
- Medir antes y después con igual dispositivo, red y volumen. Comparar caché fría y caliente con una y tres pestañas. Registrar tiempo hasta poder interactuar, latencia de selección, errores, lecturas y recargas. Reportar tamaño de muestra, mediana y p95. Verificar Safari en iPhone físico además de pruebas automatizadas.
- Para cada ejecución conservar ID de caso, versiones exactas de Web y API, precondiciones, entorno, resultado real, evidencia anonimizada y defecto vinculado. Separar simulaciones de pruebas integrales.
- Antes del piloto completar casos positivos y negativos por requisito P0, resolver fallos críticos, comprobar recuperación y obtener aceptación de operación. El número de casos escritos no mide aprobación.

## Evidencia de fase 01 · 26 de diciembre de 2026

Web 365707f · Node 24.24.0 · Jasmine Core con esbuild en memoria · **32 pruebas existentes aprobadas, cero fallos**. Se ejecutaron cinco archivos de src/app/core sin modificar sus casos.

- order-financials.spec.ts
- accounting-period.spec.ts
- inventory-allocations.spec.ts
- supplier-operation-state.spec.ts
- delivery-inventory-sync.spec.ts

Incluyen el reconocimiento de recepción parcial, el bloqueo de cierre por sincronización pendiente y la separación de la devolución posterior de la venta original. Son pruebas de lógica de 2.x. No acreditan la captura física de cantidades en la interfaz ni la ejecución de TC01–TC17 de BM 3.0.

El intento con Karma no ejecutó pruebas por falta del binario Chromium. Quedan pendientes en navegador las cinco suites y las de order-closure y orders.service.incremental, además del recorrido móvil y la integración con API y Firestore.

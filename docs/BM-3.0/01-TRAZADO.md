# Fase 01 · Del mensaje al cierre y la devolución

[Plan](README.md) · [Alcance y revisiones examinadas](01-AUDITORIA.md) · 26 de diciembre de 2026

## La prueba decisiva para tres sábanas

Hay tres números distintos: lo solicitado, lo confirmado por el proveedor y lo recibido físicamente. Conservarlos permite decidir qué queda para otra ruta. La siguiente tabla corresponde a lectura de código. No se registraron recepciones reales.

| Caso | Qué hace el flujo revisado | Qué debe verificar operación |
|---|---|---|
| Pide 3, confirman 2 y la tercera llegará después | [Confirmar](../../src/app/features/pedidos/pedido-detalle.ts#L3498-L3520) guarda dos y marca la línea confirmada. El [contador](../../src/app/features/pedidos/pedido-detalle.ts#L3659-L3678) suma una a agotadas y cero a pendientes. La [operación de proveedor](../../src/app/core/supplier-operations.service.ts#L116-L165) toma dos como objetivo | La tercera conserva una unidad en espera, fecha y responsable. No basta buscar líneas con estado pendiente |
| Confirman 3, solo llegan 2 | La [recepción masiva](../../src/app/features/pedidos/pedido-detalle.ts#L3053-L3068) no envía cantidad física. [Recibir y asignar](../../src/app/core/supplier-operations.service.ts#L233-L365) calcula objetivo menos recibido. Con tres y cero previas, solicita ingresar tres | La persona debe poder declarar dos. Comprobar dos ingresos, dos reservas y una unidad por recibir, sin inflar existencias |
| Ya se recibieron 2 de 3 | El [estado de proveedor](../../src/app/core/supplier-operation-state.ts) reconoce una recepción incompleta. Si el objetivo sigue en tres, el cálculo de diferencia da uno | Repetir el comprobante anterior debe dar cero movimientos. Un segundo comprobante por una pieza debe completar tres |
| Pide 3, acepta solo 2 definitivamente | El mismo conteo parcial no indica si la tercera fue rechazada por la clienta o agotada por el proveedor | Registrar la resolución de esa unidad y su motivo. No arrastrarla indefinidamente |

**Propuesta D07.** Conservar la cantidad original y separar la decisión sobre el faltante de la recepción física. Cuando falten piezas, ofrecer «Seguir esperando», «Proveedor agotó» o «Clienta canceló». Agotado requiere seguimiento hasta decidir sustitución o cancelación. Mantener «Seguir esperando» como sugerencia para nuevas solicitudes, sin convertir históricos de forma automática. Compras y ventas deben validar esta regla.

**Consecuencia para el diseño.** Un pendiente para otra semana no bloquea la caja de hoy. Una pieza asignada a la salida actual que aún falta sí impide terminar hasta empacarla o retirarla explícitamente de esa salida. Para cada solicitud distinguir cantidad abierta y cantidad libre para asignar. Una pieza en ruta sigue abierta, pero no está libre.

## Mapa de operaciones y límites de consistencia

| Paso | Evidencia del flujo actual | Riesgo o control que debe probarse |
|---|---|---|
| IA y captura manual | [Revisión de IA](../../src/app/features/bm-ai/data/ops-api.ts#L72-L81) admite nombre sin ID y revisión por lote. [Borrador](../../src/app/core/orders.service.ts#L720-L775) guarda negocio, clienta, creador y ruta en orders | La revisión de IA por sí sola no demuestra que exista un pedido. Trazar la correspondencia mensaje → solicitud validada → clienta oficial. Evitar duplicar una alta manual |
| Artículos | [Web](../../src/app/core/orders.service.ts#L2266-L2324) envía artículos a API. [Reglas](../../firestore.rules#L220-L237) distinguen edición de artículos de otros cambios. [Protección de concurrencia](https://github.com/AlfonsoCorona1996/Base_Mayorista/blob/7c2ddf2ac967473d0ee8a36fc4b530b33e0908eb/order_item_mutations.js#L33-L46) compara conjuntos de identificadores si se envía base | Detectar filas añadidas o eliminadas no resuelve por sí solo dos ediciones de cantidad en el mismo ID. Probar revisión obsoleta con dos sesiones |
| Reserva propia | [Coordinación](../../src/app/features/pedidos/pedido-detalle.ts#L11251-L11339) reserva primero y ante error intenta liberar. [Inventario](../../src/app/core/inventory.service.ts#L458-L576) verifica disponibilidad en transacción | Si se pierde la respuesta después de guardar el artículo, distinguir resultado desconocido de rechazo confirmado antes de liberar |
| Proveedor | [Recepción](../../src/app/core/supplier-operations.service.ts#L233-L389) escribe estado, ejecuta ingreso y reserva, finaliza contadores y comprueba resultado. Usa claves por operación | Tras interrupción no deducir disponibilidad solo del texto recibido. Verificar ingreso y reserva por renglón, y reanudar sin duplicar |
| Cajas y ruta | [Guardar cajas](../../src/app/core/orders.service.ts#L2431-L2478) actualiza la lista local y escribe el arreglo completo. [Preparar salida](../../src/app/features/pedidos/pedido-detalle.ts#L8051-L8087) toma decisiones sobre el pedido actual | Probar dos empacadoras editando cajas diferentes, fallo de escritura y cambio de cantidad al asignar ruta. Comparar cantidades de caja, nota y salida |
| Entrega | [Entrega y sincronización](../../src/app/core/orders.service.ts#L1041-L1264) separan constancia física y consumo de inventario. Hay verificación de claves, reintento y resolución manual. [Cierre](../../src/app/core/order-closure.ts#L82-L88) exige entrega, liquidación e inventario resuelto | Si el ajuste falla, reintentar inventario sin repetir entrega o cobro. Mantener el bloqueo de cierre |
| Precio y descuento | [Promoción](../../src/app/features/pedidos/order-promotion.component.ts#L118-L144) revisa cambios antes de actualizar artículos. [Totales](../../src/app/core/order-financials.ts#L158-L173) limitan descuento y calculan parte atribuible a devoluciones | Antes de dividir una nota definir si el umbral depende de solicitud o entrega. Conciliar centavos y evitar aplicar dos veces la misma promoción |
| Cobro y anticipo | [Cobrar](../../src/app/core/orders.service.ts#L1276-L1419) suma al pedido vivo, comprueba periodo y cuenta, guarda evento y distingue verificación. Genera un ID por invocación antes de la transacción | Un reintento interno conserva ID. Otra invocación crea uno nuevo. Probar respuesta perdida con abono parcial. No asumir que el anticipo de un pedido se traslada solo a otra entrega |
| Saldo a favor | [Aplicación](../../src/app/core/customers.service.ts#L396-L440) usa el menor de saldo disponible, deuda e importe solicitado. Actualiza clienta, pedido y movimiento en transacción | Verificar identidad de clienta, negocio y doble toque. Separar crédito comercial de efectivo y de anticipo etiquetado |
| Devolución y corte | [Devoluciones](../../src/app/core/returns.service.ts#L163-L539) revisa periodo y contempla existencias, crédito o reembolso. [Administración](../../src/app/features/administracion/administracion.ts#L658-L698) filtra por fecha del hecho y utiliza [cálculo contable](../../src/app/core/accounting-period.ts) | Conciliar nota, inventario, caja y crédito. Comparar todos los reportes antes y después de una devolución en otro mes. El cálculo unitario no acredita todos los reportes |

## Lecturas, caché y experiencia móvil

La [suscripción de pedidos](../../src/app/core/orders.service.ts#L114-L124) filtra por negocios permitidos sin límite temporal visible. La [carga incremental](../../src/app/core/orders.service.ts#L577-L635) reutiliza un listener por instancia y mantiene un índice. [Eventos por pedido](../../src/app/core/orders.service.ts#L2226-L2233) sí utiliza cursor. Esto no demuestra que toda pestaña facture las mismas lecturas ni explica por sí solo una recarga de Safari.

Separar tres mediciones: versión de recursos servidos por el [service worker](../../ngsw-config.json), primer resultado local frente a confirmación del servidor y tiempo hasta aceptar interacción. Para UX01 probar un resumen por clienta con detalle bajo demanda, búsqueda histórica paginada y filtrado por negocio. Medir antes de elegir índices o duplicar datos.

## Salida pendiente de fase 01

1. **Compras y QA.** Ensayar ambos parciales por separado en entorno aislado, con una segunda recepción y rechazo definitivo. Ver TC14–TC15.
2. **Arquitectura.** Definir el enlace opcional de IA sin activarlo, revisar permisos efectivos por rol, ruta y cobro del repartidor, y cotejar revisiones desplegadas. Verificar reintentos ante respuesta perdida.
3. **Finanzas.** Conciliar promociones, anticipos y devoluciones en reportes y cortes con datos ficticios, sin editar históricos.
4. **QA móvil.** Medir versiones, consultas, índices efectivos, lecturas y tiempos sobre igual volumen con una y tres pestañas. Probar Safari físico y recuperación tras segundo plano.

[Pruebas y evidencia](07-PRUEBAS.md)

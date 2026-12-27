# Fase 01 · Controles entre IA, operación y caja

[Plan maestro](README.md) · 27 de diciembre de 2026 · Revisión de código y pruebas locales

**Alcance actualizado.** La IA está en beta. Su distinción de cantidades sirve como referencia de diseño. La operación mantiene su propia solicitud validada aunque el asistente falle. El [vínculo futuro](02-OPERACION.md#asistente-en-beta) queda sujeto a autorización. Crear la entrega a partir de las cantidades físicamente reservadas. El faltante debe seguir visible aunque se cierre el ciclo de compra o la nota.

## Qué cambió desde el primer diagnóstico

Se comparó [Web 2.8.1 con 2.8.2](https://github.com/AlfonsoCorona1996/Base_mayorista_web/compare/365707fb0cf247c2ab99276ebfc42a82e846c29e...724df4ef90ea2789837609bbca1b90d21f74793a). El cambio de main incluye ajustes visuales de empaque y la [fecha de la nota](https://github.com/AlfonsoCorona1996/Base_mayorista_web/blob/724df4ef90ea2789837609bbca1b90d21f74793a/src/app/features/pedidos/sales-note-render.service.ts). La rama documental conserva la base anterior. API sigue en 7c2ddf2. Estas referencias no confirman la instalación en producción.

**Implicación para D08.** Una futura nota puede incluir solicitudes de dos semanas diferentes. Proponemos conservar la fecha de cada solicitud en su renglón y mostrar como fecha principal la creación del pedido de entrega. Reimprimir no cambia esa fecha. Mantener por separado las fechas de entrega, cobro y devolución. Validar esta convención antes de diseñar la nota consolidada.

## 1 · De la decisión de compra a las piezas entregables

| Caso de tres sábanas | Asistente de IA | Pendiente operativo que necesita la clienta |
|---|---|---|
| Dos confirmadas, ninguna negada, ninguna recibida | Una por decidir | Tres por entregar. Dos esperan recepción y una espera respuesta |
| Tres confirmadas, dos recibidas y reservadas | Cero por decidir | Dos disponibles para preparar y una por recibir |
| Dos entregadas y la tercera aún en espera | La decisión del proveedor puede seguir pendiente | Una por entregar. La primera nota ya puede quedar liquidada |
| Dos entregadas y una negada por el proveedor | Cero por decidir | Una por resolver con la clienta hasta acordar sustitución o cancelación |

El asistente calcula la [cantidad en espera y su ciclo](https://github.com/AlfonsoCorona1996/Base_Mayorista/blob/7c2ddf2ac967473d0ee8a36fc4b530b33e0908eb/integrations/bm-040-operations/projection.js#L216-L250) restando confirmadas y negadas. El [contador actual de Pedidos](../../src/app/features/pedidos/pedido-detalle.ts#L3659-L3678) interpreta la diferencia en una línea confirmada como agotada. Copiar solo el estado de la línea perdería información.

**Punto de integración.** [Angular](../../src/app/features/bm-ai/data/ops-api.ts#L12-L26) identifica el negocio y envía una clave por escritura. El [servicio de decisiones](https://github.com/AlfonsoCorona1996/Base_Mayorista/blob/7c2ddf2ac967473d0ee8a36fc4b530b33e0908eb/integrations/bm-040-operations/service.js#L181-L214) valida revisión, versión, proveedor, ciclo y cantidades. El [registro de operaciones](https://github.com/AlfonsoCorona1996/Base_Mayorista/blob/7c2ddf2ac967473d0ee8a36fc4b530b33e0908eb/integrations/bm-040-operations/ledger.js#L57-L74) recupera el resultado de un reintento equivalente por ámbito, entorno, actor y clave. Esta ruta registra una decisión de compra. No se comprobó que cree o actualice por sí sola un pedido comercial en Firestore.

**Contrato futuro para captura asistida.** Vincular por negocio, entorno y solicitud de origen. Guardar revisión, producto provisional o definitivo, clienta identificada y cantidades. Una revisión posterior actualiza el mismo vínculo previa validación. Si el producto ya fue capturado a mano, sugerir coincidencia y pedir revisión antes de unir. Dos solicitudes legítimas de la misma variante mantienen identificadores distintos. Sin clienta inequívoca, conservar en revisión. Si se modifica una pieza ya entregada, registrar una incidencia sin reescribir la entrega.

## 2 · Quién puede hacer qué

| Operación | Control observado | Prueba pendiente |
|---|---|---|
| Acceso al asistente | La [API experimental](https://github.com/AlfonsoCorona1996/Base_Mayorista/blob/7c2ddf2ac967473d0ee8a36fc4b530b33e0908eb/integrations/observer-api/server.js#L45-L59) exige perfil habilitado de superadministrador y membresía BM | D09. Definir una capacidad específica de revisión para ventas. Mantener compras, caja y administración separadas |
| Alta y edición | [Reglas de pedidos](../../firestore.rules#L220-L257) distinguen creación, cambios de artículos y devolución. El flujo normal de artículos va por API | Intentar cada tarea con perfil autorizado y de consulta, y con negocio diferente, en emulador |
| Reserva y entrega | [Asignaciones](../../firestore.rules#L641-L658) exigen consistencia con inventario. [Entrega](../../firestore.rules#L258-L304) distingue sincronización y resolución manual | Una entrega con ajuste pendiente debe mantener el bloqueo hasta verificar inventario |
| Cobro y conciliación | [Eventos](../../firestore.rules#L353-L380) separan registro y validación del dinero. [Movimientos de crédito](../../firestore.rules#L772-L778) comprueban negocio | Validar además que pedido y crédito correspondan a la misma clienta y que el rol no exceda sus tareas |

Son condiciones observadas en las fuentes. Verificar los perfiles efectivos y todas las escrituras de cada operación en pruebas aisladas. No elevar a superadministrador a la empleada para habilitar la revisión.

## 3 · Rutas y conciliación financiera

- **Ruta con datos anteriores.** Al [aceptar la salida](../../src/app/services/route-runs.service.ts#L259-L355) se lee el pedido en transacción, pero el resumen de parada toma paquetes e importes de la copia recibida. Ensayar un abono entre apertura y aceptación. La parada debe reflejar el saldo vigente o pedir actualización.
- **Durango y GDL.** [Durango reporta](../../src/app/features/durango/durango.page.ts#L263-L280) un cobro. El [registro](../../src/app/core/orders.service.ts#L1337-L1392) actualiza el pedido y distingue efectivo confirmado. [Conciliar](../../src/app/core/orders.service.ts#L1449-L1507) verifica el evento en transacción. Probar que la caja solo aumenta una vez.
- **Riesgo al rechazar.** [El rechazo](../../src/app/core/orders.service.ts#L1550-L1612) consulta el evento en servidor, calcula desde el pedido local y realiza escrituras separadas para pedido y evento. Interrumpir entre ambas y repetir con un abono concurrente. Exigir saldo correcto, un único desenlace y ausencia de efectivo ficticio. Es un escenario por reproducir.
- **Anticipo y crédito.** El anticipo cobrado en un pedido y el [crédito de clienta](../../src/app/core/customers.service.ts#L396-L440) tienen procedencias distintas. Ejemplo de conciliación propuesta para $750 en mercancía, $200 anticipados y $100 de crédito previo: primera nota $500 = $200 anticipados + $100 crédito + $200 nuevos. Segunda nota $250 = $250 nuevos. Caja total del ejemplo $650, incluido el anticipo. Si el anticipo ya entró en otro periodo, en el actual solo ingresan $450. La devolución posterior se evalúa en su propio periodo.

## 4 · Rendimiento y costo de consultas

| Flujo | Alcance visible | Medición que falta |
|---|---|---|
| [Pedidos](../../src/app/core/orders.service.ts#L114-L125) y [salidas](../../src/app/services/route-runs.service.ts#L177-L185) | Suscripción por negocios y consulta independiente para despacho | Documentos, bytes y frecuencia al cambiar de vista |
| [Inventario](../../src/app/core/inventory.service.ts#L299-L310) y [proveedor](../../src/app/core/supplier-operations.service.ts#L78-L110) | Inventario y movimientos opcionales. Proveedor tiene consulta global y por pedido | Comparar detalle por pedido contra recarga global tras recibir |
| [Clientas y crédito](../../src/app/core/customers.service.ts#L100-L105) | Consultas separadas para directorio y movimientos | Determinar si abrir una clienta espera a movimientos ajenos |
| [Bitácora](../../src/app/core/orders.service.ts#L2226-L2234) | Páginas por pedido con cursor | Probar búsqueda de un pendiente fuera de la primera página y de la semana actual |

**Ensayo local.** Se aplicaron eventos sintéticos al [índice real](../../src/app/core/orders-snapshot-index.ts#L79-L191) en Node con una función de normalización mínima que cuenta invocaciones. Por tamaño se creó una instancia nueva, se entregó la lista inicial, se modificó un ID, se envió un evento sin cambios y se forzó un tamaño inconsistente para ejercitar la recuperación.

| Pedidos simulados | Primera carga | Un cambio | Solo metadatos | Reconstrucción forzada |
|---:|---:|---:|---:|---:|
| 50 | 50 | 1 | 0 | 50 |
| 1,000 | 1,000 | 1 | 0 | 1,000 |
| 5,000 | 5,000 | 1 | 0 | 5,000 |

El índice reduce trabajo en cambios posteriores. La primera carga todavía procesa cada pedido del conjunto recibido. La reconstrucción fue inducida y no informa su frecuencia real. Estos conteos no equivalen a lecturas facturadas, tiempos en Safari ni consumo de memoria.

Para estimar costo medir por pantalla y sesión las consultas iniciadas, tamaño de respuesta, reconexiones y lecturas registradas en un entorno aislado. Comparar una y tres pestañas con idéntico volumen, caché fría y caliente. Multiplicar lecturas medidas por frecuencia de uso y contrastar con facturación, región y tarifa vigentes. Sin esa evidencia no hay cifra monetaria defendible.

## Criterio para avanzar

Puede comenzar la validación comercial de D01–D09. Quedan abiertos los ensayos operativos TC20–TC24, perfil real por rol, instalación efectiva y medición de Safari y Firestore. TC08, TC18, TC19, TC25 y TC26 corresponden al asistente y se evalúan por separado. La fase 01 sigue abierta hasta documentarlos. [Matriz de pruebas](07-PRUEBAS.md).

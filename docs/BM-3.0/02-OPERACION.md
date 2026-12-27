# 02 · Reglas y recorrido propuestos

[Plan maestro](README.md) · Pendiente de validación con operación

## Ejemplo de aceptación

Una clienta pide tres sábanas a $250 cada una y deja $200 de anticipo. Se asume que autoriza entregas parciales y aplicar todo el anticipo a la primera. No hay descuentos en este ejemplo.

| Momento | Expediente | Entrega y cuenta |
|---|---|---|
| Captura validada | Tres solicitadas con fecha, variante, origen y responsable | Anticipo sin aplicar de $200 |
| Llegan dos | Dos reservadas y una por recibir | Se proponen dos para la ruta |
| Cierre de primera salida | Dos entregadas y una pendiente con fecha original | Nota por $500, anticipo aplicado $200 y cobro $300 |
| Llega la tercera | Una disponible, enlazada a la solicitud original | Puede combinarse con una compra nueva |
| Segunda salida sin extras | Tres entregadas, cero pendientes | Segunda nota por $250 y cobro $250 |

Control final de $750 entre anticipo y cobros. Si el proveedor solo promete las piezas, siguen sin estar disponibles para empacar.

## Modelo conceptual por validar

- Una clienta tiene solicitudes por negocio. Cada renglón conserva cantidad, variante, precio acordado, fecha de origen, vendedora y referencia de captura.
- Una entrega agrupa cantidades de uno o más renglones compatibles. Cada asignación enlaza origen y entrega. Reservar, empacar y despachar describen etapas de las mismas piezas.
- Para una solicitud sin devoluciones, cantidad solicitada = entregada + cancelada + pendiente de entregar. La pendiente incluye lo asignado que aún no se entregó. La cantidad asignable excluye las piezas ya comprometidas.
- Una sustitución cierra explícitamente la cantidad reemplazada y enlaza su reemplazo. Una devolución posterior genera un movimiento independiente sin reabrir la nota ni cambiar el mes cerrado.
- La bitácora debe distinguir actor, fecha, etapa y cantidad aunque el motivo de una adición sea opcional.

## Decisiones abiertas, por orden de impacto

| ID | Pregunta | Recomendación para probar | Quién valida |
|---|---|---|---|
| D01 | ¿Salir con dos si falta una? | Proponer parciales, con opción de esperar todo y fecha para revisar la reserva | Ventas y reparto |
| D02 | ¿A quién asignar las últimas piezas? | Respetar reservas previas, luego antigüedad entre variantes compatibles. Registrar excepciones | Compras |
| D03 | ¿Se puede sumar una pieza en empaque? | Antes de asignar ruta, recalcular nota y exigir empaque de lo agregado a esa entrega. Tras asignar ruta, preparar otra entrega salvo reapertura autorizada | Empaque y reparto |
| D04 | ¿Cómo repartir anticipos y promociones? | Mostrar saldo y asignación antes de confirmar. Distinguir anticipo específico de crédito general. Definir umbral de promoción por nota o solicitud | Administración |
| D05 | ¿Qué hacer si nunca llega? | Responsable y fecha de seguimiento. Escalar sin cancelar automáticamente, ofrecer sustitución o cancelación y resolver anticipos | Compras y ventas |
| D06 | ¿Cómo combinar BM y Catálogo? | Vista unificada con separación operativa y financiera por negocio hasta validar compatibilidad | Dirección |
| D07 | ¿Qué ocurre con una unidad no confirmada o no recibida? | [Separar espera, agotado y cancelación](01-TRAZADO.md). Capturar cuántas llegaron hoy, conservando el faltante | Compras y ventas |
| D08 | ¿Qué fecha muestra una nota con varias solicitudes? | Creación del pedido de entrega como fecha principal y origen por renglón. Fechas financieras independientes | Ventas y administración |
| D09 | ¿Qué puede revisar la empleada en IA? | Identificar clienta, comprobar duplicados y validar captura BM. Reservar decisiones de compra y conciliación a sus responsables | Dirección y operación |

## Primer prototipo móvil previsto

1. **UX01 · Pendientes.** Buscar por clienta, proveedor, antigüedad o ruta. La búsqueda histórica debe consultar más allá de la primera página. Mostrar responsable y siguiente acción.
2. **UX02 · Expediente.** Distinguir por recibir, disponible, asignado y entregado. Permitir ver el origen y conservar filtros al volver.
3. **UX03 · Preparar entrega.** Proponer solo cantidades disponibles y libres. Mostrar qué queda fuera y por qué. Permitir esperar todo.
4. **UX04 · Empaque y nota.** Mostrar piezas de esta salida, faltantes y acción para resolver cada bloqueo. Separar los pendientes futuros. Revisar descuentos, anticipos y cobro antes de confirmar.
5. **UX05 · Seguimiento.** Tras el cierre, volver al expediente y localizar la pieza faltante desde ambas vistas. Al recibirla, preparar la próxima entrega.

Probar con personal de ventas, compras, empaque y reparto. Observar si encuentran una pieza antigua sin ayuda y si pueden explicar cuánto cobrar. Incluir red lenta, teclado abierto, doble toque, permisos insuficientes, error y recuperación. Seguir la [guía de interfaz](../UI_GUIDELINES.md). Este recorrido es la especificación previa al mockup.

# 02 · Reglas y recorrido propuestos

[Plan maestro](README.md) · Pendiente de validación con operación

## Bloque 1 · Operación confirmada el 27 de diciembre

El equipo elige en el momento qué pedidos, renglones y cantidades salen. La preferencia de la clienta y otros pedidos en su zona orientan la decisión. [Guía de corrección y permisos](02-CORRECCIONES.md).

| Situación | Criterio de operación | Pendiente de diseño |
|---|---|---|
| D01 · Entregas | Seleccionar todo, parte o esperar, sin configurar una preferencia para continuar | Probar el aviso de entrega conjunta |
| D02 · Apartados | Administración puede reasignar la pieza y corregir la clienta. Mostrar el efecto en ambas solicitudes | Validar permisos ordinarios y anticipos |
| D07 · Faltantes | Distinguir en espera y negada. Mantener las negadas consultables para volver a ofrecer | Validar el seguimiento si se recupera disponibilidad |
| D10 · Ruta suspendida | Empacar, salir y entregar son hechos distintos | Probar reprogramación conservando la caja o corrigiéndola |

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
- Para una solicitud sin devoluciones, cantidad solicitada = entregada + cancelada + negada fuera de seguimiento activo + pendiente de entregar. Una pieza negada que se sigue buscando se cuenta solo entre las pendientes. La pendiente incluye lo asignado que aún no se entregó. La cantidad asignable excluye las piezas ya comprometidas.
- Una sustitución cierra explícitamente la cantidad reemplazada y enlaza su reemplazo. Una devolución posterior genera un movimiento independiente sin reabrir la nota ni cambiar el mes cerrado.
- La bitácora debe distinguir actor, fecha, etapa y cantidad aunque el motivo de una adición sea opcional.

## Decisiones y detalles por validar

| ID | Pregunta | Recomendación para probar | Quién valida |
|---|---|---|---|
| D01 | ¿Qué enviar? | Decidir al preparar la salida. Mostrar preferencia sin impedir una excepción | Ventas y reparto |
| D02 | ¿Quién reasigna? | Ofrecer corrección administrativa en cualquier etapa. Validar permisos ordinarios y el efecto en ambas cuentas | Compras |
| D03 | ¿Se puede sumar una pieza en empaque? | Antes de asignar ruta, recalcular nota y exigir empaque de lo agregado a esa entrega. Tras asignar ruta, preparar otra entrega salvo reapertura autorizada | Empaque y reparto |
| D04 | ¿Cómo repartir anticipos y promociones? | Mostrar saldo y asignación antes de confirmar. Distinguir anticipo específico de crédito general. Definir umbral de promoción por nota o solicitud | Administración |
| D05 | ¿Qué hacer si nunca llega? | Responsable y fecha de seguimiento. Escalar sin cancelar automáticamente, ofrecer sustitución o cancelación y resolver anticipos | Compras y ventas |
| D06 | ¿Cómo combinar BM y Catálogo? | Vista unificada con separación operativa y financiera por negocio hasta validar compatibilidad | Dirección |
| D07 | ¿Cómo seguir una negada? | Conservarla en el expediente y permitir volver a ofrecer sin reservar ni cobrar automáticamente | Compras y ventas |
| D08 | ¿Qué fecha muestra una nota con varias solicitudes? | Creación del pedido de entrega como fecha principal y origen por renglón. Fechas financieras independientes | Ventas y administración |
| D09 | ¿Qué podría revisar la empleada si se autoriza la integración de IA? | Identificar clienta, comprobar duplicados y validar captura BM. Reservar decisiones de compra y conciliación a sus responsables | Dirección y operación |
| D10 | ¿Qué pasa si la caja no sale o regresa? | Definir por separado reserva, caja, nota, ruta y nueva mercancía | Empaque y reparto |
| D11 | ¿Qué cambia al editar precios? | Venta, costo y proveedor independientes, con detalle opcional por origen | Compras y administración |
| D12 | ¿Qué ofrecer a quien no recibió? | Diferenciar coincidencia exacta y alternativa. Confirmar interés antes de reactivar | Ventas |
| D13 | ¿Cómo distinguir paquetes de varias semanas? | Identificar ropa doblada o embolsada desde la primera prenda. Al cambiar de bolsa, reimprimir el mismo paquete. Preparar por la noche la lista física por visita. El repartidor carga sin app | Empaque y reparto |

[Casos de D11 a D13 y evidencia de etiquetas actuales](02-PRECIOS-Y-PAQUETES.md)

## Asistente en beta

**Regla de alcance confirmada.** El asistente sigue en desarrollo. El expediente y sus cantidades deben poder mantenerse sin conexión al asistente. La sección de IA puede conservar su propia revisión experimental. Confirmar en el piloto de IA no equivale a confirmar una compra o una recepción comercial.

**Diseño propuesto para enlazar ambos flujos**

1. **Ahora, evaluación separada.** Comparar sugerencias con una muestra revisada de solicitudes manuales. Registrar discrepancias sin cambiar el expediente. No exigir que ventas capture dos veces.
2. **Preparar el vínculo.** La solicitud operativa tiene identificador propio. El origen experimental, entorno, negocio, referencia y revisión son opcionales. Mantenerlos como trazabilidad cuando existan. Una solicitud manual nunca necesita un identificador de IA.
3. **Futura captura asistida, sujeta a validación y autorización.** Mostrar una propuesta editable junto a la evidencia. Revisar clienta, producto, talla, color, cantidad y precio autorizado. Solo la confirmación explícita de una persona con permiso en el flujo comercial podría guardarla. Una coincidencia con una captura manual permite vincular, descartar o conservar como solicitud distinta. No fusionar automáticamente.
4. **Correcciones y desconexión.** Si la IA cambia de opinión después de la validación, mostrar la discrepancia para revisión. No sobrescribir cantidades, reservas ni movimientos. Al desactivar la integración, conservar todas las solicitudes operativas y reanudar sin reproducir altas antiguas.

**Criterios propuestos para avanzar.** Evaluar por separado omisiones, falsos positivos, clienta incorrecta, variantes, cantidades, duplicados y tiempo de revisión frente a la captura manual. La muestra debe incluir mensajes que el asistente omitió, pedidos repetidos legítimos, correcciones y productos provisionales. Acordar umbrales con operación antes de evaluar. Exigir evidencia de aislamiento, recuperación, permisos y ausencia de escrituras comerciales automáticas. La autorización de un piloto de captura asistida requiere una decisión independiente.

## Primer prototipo móvil previsto

1. **UX01 · Pendientes.** Buscar por clienta, proveedor, antigüedad o ruta. La búsqueda histórica debe consultar más allá de la primera página. Mostrar responsable y siguiente acción.
2. **UX02 · Expediente.** Distinguir por recibir, disponible, asignado y entregado. Permitir ver el origen y conservar filtros al volver.
3. **UX03 · Preparar entrega.** Proponer solo cantidades disponibles y libres. Mostrar qué queda fuera y por qué. Permitir esperar todo.
4. **UX04 · Empaque y nota.** Mostrar piezas de esta salida, faltantes y acción para resolver cada bloqueo. Separar los pendientes futuros. Revisar descuentos, anticipos y cobro antes de confirmar.
5. **UX05 · Seguimiento.** Tras el cierre, volver al expediente y localizar la pieza faltante desde ambas vistas. Al recibirla, preparar la próxima entrega.

Probar con personal de ventas, compras, empaque y reparto. Observar si encuentran una pieza antigua sin ayuda y si pueden explicar cuánto cobrar. Incluir red lenta, teclado abierto, doble toque, permisos insuficientes, error y recuperación. Seguir la [guía de interfaz](../UI_GUIDELINES.md). Este recorrido es la especificación previa al mockup.

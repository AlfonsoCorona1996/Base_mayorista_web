# Fase 02 · Libertad de operación y corrección administrativa

[Plan maestro](README.md) · 27 de diciembre de 2026 · Criterios de diseño, sin implementación

**Objetivo confirmado.** El equipo decide qué entregar en el momento. Administración siempre dispone de una vía para resolver errores, incluso si la etapa original ya terminó. La tarjeta debe permitir saber qué ocurrió, qué falta y qué se puede hacer ahora.

## Cómo decidir si una regla debe impedir una acción

| Pregunta | Respuesta de diseño | Ejemplo |
|---|---|---|
| ¿Es una preferencia o criterio comercial? | Informar y dejar decidir. Sin campo obligatorio ni nueva pantalla | Prefiere recibir junto, zona con poca demanda, antigüedad |
| ¿La acción local se puede revertir sin afectar a terceros? | Acción directa con opción de deshacer | Cambiar selección o cantidad antes de confirmar |
| ¿Cambia un compromiso, una caja o una cuenta? | Mostrar el impacto concreto y confirmar una vez. Ofrecer corrección administrativa si excede el permiso ordinario | Reasignar una prenda empacada |
| ¿El resultado sería contradictorio? | Frenar únicamente la escritura inconsistente y ofrecer una alternativa en el mismo lugar | Pieza ya en otra caja → revisar y reasignar |
| ¿El hecho ya ocurrió fuera de la app? | Registrar la corrección o el movimiento inverso correspondiente y mostrar su avance | Recuperar mercancía en ruta o ajustar un cobro aplicado |

No exigir una política permanente por clienta, una fecha límite, un importe mínimo ni texto libre para seleccionar una entrega. Los motivos rápidos y la nota opcional son propuestas. Cada nueva restricción debe identificar el daño que evita, explicar por qué un aviso es insuficiente y especificar cómo se resuelve.

## Primer recorrido móvil propuesto

1. Abrir el expediente y consultar pendientes de entrega, piezas entregadas y negadas. Disponible con proveedor y recibida físicamente son datos distintos. Mostrar cantidades, talla, color, fecha y ubicación si se conoce.
2. Con cinco disponibles elegir tres, todas o ninguna. Mostrar «Enviar 3 · Quedan 2» con total de esta salida. Esperar conserva las solicitudes sin generar una nota vacía. Si prefiere todo junto, mostrar «Prefiere entrega completa» y permitir ajustar la selección o continuar por acuerdo.
3. En cada renglón permitir registrar por cantidad la respuesta del proveedor, recepción física o negativa. Una negativa queda consultable por clienta y por producto o variante. Si vuelve a estar disponible, ofrecer de nuevo. Mantener la respuesta original y no duplicar la solicitud ni crear una reserva por el mero hecho de ofrecerla. Distinguir un producto negado por el proveedor de una cancelación de la clienta.
4. En la tarjeta y en el historial incluir «Corregir» para administración. Para otros perfiles proponer «Solicitar corrección» si la acción está restringida. Mantener el resto del expediente utilizable.

## Corrección según el hecho real

| Punto del flujo | Acción administrativa propuesta | Resultado que verificar |
|---|---|---|
| Captura o apartado | Editar, quitar, cambiar clienta de una solicitud o reasignar una pieza | Distinguir error de identidad y cambio de destinataria. Mostrar qué conserva cada clienta y evitar trasladar anticipos automáticamente |
| Caja abierta o cerrada | Retirar una cantidad o reabrir empaque | Mantener intactas las demás piezas. Elegir si la retirada sigue apartada, se libera tras contarla, se reasigna o queda por verificar |
| Nota o ruta preparada | Rectificar y actualizar documentos afectados | Mostrar diferencias en importe, etiqueta, paquetes, saldo y parada. Identificar nota sustituida |
| En ruta | Corregir registro, detener entrega o gestionar regreso según la custodia real | No prometer existencias que siguen con reparto. Permitir iniciar y seguir la corrección mientras regresa la pieza |
| Entregada o cobrada | Distinguir captura equivocada, rechazo, devolución real y corrección de cobro | Registrar solo movimientos que correspondan. No crear una devolución física por una entrega que nunca ocurrió |
| Cerrada | Crear ajuste relacionado desde la nota original | Conservar historial, aplicar el ajuste al periodo abierto correspondiente y mantener intacto el corte cerrado |

**Ejemplo de prueba.** Una caja figura con cinco piezas y contiene cuatro. Administración elige «Corregir empaque», selecciona una pieza y revisa el resultado. Si la prenda está en mesa puede volver al apartado. Si no aparece, queda por verificar. Si la quinta ya estaba en la nota, se muestra la diferencia antes de confirmar. La corrección solo afecta a esa pieza y sus documentos vinculados.

## Criterio técnico para fases 03 a 06

- Mantener separados solicitud, asignación física, empaque, custodia, entrega y dinero. Derivar las acciones de la situación real y del permiso de quien opera. Evitar un selector general que solo cambie la etiqueta de estado.
- Verificar autorización y negocio en cada operación de servidor o escritura directa. No otorgar acceso global para resolver una excepción. Registrar actor, momento, cantidades, antes y después, vínculos y resultado.
- Para cambios locales coordinados usar una transacción cuando sea viable. Frente a edición concurrente mostrar diferencias y permitir revisar de nuevo. En operaciones por pasos registrar avance y reutilizar la clave de la corrección en reintentos. Si falta confirmación física o externa, mantener el caso visible y reanudable.
- La administración tiene acceso a la vía de corrección en todas las etapas. Ninguna corrección puede duplicar una pieza, ocultar una diferencia de dinero o borrar un cierre anterior.
- Validar en mockups TC12, TC27 y TC31–TC38 de la [matriz](07-PRUEBAS.md). Los textos, los permisos ordinarios y los detalles de conciliación quedan como propuestas para probar.

## Referencias de diseño

- [Nielsen Norman Group · Control y libertad del usuario](https://media.nngroup.com/media/articles/attachments/Heuristic_3_Letter_compressed.pdf) orienta las salidas visibles y la posibilidad de deshacer.
- [W3C · Prevención de errores en transacciones y datos](https://www.w3.org/WAI/WCAG22/Understanding/error-prevention-legal-financial-data.html) aporta alternativas de reversión, comprobación y revisión.
- [Microsoft Azure · Transacciones compensatorias](https://learn.microsoft.com/en-us/azure/architecture/patterns/compensating-transaction) fundamenta la recuperación por pasos ante operaciones concurrentes e interrupciones.
- [OWASP · Autorización](https://cheatsheetseries.owasp.org/cheatsheets/Authorization_Cheat_Sheet.html) orienta permisos acotados y verificación en cada solicitud.
- [Shopify · Edición de pedidos](https://help.shopify.com/en/manual/fulfillment/managing-orders/editing-orders/considerations) ilustra los efectos de editar sobre entregas e importes. Las decisiones de BM se describen arriba.

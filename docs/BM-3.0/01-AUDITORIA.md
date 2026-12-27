# 01 · Auditoría inicial de solo lectura

[Plan maestro](README.md) · 26 de diciembre de 2026 · Cobertura parcial

Referencias de main al iniciar la revisión. [Web 2.8.1](https://github.com/AlfonsoCorona1996/Base_mayorista_web/tree/365707fb0cf247c2ab99276ebfc42a82e846c29e) y [API 2.3.2](https://github.com/AlfonsoCorona1996/Base_Mayorista/tree/7c2ddf2ac967473d0ee8a36fc4b530b33e0908eb). La versión declarada en GitHub por sí sola no identifica lo desplegado. El cambio local de nota opcional queda fuera de esta referencia.

**Ampliación de la revisión.** Consultar el [trazado de solicitudes, mercancía y dinero](01-TRAZADO.md) para los escenarios de recepción parcial y los controles por verificar.

**27 de diciembre.** Ver [controles entre IA, operación y caja](01-CONTROLES.md) para la revisión del hotfix 2.8.2, diferencias de cantidades, permisos, rutas y ensayos locales.

## Hallazgos verificables

| Punto | Evidencia | Consecuencia y verificación pendiente |
|---|---|---|
| Edición | [canEditItems](../../src/app/features/pedidos/pedido-detalle.ts#L3267-L3275) excluye consulta, cierre y evidencia de entrega | La ruta asignada por sí sola no impide editar. Verificar permisos efectivos al guardar desde dos sesiones |
| Alta posterior | [Construcción del producto](../../src/app/features/pedidos/pedido-detalle.ts#L9441-L9467) condiciona metadatos a la nota. [Llegada manual](../../src/app/features/pedidos/pedido-detalle.ts#L8815) depende de la identificación del alta | Separar el hecho de agregar de la explicación opcional. Confirmar llegada física y disponibilidad del proveedor son acciones distintas |
| Empaque | [canFinishPacking](../../src/app/features/pedidos/pedido-detalle.ts#L2682-L2690) combina pendientes, bloqueos, cajas y piezas sin empacar | Un porcentaje basado en confirmadas no describe todos los bloqueos. Mostrar la pieza y cómo resolverla |
| Escritura | [Ruta de artículos de API](https://github.com/AlfonsoCorona1996/Base_Mayorista/blob/7c2ddf2ac967473d0ee8a36fc4b530b33e0908eb/order_items_routes.js#L140-L175) lee orders en transacción, comprueba negocio y permisos, autoriza artículos y recalcula totales | Revisar si todas las rutas rechazan cambios de etapa obsoletos y cómo se coordinan reservas. Este fragmento no demuestra atomicidad entre módulos |
| Cierre | [canCloseBySettlement](../../src/app/core/order-closure.ts#L82-L88) consulta entrega y liquidación | Mantener esa protección para la nota. El pendiente de otra entrega debe seguir localizable |
| IA | [Plan de IA, sección 23](https://github.com/AlfonsoCorona1996/Base_Mayorista/blob/7c2ddf2ac967473d0ee8a36fc4b530b33e0908eb/docs/base-mayorista-ai/MASTER_PLAN.md) documenta el segundo piloto | Identificar el punto de validación humana y el identificador de origen antes de crear otra vía de captura |

## Regresiones de la auditoría previa por repetir

Las sondas previas usaron servicios simulados. No se ejecutaron de nuevo en esta revisión documental. No prueban incidentes en producción.

1. **Conversión.** Agregar un manual en empaque y convertirlo a inventario. Se observó una reserva pendiente sin confirmación accesible. Revisar [conversión](../../src/app/features/pedidos/pedido-detalle.ts#L9549) y repetir TC04.
2. **Aumento de cantidad.** Con una pieza confirmada y empacada subir a dos. El componente permitió terminar con una. Revisar [edición](../../src/app/features/pedidos/pedido-detalle.ts#L9622) y repetir TC03.
3. **Progreso.** Con una caja cerrada y otra línea pendiente se observó 100 % con cierre bloqueado. Comprobar en móvil que se distingue pendiente futuro de pieza incluida en la salida actual.

## Trabajo restante para cerrar la fase

- Seguir una solicitud de IA y una manual hasta su persistencia. Mapear identidad, empresa, variantes y provisionales.
- Trazar cada escritura de reserva, liberación, recepción, caja, ruta, entrega, anticipo y devolución. Registrar actor, colección, transacción, reintento y compensación por fallo.
- Comparar controles de Web, API y accesos directos a Firestore. Revisar permisos por rol y separación BM/Catálogo.
- Inventariar índices, consultas, lecturas, suscripciones y caché. Medir arranque normal y actualizado, acciones durante carga y búsquedas históricas.
- Comparar los commits realmente publicados con estas referencias antes de atribuir diferencias a la caché. Usar solo datos ficticios en los ensayos.

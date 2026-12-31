# FIX 24 · Recepción, entrega y cierre de pedidos nuevos

Base de comparación #82. Pruebas en Chromium 133 con Firestore Emulator 1.19.8 y datos ficticios. Sin cambios de reglas, migraciones ni escrituras en producción.

## Regresiones reproducidas

Con las mismas dos pruebas nuevas en la base, fallaron dos de cinco casos de order-cycle. Con el cambio pasaron los cinco.

| Acción tardía | Antes | Con el cambio |
|---|---|---|
| Marcar una línea de proveedor en camino | Listo para ruta, asignado y la entrega parcial antigua en inglés pasaron a tránsito | Se conserva cada etapa. Un pedido en gestión de proveedor sí avanza |
| Intentar marcar como recibido tras el cierre | El pedido pasó a recibido y perdió la nota | Se rechaza la operación y se conservan estado y nota |
| Ingresar mercancía con reserva ligada al pedido ya entregado | Apareció una nueva existencia | Se rechaza la entrada y no se crea el documento |

La prueba de pestaña atrasada invoca el servicio después de guardar el cierre en el emulador. Reproduce el orden de las escrituras, sin abrir dos dispositivos. En los escenarios de anticipo de $100 y pago de $300 se simula la respuesta de artículos de Node. Se verifica entrega, conciliación, cierre y devolución repetida con la misma clave. El crédito final es de $300 y se conserva la fecha de cierre.

## Alcance

Las transacciones de etapa de proveedor vuelven a leer el pedido. La recepción masiva también revisa la evidencia de entrega. La entrada con reserva y la reserva separada de proveedor comprueban el pedido dentro de la transacción que modifica existencias. Se conserva la salida temprana para movimientos ya procesados. Esto añade una lectura del pedido por transacción de inventario vinculada y puede repetirse en caso de conflicto.

La actualización de las líneas, el movimiento de stock y la finalización de la recepción siguen siendo pasos separados. Queda probar una interrupción entre esos pasos y la entrega concurrente. Las reglas usadas son las del repositorio. Falta verificar las publicadas, el API de Node, la interfaz con permisos reales de prueba y Safari físico.

## Validación local

- 680 pruebas de Angular y tres pruebas de Node. Compilación correcta con avisos de CommonJS, paquete inicial de 812.60 kB frente a 800 kB y estilos del detalle de 110.95 kB frente a 96 kB.
- Emulador permisivo. Seis casos de ciclo, incluido un sexto caso que bloquea una reserva separada con stock disponible y entrega registrada. Seis casos de asignaciones, entre ellos recepción parcial y completa, concurrencia, devoluciones y recuperación tras fallo.
- Emulador con firestore.rules del repositorio. Ocho casos de consistencia de entrega, 39 de liquidación y ocho de reglas de inventario. La matriz de compatibilidad se evalúa por separado porque registra también las operaciones denegadas.
- Comparación de client-rules-compat contra #82 con las mismas reglas. Las 200 combinaciones de 20 operaciones y diez identidades conservaron resultado y estado observado. Hubo 78 permitidas, 116 denegadas y seis bloqueos de negocio al intentar rechazar un cobro confirmado. Revisar por separado si solo super_admin debe poder confirmar un cobro reportado. El perfil admin recibió una denegación en ambas versiones.

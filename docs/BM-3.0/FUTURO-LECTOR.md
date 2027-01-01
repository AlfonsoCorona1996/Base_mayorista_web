# Idea futura · Estación fija de almacén

27 de diciembre de 2026 · Exploración independiente, sin fecha ni compra autorizada. El piloto manual no depende de esta estación. [Operación actual propuesta](02-PRECIOS-Y-PAQUETES.md).

## Experiencia por probar

El repartidor presenta la bolsa en un punto identificado como SALIDA al pasarla al vehículo. El equipo da una confirmación visible y audible. Para el regreso, el responsable utiliza un punto identificado como REGRESO. Se pueden emplear dos dispositivos diferenciados o uno con un selector físico inequívoco. Evitar alternar automáticamente según el último evento. Leer dos veces por accidente no es un regreso.

## Arquitectura posible

- Lector 2D de presentación compatible con el QR. Un lector USB compatible con teclado HID puede enviar el identificador a una computadora local dedicada. La estación autentica sus propias solicitudes con permisos acotados y comunica los eventos a la API. Ningún teléfono del repartidor es necesario.
- Identificar estación, sentido, bolsa, visita y hora. Para cada movimiento guardar un identificador de evento estable. Validar también duplicados físicos de la misma bolsa para la misma salida y sentido. Permitir una nueva salida legítima tras un regreso verificado.
- Verde y confirmación corta una vez aceptado el movimiento. Ámbar y aviso distinto para registro local pendiente de sincronización. Rojo y señal de revisión para código inválido, visita equivocada o bolsa no habilitada. El pitido del lector confirma lectura, no aceptación de la operación.
- Sin conexión, conservar los eventos localmente, reintentar en orden por bolsa y mostrar conflictos al encargado. Definir en el piloto qué hacer sin lista vigente. Mantener hoja impresa de respaldo.
- Salida cambia la custodia de esa bolsa a reparto. La última bolsa completa la carga prevista. No da por entregado o pagado el pedido. El regreso registra custodia en almacén pendiente de revisión, no una devolución comercial, reembolso ni liberación de inventario. Una bolsa que nunca salió no requiere regreso.
- Ensayar doble lectura, retorno parcial, cambio de lista, caída de red y reinicio. Comprobar que reintentar no duplica movimientos y que se detectan las piezas que faltan. Validar ubicación del punto de lectura, energía, computadora disponible y señales comprensibles antes de elegir hardware.

## Referencias técnicas

[Interfaz USB de teclado HID](https://docs.zebra.com/us/en/scanners/general/sx20-series/sp20-prg/c-sm20-getting-started/c-sm20-host-interfaces.html) y [modo de presentación manos libres](https://docs.zebra.com/us/en/scanners/general/ds4-series/ds4678-prg/c-param-desc-data-capture/t-hands-free-scanning.html). Son ejemplos de capacidades a verificar en el equipo que se evalúe.

# 07 · Estrategia y trazabilidad inicial

[Plan maestro](README.md) · Casos diseñados, pendientes de ejecución · Datos ficticios

P0 bloquea el piloto manual. P0-IA bloquea únicamente la futura integración asistida. El piloto manual exige continuidad y aislamiento incluso si la beta falla. P1 requiere revisión y seguimiento. Los identificadores de esta matriz vinculan requisitos y casos dentro de BM 3.0.

| Requisito | Prioridad | Caso y estímulo | Resultado observable |
|---|---|---|---|
| R01 · Conservar pendientes | P0 | TC01 · Ejecutar el [ejemplo de tres sábanas](02-OPERACION.md) | Tras el primer cierre queda una en expediente y lista global. Tras el segundo, cero. Se conservan dos notas |
| R02 · Reserva exclusiva | P0 | TC02 · Dos empleadas asignan la última pieza en paralelo | Una sola asignación válida. La otra sesión explica el conflicto y permite actualizar |
| R03 · Aumento durante empaque | P0 | TC03 · Subir de una empacada a dos | La nueva se empaca o queda explícitamente fuera de la entrega como pendiente. Nunca se cobran dos por entregar una |
| R04 · Alta tardía trazable | P0 | TC04 · Convertir manual a inventario con nota, sin nota y cancelando | Se conserva el origen y existe una acción válida, sin doble reserva. Cancelar no produce movimientos |
| R05 · Cierre protegido | P0 | TC05 · Reenviar una edición antigua después de entregar y liquidar | Servidor rechaza escritura, nota intacta y sin botón de recibir mercancía |
| R06 · Pago único | P0 | TC06 · Interrumpir respuesta después de guardar pago y volver a intentar | Un solo movimiento. Anticipo aplicado una vez y saldo conciliado |
| R07 · Postventa | P0 | TC07 · Devolver en otro mes una pieza pagada | Ajuste en periodo actual, mes cerrado intacto, sin nueva demanda automática |
| R08 · Captura IA | P0-IA | TC08 · Reenviar el mismo evento y recibir otra solicitud legítima de la misma variante | Un registro por intención validada. Ambigüedad a revisión sin reservar |
| R09 · Búsqueda | P1 | TC09 · Localizar pendiente fuera de primera página y volver desde detalle | Resultado correcto con antigüedad original. Se conservan filtros y posición |
| R10 · Interacción móvil | P1 | TC10 · Retrasar carga secundaria, abrir menú y seleccionar otra clienta | Interacción disponible y ninguna respuesta tardía reemplaza la selección |
| R11 · Aislamiento | P0 | TC11 · Intentar usar una reserva de otro negocio o con rol de consulta | Operación rechazada sin alterar saldo, inventario ni entrega |
| R12 · Preferencia orientativa | P0 | TC12 · La clienta pidió todo junto y hay dos de tres. Primero esperar y luego acordar una excepción | Mostrar la preferencia, permitir esperar o confirmar el envío parcial. Queda una pendiente |
| R13 · Consolidación | P0 | TC13 · Incluir dos solicitudes de distintas fechas en una salida y rechazar una pieza al entregar | Cada cantidad conserva origen. Rechazo registrado, cobro conciliado y decisión explícita sobre reprogramación |
| R14 · Parcial de proveedor | P0 | TC14 · Confirmar dos de tres y clasificar la tercera en espera, negada o cancelada | Dos siguen su curso. El expediente distingue el destino de la tercera sin doble conteo |
| R15 · Recepción física | P0 | TC15 · Confirmar tres, recibir dos, repetir comprobante y recibir una con otro comprobante | Ingresos de 2, 0 y 1. Reservas acumuladas 2, 2 y 3. Nada se puede empacar dos veces |
| R16 · Edición simultánea | P0 | TC16 · Dos sesiones modifican la cantidad del mismo artículo y guardan cajas distintas | Preservar ambas intenciones o mostrar conflicto recuperable. Nunca perder una caja silenciosamente |
| R17 · Recuperación | P0 | TC17 · Interrumpir tras confirmar en servidor el alta reservada, antes de recibir respuesta | Consultar el resultado y mantener una sola reserva vinculada. Si hubo rechazo definitivo, liberar solo esa reserva |
| R18 · IA y expediente | P0-IA | TC18 · Reprocesar la misma solicitud, cambiar revisión y comparar con captura manual de la misma variante | Un vínculo por origen. Mostrar posibles coincidencias. Dos confirmadas de tres y ninguna negada dejan una esperando confirmación |
| R19 · Permiso de revisión | P0-IA | TC19 · Probar perfil actual, revisor propuesto y consulta en BM y Catálogo | Solo se realizan tareas autorizadas en el negocio permitido, sin ampliar permisos financieros |
| R20 · Ruta vigente | P0 | TC20 · Abrir salida por $500 y abonar $200 desde otra sesión antes de aceptarla | Saldo de $300 o conflicto explícito. Parada y total de ruta conciliados |
| R21 · Cobro reportado | P0 | TC21 · Reportar $200, abonar otros $100 y cortar conexión durante rechazo del primero. En otra ejecución confirmar dos veces | Rechazo conserva los $100 y revierte solo $200. Confirmación reconoce $200 una sola vez en caja |
| R22 · Nota consolidada | P0 | TC22 · Combinar solicitudes de dos fechas y reimprimir. Aplicar anticipo y crédito del ejemplo de controles | Fechas de origen intactas y fecha principal según D08. Conciliar $750 con $650 de efectivo incluido anticipo y $100 de crédito |
| R23 · Continuidad | P0 | TC23 · Con IA apagada y luego sin respuesta, capturar tres piezas, recibir y entregar dos, cobrar y entregar la tercera después | El recorrido manual no espera a IA. Tras el primer cierre queda una pendiente. Tras el segundo, cero |
| R24 · Aislamiento | P0 | TC24 · En entorno de prueba confirmar, negar y corregir sugerencias de la beta. Reiniciar el asistente | El expediente, inventario, notas y caja no cambian por esos eventos. Las altas manuales permanecen accesibles |
| R25 · Calidad de propuestas | P0-IA | TC25 · Contrastar una muestra manual independiente con sugerencias, incluidas omisiones y ambigüedades | Medir discrepancias por campo, cobertura y tiempo. No avanzar sin umbrales acordados y resultados revisados |
| R26 · Corrección tardía | P0-IA | TC26 · Tras validar una propuesta en el futuro flujo asistido, corregir la fuente, desconectar y reconectar | Revisión visible sin sobrescribir la operación ni duplicarla. Una sugerencia descartada no genera alta |
| R27 · Selección en zona | P0 | TC27 · Preparar una ruta con dos clientas, una sin preferencia y otra con entrega conjunta | Ambas siguen accesibles. Mostrar el aviso donde corresponda. Ninguna salida se impone ni se bloquea por la zona o preferencia |
| R28 · Reasignación | P0 | TC28 · Dos clientas solicitaron la misma variante. Cambiar la destinataria de la única pieza bajo las condiciones que se acuerden en D02 | Una sola asignación física. Se conservan ambas solicitudes y el historial del cambio. Verificar resolución de la primera según D02 |
| R29 · Faltante | P0 | TC29 · Se buscan tres, hay dos. Comparar búsqueda en curso y búsqueda terminada sin conseguir la tercera | Conservar tres solicitadas, dos entregables y el destino explícito de la tercera. No deducir de la entrega si terminó la búsqueda |
| R30 · Ruta suspendida | P0 | TC30 · Empacar, suspender la salida antes de partir y reprogramar | No registrar entrega ni consumo por entrega al suspender. Localizar las piezas y evitar duplicarlas. Validar tratamiento de caja y nota según D10 |
| R31 · Selección libre | P0 | TC31 · Cinco disponibles. Seleccionar tres, esperar y volver a elegir tres | Ninguna nota al esperar. Solo tres en la entrega confirmada. Dos siguen disponibles para la clienta |
| R32 · Volver a ofrecer | P0 | TC32 · Negar, buscar por variante, ofrecer de nuevo y probar aceptación y rechazo | Se conserva el origen. Ofrecer no reserva ni cobra. Al aceptar hay una sola intención activa |
| R33 · Error de empaque | P0 | TC33 · Administración retira una pieza marcada por error de una caja de cinco | Cuatro siguen empacadas. La retirada se localiza o queda por verificar. Caja, nota y ruta concuerdan |
| R34 · Sin ubicación | P0 | TC34 · Retirar del paquete una pieza extraviada y después localizarla | No liberar stock ficticio. Permitir resolver y reservar una vez al encontrarla |
| R35 · Destinataria | P0 | TC35 · Reasignar una pieza con anticipo y repetir cambiando la clienta de la entrega completa | Mostrar por separado ambas operaciones, revisar cuentas y no transferir dinero implícitamente |
| R36 · Etapa avanzada | P0 | TC36 · Rectificar una entrega capturada por error y comparar con una devolución real tras cierre | Historial y mes cerrado conservados. Ajuste según hecho real. Sin reingreso físico ficticio ni doble reembolso |
| R37 · Permiso y concurrencia | P0 | TC37 · Perfil operativo solicita corrección, administración revisa y otra sesión modifica la caja | Revisar versión actual, conservar intención y permitir resolver sin sobrescribir cambios ajenos |
| R38 · Interrupción | P0 | TC38 · Interrumpir y reanudar una corrección tras registrar parte del cambio | Mostrar pendientes de conciliación. Una sola aplicación de cada movimiento y resultado visible en bitácora |
| R39 · Edición rápida | P0 | TC39 · Cambiar solo venta sin proveedor ni costo, luego solo costo | El otro importe no cambia. Costo desconocido no genera utilidad ficticia. Catálogo intacto |
| R40 · Compra mixta | P0 | TC40 · Comprar dos a $180 y una a $210, vender a $300 cada una | Costo $570, venta $900 y diferencia $330. Editar una sin afectar las demás |
| R41 · Regreso de variante | P1 | TC41 · Consultar artículo antes negado y otro similar de distinta marca | Grupos distintos, visible la diferencia. Sin contacto ni reserva automáticos, respetar rechazo |
| R42 · Dos etiquetas 1/1 | P0 | TC42 · Reprogramar A de la semana pasada y sumar B de otro pedido | Una visita con dos bolsas identificadas. Sin ordinal antiguo visible después del reetiquetado |
| R43 · Llegada anticipada | P0 | TC43 · Añadir a bolsa existente o abrir una segunda para la misma nota | Una o dos bolsas según elección. Actualizar impresiones afectadas. Cobrar una sola vez |
| R44 · Control de carga | P0 | TC44 · Cotejar A dos veces y luego una bolsa de otra visita en la hoja impresa | La casilla de B sigue vacía. Identificar la faltante por código sin usar celular |
| R45 · Cambio tardío | P0 | TC45 · Tras numerar dos bolsas, añadir C o retirar B | Lista revisada y marcas antiguas identificadas para sustitución. Sin renumerar en silencio después de partir |
| R46 · Sin escáner | P0 | TC46 · Cotejar dos códigos con hoja de salida y entregar solo una bolsa | Identificar cuál sigue en custodia. Sin cierre ficticio de la segunda |
| R47 · Otra visita | P0 | TC47 · Misma clienta con tres bolsas, una destinada a otra dirección o semana | Solo las dos seleccionadas para esta visita integran su total |
| R48 · Venta bajo costo | P0 | TC48 · Bajar venta por debajo del costo y comparar perfiles | Advertencia, autorización y trazabilidad según política vigente. Sin alterar precios ajenos |
| R49 · Apartado temprano | P0 | TC49 · Imprimir con una sudadera y cantidades finales desconocidas. Añadir dos prendas tras el corte | Nombre legible y mismo código, sin ordinal ni conteo fijo. Tres prendas, bolsa abierta, sin nota ni salida automática |
| R50 · Reimpresión | P0 | TC50 · Simular papel agotado y reintentar la etiqueta de la misma bolsa | Un ID y una bolsa. No duplicar reserva, prenda ni salida |
| R51 · Carga sin pantalla | P0 | TC51 · Preparar de noche dos bolsas para cargar y una retenida. Entregar solo papel al repartidor | La hoja identifica las dos correctas y permite detectar una ausente. La retenida sigue en almacén |
| R52 · Cambio después de imprimir | P0 | TC52 · Añadir una pieza a una bolsa abierta y luego abrir otra para la visita | La primera conserva su identificación. Sustituir la hoja y marcas afectadas si cambia la composición de la visita |
| R53 · Sin bolsa inicial | P0 | TC53 · Identificar ropa doblada y trasladarla a su primera bolsa usando la misma etiqueta | Un paquete en preparación, una reserva por pieza y cero salidas hasta cierre y selección |
| R54 · Cambiar envoltorio | P0 | TC54 · Reimprimir dos veces tras pasar de una bolsa chica a una mayor. Repetir con paquete cerrado | Mismo ID y QR, mismas piezas, cierre y reservas. Sin paquete ni nota extra. Cotejar que solo viaje una etiqueta vigente |
| R55 · Cobertor | P0 | TC55 · Agregar un cobertor al mismo paquete o enviarlo en otro. Si estaba cerrado, revisar contenido antes de cerrar de nuevo | Una unidad si todo viaja junto, dos códigos diferentes si se separa. Una sola asignación del cobertor y control de salida actualizado |

## Cómo validar

- Probar aritmética y transiciones por unidad, contratos y conflictos en integración, recorrido completo en navegador y aceptación por rol. Comparar interfaz, registros persistidos, bitácora, inventario y movimientos financieros después de cada reintento.
- Medir antes y después con igual dispositivo, red y volumen. Comparar caché fría y caliente con una y tres pestañas. Registrar tiempo hasta poder interactuar, latencia de selección, errores, lecturas y recargas. Reportar tamaño de muestra, mediana y p95. Verificar Safari en iPhone físico además de pruebas automatizadas.
- Para cada ejecución conservar ID de caso, versiones exactas de Web y API, precondiciones, entorno, resultado real, evidencia anonimizada y defecto vinculado. Separar simulaciones de pruebas integrales.
- Antes de cada piloto completar casos positivos y negativos por requisito crítico de su alcance, resolver fallos críticos, comprobar recuperación y obtener aceptación de operación. El número de casos escritos no mide aprobación.

## Evidencia de fase 01 · 26 de diciembre de 2026

Web 365707f · Node 24.24.0 · Jasmine Core con esbuild en memoria · **32 pruebas existentes aprobadas, cero fallos**. Se ejecutaron cinco archivos de src/app/core sin modificar sus casos.

- order-financials.spec.ts
- accounting-period.spec.ts
- inventory-allocations.spec.ts
- supplier-operation-state.spec.ts
- delivery-inventory-sync.spec.ts

Incluyen el reconocimiento de recepción parcial, el bloqueo de cierre por sincronización pendiente y la separación de la devolución posterior de la venta original. Son pruebas de lógica de 2.x. No acreditan la captura física de cantidades en la interfaz ni la ejecución de TC01–TC17 de BM 3.0.

El intento con Karma no ejecutó pruebas por falta del binario Chromium. Quedan pendientes en navegador las cinco suites y las de order-closure y orders.service.incremental, además del recorrido móvil y la integración con API y Firestore.

## Revisión del 27 de diciembre de 2026

**70 pruebas de lógica aprobadas, cero fallos** en Node 24.24.0 con Jasmine Core y esbuild en memoria. El total incluye las 32 anteriores y 38 casos de period-return-adjustments, profit-audit, product-sales y finance-ledger. Se usó el árbol Web 2.8.1. Los nueve archivos de pruebas y los módulos de cálculo revisados no figuran entre los cambios del hotfix 2.8.2. No se ejecutó la suite completa en esa versión.

Se midieron por separado [normalizaciones del índice](01-CONTROLES.md) con 50, 1,000 y 5,000 pedidos ficticios. TC01–TC22 son escenarios de aceptación diseñados para BM 3.0 y permanecen pendientes de ejecución integral.

# Fase 02 · Precios por operación, demanda no surtida y paquetes

[Plan maestro](README.md) · 27 de diciembre de 2026 · Propuesta para validar en prototipo, sin cambios funcionales

## Principio de diseño

Mostrar primero la acción habitual y abrir el detalle cuando aporte una decisión. La captura manual funciona sin IA, sin crear una ficha de proveedor y sin llenar campos ajenos al cambio. Evitar una pantalla de excepciones para cada combinación. Una solicitud describe lo que se pidió, el abastecimiento describe cómo se consiguió y la entrega describe lo que salió.

## D11 · Cambiar costo y venta de forma independiente

**Vista de operación.** Producto, variante, cantidad, precio de venta y situación. Tocar el importe abre «Precio de esta venta». Para perfiles autorizados, «Costo y compra» permite editar costo sin cambiar destinataria ni proveedor. «Más detalles» muestra proveedor, SKU, referencia, desglose por origen e historial. Cancelar vuelve al mismo producto.

| Decisión | Comportamiento propuesto |
|---|---|
| Solo se conoce la solicitud | Guardar con los datos disponibles. Proveedor por definir y costo desconocido son válidos. Mostrar margen pendiente, nunca convertir un costo desconocido en cero |
| Cambio de proveedor para el mismo producto | Mostrar el nuevo costo como sugerencia y conservar por defecto el importe acordado. Dar acceso directo a cambiarlo. Un cambio de proveedor no debe alterar el catálogo ni reenviar una compra |
| Cambio manual de venta o costo | Aplicar solo a las piezas elegidas. Conservar referencia, valor aplicado, autor y fecha. Mostrar margen bruto estimado a quien tenga permiso. Separar el cambio de precio futuro del catálogo |
| Compra dividida | Si dos unidades cuestan $180 y una $210, mostrar un renglón de tres y conservar dos orígenes. A $300 por unidad, venta $900, costo $570 y diferencia $330 antes de otros gastos. Poder corregir solo una |
| Sustituto parecido | Conservar ambas referencias. Solicitar aceptación antes de reemplazar la pieza original. No confundir similitud con identidad |
| Ya hubo compra, nota o pago | Mostrar impactos y ofrecer rectificación del movimiento relacionado. Un cambio de precio no borra anticipos. Mantener descuentos explícitos y evitar aplicarlos dos veces |

Si la tarea consiste en enviar una solicitud a un proveedor concreto, pedir el destino en ese momento. Si se conoce un costo pero no el proveedor, permitir capturarlo. Un costo pendiente queda visible en la revisión de rentabilidad. Definir con administración los requisitos de cierre. Para ventas bajo costo, conservar permiso y confirmación, evaluar motivo rápido sin texto libre obligatorio. La regla actual de la API exige además ocho caracteres. Modificarla requeriría una decisión explícita de negocio.

## D12 · A quién volver a ofrecer

Una misma vista accesible desde la ficha de la clienta y desde el producto. Mantener cantidad sin surtir, fecha, variante, referencia original o foto, motivo y desenlace. Separar la búsqueda activa de las negativas conservadas para volver a ofrecer. No contar estas últimas como reserva, saldo ni venta.

1. Al recibir o consultar mercancía, mostrar «Interesadas» con dos grupos. Coincidencia exacta por identidad y variante verificadas, incluso con otro proveedor si el vínculo está confirmado. Alternativa por categoría, talla, color y atributos compatibles. Sin datos suficientes, permitir búsqueda manual.
2. Mostrar por qué coincide, qué cambió y precio anterior frente a actual. Ejemplo ficticio: «Pidió matrimonial azul, se negó 1. Llegó matrimonial azul de otra marca, $30 más».
3. Permitir marcar ofrecida, aceptada, descartada o no volver a ofrecer. Respetar cancelaciones y evitar insistir si ya se atendió o rechazó. No mandar mensajes automáticos. Al aceptar, vincular una única solicitud activa y comprobar existencia actual. Historial intacto.
4. Primer prototipo con filtros y relaciones verificadas. La IA en beta podrá sugerir similitudes posteriormente y nunca será requisito.

## D13 · Una identidad por paquete, un conteo por visita

### Evidencia del flujo actual

En [PedidoDetalle](../../src/app/features/pedidos/pedido-detalle.ts#L4734-L4739) la numeración depende de cajas del pedido. El [texto visible](../../src/app/features/pedidos/pedido-detalle.ts#L6605-L6616) usa cuatro caracteres finales del ID y contempla 1/1 como valor de respaldo. El [QR actual](../../src/app/features/pedidos/pedido-detalle.ts#L6730-L6747) incluye pedido, paquete y datos de la impresión. La [parada](../../src/app/services/route-runs.service.ts#L285-L354) reúne pedidos y suma cantidades. Dos pedidos individuales pueden producir dos 1/1 válidos para sus pedidos pero engañosos para la visita. También queda obsoleto un 1/1 si se agrega una bolsa al mismo pedido. Reutilizar los identificadores exige validar el lector y la unicidad de registros anteriores.

### Flujo inmediato · Identificar desde la primera prenda

**Confirmado por operación.** Hay cortes semanales. El equipo a veces coloca la etiqueta sin despegar sobre ropa doblada y otras veces empieza directamente en bolsa. El tamaño final puede cambiar. Se empieza a apartar incluso sin conocer todas las llegadas. Habitualmente el equipo prepara la mercancía por la noche y el repartidor la carga por su cuenta sin utilizar la aplicación. El modelo de impresora y el papel compatible siguen sin verificarse.

1. Desde la clienta elegir «Iniciar paquete e imprimir nombre». Si ya tiene paquetes en preparación, mostrar su contenido y ofrecer continuar uno, reimprimir o iniciar otro.
2. Crear una sola identidad antes de imprimir. La etiqueta puede acompañar ropa doblada o una bolsa. Mientras se prepara, las prendas están apartadas y localizables. Imprimir no confirma empaque final, no genera nota y no incorpora el paquete a la ruta.
3. Añadir las piezas al mismo paquete durante la semana o entre cortes. Al terminar, revisar contenido y cerrar el paquete para que se pueda seleccionar en una salida. La aplicación no necesita conocer el tipo ni el tamaño de bolsa.
4. Al preparar la visita por la noche, seleccionar las bolsas que sí van y dejar juntas las de la misma entrega. Propuesta sin comprar equipo: hoja de carga por visita con nombre, cantidad esperada y una casilla por código. Si la visita incluye varias bolsas, se puede añadir una marca removible de grupo con el total y la posición. Consultar esa misma hoja al entregar.
5. Las bolsas abiertas o retenidas quedan fuera de la zona de carga. Los cambios posteriores los resuelve el equipo responsable antes de la salida con revisión de la hoja y marcas. Si hay diferencias, el repartidor identifica el código y lo comunica sin operar el sistema. Validar con el equipo quién atiende una diferencia cuando carga solo.

Ejemplo de hoja para una visita: «María A. · Zona Centro · 2 bolsas · □ BM-4821 · □ BM-7294». Una tercera bolsa que sigue esperando en almacén no aparece en esa visita. Empezar con el formato disponible y verificar legibilidad real antes de adoptar rollos pequeños.

### Cambio de bolsa y reimpresión · 28 de diciembre

**Criterio de diseño.** El código identifica el conjunto de mercancía que se prepara para salir junto. Cambiar el envoltorio no cambia la identidad. Mantener una única acción visible «Reimprimir etiqueta» en la ficha del paquete, abierto o cerrado, sin pedir otra captura, modificar piezas, reservar otra vez ni alterar el cierre. Usar el mismo código y QR de identificación. Una copia impresa nunca cuenta como una unidad adicional.

| Situación | Acción | Resultado |
|---|---|---|
| Sudadera doblada | Mantener el papel protector y sujetar la etiqueta al separador del conjunto | Una preparación identificada, cero paquetes listos |
| La ropa pasa a una bolsa | Pegar la etiqueta original si se conserva | Mismo paquete, sin recaptura |
| La etiqueta ya estaba pegada y se necesita una bolsa mayor | Trasladar todo y reimprimir si hace falta. Retirar o inutilizar la etiqueta anterior antes de reutilizar la bolsa | Un solo código activo. Si solo cambia el empaque físico, no hay que reabrir |
| Se incorpora un cobertor y cabe todo en una bolsa mayor | Agregar el cobertor al mismo paquete. Si estaba cerrado, reabrir, revisar y volver a cerrar | Una unidad para reparto, con contenido actualizado |
| El cobertor viaja aparte | Crear otro paquete con código propio y asignar únicamente su contenido | Dos unidades si salen en la misma visita. Actualizar el control de salida |

**Método físico a probar.** Un espacio separado por paquete, con identificación visible desde arriba. Usar una charola o separador reutilizable si las prendas esperan sin bolsa. Pegar la etiqueta al decidir el envoltorio final. Evitar papel suelto entre pilas. Ningún paso requiere registrar la charola ni comprar material. Si queda una etiqueta duplicada, verificar el contenido antes de cargar y retirar la copia sobrante.

### Diseño propuesto

| Elemento | Contenido y vigencia |
|---|---|
| Identificador de paquete | Único, permanente y distinto del pedido o posición. QR con identificador opaco y código legible con control de duplicados. El código corto actual por sí solo no basta |
| Etiqueta base | Disponible desde la primera prenda. Nombre grande, referencia para distinguir homónimas, código de bolsa y QR. Sin ordinal, cantidad de piezas, contenido, estado, saldo ni fecha de ruta. Sustituir si cambia la identidad impresa |
| Lista de entrega de la parada | Clienta, destino y visita concreta, con las bolsas seleccionadas por identidad. Solo contar las activas asignadas a esa entrega. Mantener separadas otras direcciones, fechas, negocios y salidas. Nunca agrupar por nombre solamente |
| Identificación de salida | El equipo de empaque deja lista por la noche la hoja impresa con códigos, casillas y total por visita. Si se necesita numeración en cada bolsa, imprimir adhesivos pequeños con referencia de visita, revisión y posición 1/2, 2/2. Cubrir el contador anterior sin tapar el QR |
| Nota y caja | Una o varias notas pueden acompañar una salida. El vínculo de contenido indica qué cantidades van en cada bolsa. Calcular saldo por documento una vez, aunque abarque varias bolsas |

**Caso de aceptación.** La bolsa A se queda en almacén el viernes. Conservar su identidad al retirarla de la salida suspendida. La semana siguiente se prepara B. Al seleccionar ambas para la misma visita, la lista marca dos esperadas. Si A lleva 1/1 impreso, cubrirlo con 1/2 y etiquetar B como 2/2. Si la impresora no admite adhesivos, reimprimir las etiquetas afectadas y retirar las viejas. Un cambio en la app no corrige el papel.

**Si llega otra pieza.** Ofrecer «Añadir a bolsa existente», «Crear otra bolsa» o «Dejar pendiente». Si se abre A, validar el recuento y sustituir su etiqueta cuando cambie el detalle impreso. Si se crea C antes de partir, cambiar la revisión de la lista y renovar todos los ordinales afectados, incluso los ya impresos. Mostrar qué etiquetas siguen pendientes de reemplazo. Si el vehículo salió, gestionar alcance o nueva salida mediante corrección explícita, sin cambiar silenciosamente lo que lleva el repartidor.

**Verificación en carga y entrega.** El flujo inicial admite cotejo manual. El [lector de almacén](FUTURO-LECTOR.md) es una idea independiente. Validar identidad y pertenencia a la visita. Escanear A dos veces deja una de dos verificadas. Ante bolsa faltante, mostrar el código y permitir localizar, retirar de la salida con recálculo o registrar incidencia. Un QR viejo identifica la bolsa por el vínculo original verificado, nunca por su ordinal. Ante coincidencia ambigua, revisar y reetiquetar. Sin escáner, cotejar códigos legibles en lista impresa o móvil. Si se pierde conexión, mostrar la revisión disponible y conciliar antes de declarar estado definitivo. Una entrega parcial conserva la custodia de la bolsa restante.

## Referencias para el diseño

- [Odoo · Tarifas de proveedor](https://www.odoo.com/documentation/19.0/applications/inventory_and_mrp/purchase/products/pricelist.html) y [Dynamics 365 Commerce · Cambio de precio por transacción](https://learn.microsoft.com/en-gb/dynamics365/commerce/pos-pricing-functions).
- [Dynamics 365 · Artículos similares](https://learn.microsoft.com/en-us/dynamics365/commerce/shop-similar-description). La recuperación de solicitudes sin surtir es una propuesta de BM.
- [GS1 · Identificación de unidades logísticas](https://support.gs1.org/support/solutions/articles/43000734387) y [Dynamics 365 · Contenedores por envío](https://learn.microsoft.com/en-us/dynamics365/supply-chain/warehousing/small-parcel-shipping). Se adopta el principio de identidad individual. El identificador interno propuesto no se presenta como SSCC oficial.

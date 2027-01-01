# Base Mayorista 3.0 · Plan maestro v1.0

Actualizado el 28 de diciembre de 2026 · Propuesta en revisión · Fase 02 iniciada · Validaciones de fase 01 abiertas

**Resultado esperado.** Si una clienta pide tres sábanas y solo llegan dos, el equipo podrá entregar y cobrar dos. La tercera seguirá visible tanto en su expediente como en la lista de pendientes, con responsable, antigüedad y siguiente acción. Cuando llegue, se podrá incluir junto con productos nuevos sin copiar la solicitud ni reabrir la nota anterior.

BM 3.0 es el nombre de la iniciativa. Web, API y contratos mantienen su [versionado independiente](../VERSIONING.md).

## Regla transversal · Libertad de operación y corrección

El equipo selecciona piezas y cantidades al preparar cada salida. Preferencias, fechas y rutas sirven para decidir. La aplicación protege la consistencia de inventario y dinero y ofrece una vía de corrección administrativa en cada etapa. Revisar la [guía de acciones y correcciones](02-CORRECCIONES.md) antes de diseñar pantallas, permisos y pruebas.

Consultar también [precios por operación, demanda no surtida y paquetes](02-PRECIOS-Y-PAQUETES.md) antes de diseñar captura, impresión y reparto.

## Condición de diseño · Asistente en beta

La operación de BM 3.0 debe funcionar con la IA apagada, lenta o equivocada. El equipo puede capturar una solicitud manual, gestionar faltantes, recibir, empacar, entregar, cobrar y procesar devoluciones sin esperar al asistente. El primer prototipo y el primer piloto operativo deben demostrar el recorrido manual completo.

El asistente sigue en desarrollo y validación. Su disponibilidad técnica y sus pruebas internas no acreditan precisión en el negocio. Diseñamos desde ahora el [vínculo opcional](02-OPERACION.md#asistente-en-beta), manteniendo separadas la evaluación experimental y la autorización para incorporar sugerencias. La beta no modifica pedidos reales. Ninguna fecha del piloto habilita automáticamente la integración.

## Guía para continuar

1. Consultar la [auditoría de Web y API](01-AUDITORIA.md) y actualizar las referencias si cambió main.
2. Revisar las [decisiones de negocio y el recorrido móvil](02-OPERACION.md) con ventas, compras, empaque, reparto y administración.
3. Usar la [matriz de requisitos y pruebas](07-PRUEBAS.md) para verificar qué falta demostrar.

Este directorio reúne las decisiones transversales. El [plan de IA](https://github.com/AlfonsoCorona1996/Base_Mayorista/blob/main/docs/base-mayorista-ai/MASTER_PLAN.md) conserva la definición de extracción, revisión y pilotos. Si ambos planes difieren, documentar el conflicto antes de cambiar el contrato entre sistemas.

## Alcance

- **BM 2.x.** Seguir corrigiendo riesgos actuales de cantidades, permisos, empaque y carga con pruebas propias. Registrar por separado qué llegó a producción.
- **BM 3.0.** Gestionar solicitudes nuevas, abastecimiento, reservas, entregas, notas, cobros y postventa por clienta y negocio. Preservar descuentos, promociones, anticipos y trazabilidad.
- **Fuera del alcance inicial.** Migrar históricos, recalcular meses cerrados, sustituir infraestructura o conceder a IA autonomía para cobrar, reservar o despachar.

## Etapas y criterios de salida

| Fase | Responsable propuesto | Evidencia para avanzar |
|---|---|---|
| 00 · Gobierno | Dirección | Plan revisado, responsables confirmados y registro de decisiones abierto |
| 01 · Auditoría | Arquitectura y QA | Flujo actual trazado desde captura hasta cierre, inventario de escrituras y línea base de rendimiento |
| 02 · Reglas | Operación y dirección | Ejemplos resueltos para parciales, faltantes, cambios, anticipos y postventa |
| 03 · Arquitectura | Arquitectura | Límites entre módulos, contratos, permisos y recuperación de errores revisados |
| 04 · Datos | Backend | Relaciones, índices, costos y concurrencia demostrados con datos ficticios |
| 05 · Estados | Operación y QA | Cada transición tiene actor, condición, efecto, reversión y bloqueo comprensible |
| 06 · Experiencia móvil | Diseño y usuarios | Prototipo probado en captura, compras, empaque y reparto, con errores y conexión lenta |
| 07 · Calidad | QA | Cada piloto tiene sus propios requisitos críticos, casos positivos, fallos y evidencia prevista |
| 08 · Ejecución | Líder técnico | Historias ordenadas con dependencias, pruebas y mecanismo de desactivación |
| 09 · Construcción | Desarrollo | Primer flujo manual integral aislado sin IA con datos ficticios, desde solicitud hasta segunda entrega |
| 10 · Validación | QA y operación | Conciliación de piezas y dinero, regresión 2.x y aceptación por rol |
| 11 · Piloto | Dirección y soporte | Cohorte autorizada, métricas revisadas y recuperación ensayada antes de ampliar |

Las fases 04 a 07 pueden iterar juntas. El primer prototipo debe resolver el caso de tres sábanas antes de extender el diseño a todas las pantallas. Revisar diseño y riesgos al terminar 08 antes de programar funcionalidades.

## Transición y riesgos

| Riesgo | Prevención propuesta | Señal para detener el piloto |
|---|---|---|
| Doble reserva entre versiones | Un único flujo responsable por solicitud y control de concurrencia compartido | Una pieza asignada dos veces |
| Pendiente invisible | Conciliar cantidades por solicitud y comparar expediente con lista global | Diferencia sin explicación |
| Cobro duplicado o pérdida de anticipo | Identificador único por operación y consulta del resultado al reintentar | Diferencia de saldo |
| Regresión móvil | Medir carga y respuesta con varias pestañas y red lenta | Bloqueo que impida continuar o recuperar una tarea |

Los pedidos abiertos de 2.x terminarían en su flujo original. Antes del piloto definir cómo visualizar ambos flujos sin duplicar saldos ni reservas. Si se pausa, detener nuevas altas 3.0, conservar acceso a movimientos existentes y conciliar operaciones en curso antes de reanudar. No revertir pagos o existencias borrando documentos.

## Seguimiento

| Fecha | Avance | Próximo hito |
|---|---|---|
| 2026-12-26 | Plan v1.0, auditoría parcial, decisiones propuestas y pruebas diseñadas | Trazar reserva, pago y devolución en ambos repositorios y resolver D01–D03 |
| 2026-12-26 | [Trazado de fase 01](01-TRAZADO.md), D07 y TC14–TC17. 32 pruebas de lógica 2.x aprobadas | Validar D07, integración y rendimiento antes de cerrar auditoría |
| 2026-12-27 | [Controles entre IA, operación y caja](01-CONTROLES.md), 70 pruebas 2.x y medición del índice. D08–D09 y TC18–TC22 | Validar D07 con compras, D08 con administración y D09 con dirección. Completar ensayos de integración y medición móvil |
| 2026-12-27 | IA en beta. Se separan el piloto manual y la evaluación del asistente | Probar continuidad y aislamiento TC23–TC24 antes del piloto manual. TC25–TC26 corresponden a la integración futura |

Cada revisión debe indicar fecha, responsable, evidencia y preguntas abiertas. Para decisiones aceptadas registrar en decisions/ el contexto, alternativas, motivo, impacto, fecha y quién aprobó. Vincular los PR de ambos repositorios por requisito. Mantener datos reales de clientas, chats, credenciales y evidencia sin anonimizar fuera de GitHub.
| 2026-12-27 | [Fase 02 · Bloque 1](02-OPERACION.md#bloque-1--operación-confirmada-el-27-de-diciembre). Selección por zona, cambios de destinataria, búsqueda y ruta suspendida. TC27–TC30 diseñados | Precisar alcance de entrega completa, condiciones de reasignación, cierre del faltante y reprogramación antes de aprobar D01, D02, D07 y D10 |
| 2026-12-27 | [Decisión de diseño sobre flexibilidad](02-CORRECCIONES.md). Se corrigen TC12 y TC27 y se proponen TC31–TC38 | Probar selección parcial, negadas y corrección de caja sin depender de IA |
| 2026-12-27 | D11–D13 y TC39–TC48 propuestos | Validar precios independientes, recuperación de demanda y una entrega con dos bolsas de semanas distintas |
| 2026-12-27 | [D13 · Identificación desde la primera prenda](02-PRECIOS-Y-PAQUETES.md) y TC49–TC52. El repartidor carga sin app | Validar con bolsa y papel reales. [Estación de lectura futura](FUTURO-LECTOR.md) fuera del piloto y sin compra prevista |
| 2026-12-28 | [D13 · Identidad del paquete independiente de la bolsa](02-PRECIOS-Y-PAQUETES.md) y TC53–TC55 | Ensayar ropa doblada, cambio de bolsa y división física con un cobertor |

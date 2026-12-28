# Base Mayorista — cierre operativo de 2026
Proyecto Firestore: `base-mayorista`. Negocio: **bm**, nunca catálogo.
El objetivo no es descartar ventas ni cobrar de nuevo, sino regularizar pedidos y
reiniciar únicamente las existencias a partir del inventario físico.

## 1. Obtener el plan de solo lectura
En el frontend local, con una credencial Firebase ya autorizada (no copiarla al
chat ni a GitHub), y sin otros cambios en curso:

```powershell
git fetch origin ops/year-end-2026-reset-audit
git switch --track origin/ops/year-end-2026-reset-audit
node --test scripts/year-end-reset-plan.test.mjs
npx tsx scripts/plan-year-end-reset-2026.ts --credentials "<RUTA_LOCAL_AUTORIZADA>"
```

Si la rama ya existe localmente, usa `git switch ops/year-end-2026-reset-audit`
y trae sus últimos commits. No descartar cambios locales ni compartir el
archivo de credenciales. El plan no acepta --apply ni --execute, no escribe en
Firestore y no termina cerrando nada. Los archivos locales tienen permisos
restringidos; compartir únicamente `summary.json` o el resumen de consola.

## 2. Interpretar el resumen
- `readyForReview`: solo true si no hay excepciones y los importes globales
  y mensuales calculados por el auditor financiero no cambian en la simulación.
- `blockerCounts`: saldos guardados o calculados, créditos, incidencias,
  devoluciones sin resolver, conciliaciones con diferencias, cobros por verificar,
  reservas huérfanas, documentos sin ámbito y rutas/embarques abiertos.
- `planFingerprint`: huella del plan, no autorización de escritura.
- `productionWrites`: siempre 0.

## 3. Reglas para la ejecución posterior (no implementada en el plan)
1. Suspender pedidos, recepción, devoluciones y operaciones de inventario mientras
   se ejecuta el reset. Obtener respaldo verificable en almacenamiento privado.
2. Revisar el plan y excepciones con el administrador. Si hay un saldo registrado,
   NO regularizarlo automáticamente ni cambiar dinero o registrar pagos.
3. Aplicar exclusivamente a los registros BM enumerados en el plan, validando
   versiones y volviendo a comparar los totales. Si hay cambios concurrentes,
   generar un plan nuevo. Registrar evento administrativo por pedido y movimiento
   de ajuste de inventario, no de venta. Liberar reservas activas sin inventar
   consumos; conservar asignaciones históricas y movimientos.
4. Cierre administrativo de pedidos no cancelados/no devueltos con saldo cero:
   estado closed, entrega delivered, customer_payment_status collected,
   collection_status paid. Mantener fechas reales, precios, costos, cantidades
   de artículos, totales, paid_at, fecha de creación y settlement_status.
   Si se registra una fecha de entrega por cierre administrativo y no existe
   fecha anterior, identificarla expresamente como estimada.
5. Borrar documentos de existencia actual `inventory_items` solo después de
   respaldar y retirar reservas/operaciones elegibles. No borrar catálogo,
   clientes, historial de devoluciones, movimientos, créditos, egresos, cuentas,
   cortes, retiros, periodos, libro mayor ni eventos de cobro.
6. Comprobar que quedan cero pedidos elegibles abiertos, cero reservas y cero
   existencias BM, y que ventas/ingresos/utilidad por periodo, saldo de socios,
   fechas de cobro y registros financieros se mantuvieron intactos.

Si un pedido se regulariza de activo a cerrado su **proyección operativa** puede
pasar de en proceso a liquidada. Eso no debe confundirse con una nueva venta,
un nuevo cobro ni un retiro de ganancia. Las salidas y embarques mixtos se revisan
por separado, sin cerrar rutas del otro negocio.

El ejecutor de producción debe prepararse a partir del resultado real del plan,
no de datos simulados.

# Candidata 2.10.0

La plantilla de actividad era idéntica en 2237c61 y 34225e5. El historial de main avanzó desde 2.8.0 sin integrar la candidata. El diagnóstico de 2.8.1 se incorporó por separado. No se conoce qué despliegue mostró antes la versión nueva.

## Integración

Primer padre 34225e5 (2.9.1). Segundo padre dca77f5 (#84). Conservar ambos al integrar para evitar repetir los cambios. La rama acumulada contiene estas piezas.

| FIX | Procedencia | Función |
| --- | --- | --- |
| 01, 02, 03 | #60, #59, #61 vía #68 | Recepción después de entrega, arranque y conexión al cambiar de pestaña |
| 04, 05, 07–08 | #62–64 vía #68 | Cierre, editor móvil e Inicio |
| 09, 10, 11 | #65–67 vía #68 | Preparación del detalle, conciliación, devoluciones y teclado |
| 12 | f9ed78d | Consolidación anterior. Evitar reaplicar los nueve PR |
| 13, 14 | 773e814, 0d31c93 | Bitácora, permisos, validación de renglones y cierre simultáneo |
| 15, 16, 17, 18D | a9e1108, 06074aa, d8ddedc, 6243720 | Lecturas, fotos, catálogo y variantes |
| 19, 20 | 886b253, be77cab | Reintento de arranque e historial acotado |
| 21, 22, 23 | bcdf17c, 73bd6f1, fea3577 | Liberación de escuchas, historial y editor móvil |
| 24, 25A | 3cd2872, dca77f5 | Recepciones tardías y trazas de arranque |

Se excluyen experimentos 18E–G y PR independientes de menú y etiquetas. Los seis conflictos se resolvieron con el arranque integrado de #84. Se registra retry al reintentar. El análisis comercial deja de bloquear Inicio y cambiar de pestaña ya no provoca una recarga automática. Se mantienen fecha de notas, cabecera móvil, base financiera histórica, reglas y módulo BM-AI de main.

## Antes de publicar

1. Actualizar con main y ejecutar npm ci y npm run test:release en la revisión final. npm run build comprueba versión, conexión de la bitácora e índice local. Estos controles no garantizan el estado de producción.
2. Ejecutar las pruebas del emulador según scripts/emulator/README.md. Confirmar en Firebase que el índice de colección orders con business_id ASC y status ASC está READY. Si falta, preparar solo ese índice antes del frontend.
3. En staging verificar permisos, entrega, cierre y devolución con datos de prueba. En Safari físico revisar arranque, teclado, cambio a WhatsApp, empaque, notas y filtros de bitácora. Verificar solicitudes por fecha y reportes.
4. Tras publicar, comparar version.json y el SHA desplegado con main. Si existe una regresión, restaurar el despliegue anterior de frontend sin modificar datos. Actualizar las ramas pendientes desde main antes de su integración.

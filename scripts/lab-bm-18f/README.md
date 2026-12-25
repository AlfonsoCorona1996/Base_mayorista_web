# FIX 18F · Prueba de búsqueda con pestañas simultáneas

Solo para dos builds locales descartables. El arranque normal deja desactivado el buscador experimental. El script no inicia servidores ni prepara datos.

## Preparación

1. Aplicar `git apply scripts/lab-bm-18f/batch.patch` solo en la copia experimental antes de compilarla. Preparar la rama de la PR 75 en 127.0.0.1 puerto 9200 y una copia desechable con el parche de este laboratorio en el puerto 9201. Usar la misma configuración de laboratorio descrita en scripts/lab_bm_history/HTTP.md de la PR 92 de Base_Mayorista. Ambos servidores deben devolver index.html para /main/* y pasar /__lab/bm-history al adaptador en 127.0.0.1 puerto 9318.
2. En ambos builds aislados usar el proyecto demo-bm, Firestore Emulator en 127.0.0.1 puerto 8888, el proveedor BM_HISTORY_LAB, una sesión BM simulada, acceso local de prueba y el router Angular expuesto como window.go(path). No publicar los builds. Para comparar, simular los mismos tiempos de autenticación y de API del tablero en ambos.
3. Cargar las 12,021 fichas sintéticas del adaptador, el proveedor demo y un pedido editable de prueba p0. La corrida de referencia usó 50 pedidos ficticios de cuatro piezas cada uno y 180 clientas simuladas.
4. Usar Node con Playwright y Chromium disponibles. La variable CHROME_BIN permite seleccionar el ejecutable. Ejecutar desde la raíz del frontend.

```sh
node scripts/lab-bm-18f/compare.cjs
```

## Lectura de resultados

Cada escenario abre un contexto nuevo. Las pestañas de ese contexto comparten almacenamiento. La versión 0 usa lecturas individuales y la 1 agrupa los identificadores. Las cifras son observaciones locales de Chromium móvil a 390 × 844. Se desactivan la suspensión de temporizadores en segundo plano y el service worker. El perfil lento usa 75 ms de latencia, 750,000 bytes/s de bajada, 250,000 de subida y CPU ralentizada cuatro veces.

- dash mide milisegundos de navegación hasta que aparece la primera tarjeta KPI. La sesión y las API externas se simulan.
- first mide milisegundos desde la escritura de Abrigo hasta que aparece el código del primer resultado. Incluye la espera de escritura. cycles alterna MK00381 y Abrigo.
- before, warm y after miden el heap JS en MiB por pestaña después de recolectar basura, antes de buscar, tras la primera consulta y al terminar. Esto excluye el resto de la memoria del proceso.
- posts cuenta los POST del canal Listen durante las búsquedas, sumados sobre las pestañas. Incluye tráfico de transporte. No permite calcular lecturas facturadas.
- counts.search cuenta consultas HTTP al índice. Se exige una por búsqueda, una navegación inicial y cero errores de página o cierres inesperados.
- fallback, recovery y other miden en milisegundos la respuesta ante un fallo del índice en una pestaña, su recuperación y la búsqueda posterior en la otra. Firestore permanece disponible.

La consulta agrupada conserva el orden del índice y descarta fichas ausentes, ajenas o pendientes de validar. Antes de una integración real hay que verificar permisos e índices de Firestore con datos representativos. Una consulta puede leer hasta 20 documentos.

## Pruebas complementarias

- Con ambos servidores levantados, ejecutar `node scripts/lab-bm-18f/handover.cjs`. Esta prueba cierra la pestaña que envía los POST de Listen y pide un SKU diferente en la superviviente de 18E. Comprueba que esta envía tráfico y muestra el producto.
- Para aislar el costo local del índice, ejecutar `PYTHONPATH=/ruta/al/backend/scripts/lab_bm_history python3 scripts/lab-bm-18f/bench_tabs.py` en Linux. Usa un puerto efímero en loopback. Cada serie consta de 30 rondas de cuatro peticiones. La CPU y el máximo de memoria residente incluyen cliente y servidor Python en el mismo proceso. No incluyen Java, navegador ni el servidor de producción.

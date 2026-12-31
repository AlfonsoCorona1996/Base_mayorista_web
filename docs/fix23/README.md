# FIX 23 · Espacio visible y acciones de pedidos

Base #81. El recorte vertical completo de la captura original no se reprodujo en la candidata anterior. Se observaron dos problemas distintos en el laboratorio.

## Barra inferior

Con cuatro artículos, nombre largo y tamaño de letra raíz de 20 px, abrir el detalle en Productos y desplazarse hasta el final. Medir la posición superior de la barra menos la posición inferior del panel. Un resultado negativo señala que la barra lo cubre. El espacio fijo era insuficiente. Se observa la altura real de la barra, se reserva espacio para ella y el área segura, y se desconecta el observador al salir. La barra oculta queda fuera de la navegación por teclado.

## Editor y tarjetas

En horizontal de 844 × 390, con el campo de cantidad enfocado, simular un viewport visual de 190 px y desplazamiento superior de 25 px. Antes, el pie terminaba en 237 px, 22 px fuera del área visible. En este tamaño se conserva el desplazamiento en el cuerpo para que quepan las acciones. Con 175 px o menos, o en pantallas estrechas con 260 px o menos, el editor completo se desplaza para poder alcanzar los campos y el pie. El fondo mantiene la cobertura del área de la aplicación.

La estructura principal usa altura mínima dinámica con alternativa en vh. El detalle deja de exigir otra pantalla completa debajo del encabezado. Los diálogos del detalle combinan límites dinámicos con alternativas para navegadores antiguos. Los botones de disponibilidad permiten varias líneas, los selectores de talla y color usan al menos 16 px y los iconos principales de la ficha se dibujan con SVG incluso si falla la fuente externa. El resto de la aplicación aún depende de Material Symbols.

## CSS

Se retiraron reglas encapsuladas de clases ausentes de la plantilla y del componente, incluidas tarjetas anteriores y controles de cantidad antiguos. Se conservaron las variantes de tono dinámicas y los selectores de contexto. No se cambiaron los presupuestos del build.

## Resultados de laboratorio

Chromium 133 con Firestore local, sesión y catálogo simulados. Diferencia entre la barra y el final del panel al ampliar el texto. El botón de confirmación pasó de 35 a 44 px en las seis medidas.

| Resolución | FIX 22 | FIX 23 |
|---|---:|---:|
| 360 × 800 | −68 px | +17 px |
| 390 × 844 | −68 px | +17 px |
| 844 × 390 | −30 px | +12 px |
| 768 × 1024 | −57 px | +12 px |
| 1024 × 768 | −30 px | +12 px |
| 1440 × 900 | −30 px | +12 px |

En 15 combinaciones de ancho, alto y teclado simulado, la ficha quedó dentro del área visible, el fondo cubrió la pantalla y se alcanzó la acción principal sin desbordamiento horizontal del cuerpo. El pie del caso horizontal de 190 px terminó en 215 px. Al cerrar se liberó el bloqueo de desplazamiento. En 155 px de alto y en la variante estrecha de 240 px fue necesario desplazar la hoja. Dos intentos previos se detuvieron por tiempo de espera del panel inicial antes de entrar a Pedidos. La prueba final se completó en una instancia aislada.

La hoja de detalle compilada pasó de 127.66 a 110.95 kB. Sigue por encima del aviso de 96 kB. La suite Angular incluye una comprobación del pie antes del desplazamiento en horizontal. El proyecto no define un script de lint.

Pendiente probar Safari en iPhone físico con teclado nativo, barras dinámicas, zoom, rotación y nombres largos en pedidos de prueba. Estas mediciones no verifican el reinicio de Safari ni todas las combinaciones de permisos y estados de pedido.

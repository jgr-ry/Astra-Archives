# Módulo de hojas de cálculo (XLSX y CSV)

## Qué hace

- **Abrir y guardar XLSX** (`src/core/sheets/xlsx-read.ts`, `xlsx-write.ts`) en un *web worker*:
  valores, fórmulas, estilos (fuente, relleno, bordes, alineación, ajuste, sangría), formatos de
  número, combinaciones, anchos y altos, filas y columnas ocultas, paneles inmovilizados, zoom,
  color de pestañas, hojas ocultas, formato condicional, validación de datos (también de columnas
  enteras), filtro automático, tablas, notas, hipervínculos, nombres definidos (con ámbito y
  constantes), configuración de página y **gráficos DrawingML** (columnas, barras, líneas, áreas,
  circular y dispersión) que se leen y se escriben como gráficos reales de Excel.
- **CSV** con detección del separador (`;`, `,`, tabulador, `|`), de la coma o el punto decimal
  (también con comas de miles, «1,234.50») y de la codificación; al guardar se conserva el mismo
  estilo, con las fechas, horas y porcentajes como se ven y los números con 15 cifras.
- **Motor de cálculo** propio (`src/core/sheets/engine.ts`): 142 funciones con sus nombres en
  español (SUMA, BUSCARV, SI.CONJUNTO, BUSCARX, SUMAR.SI.CONJUNTO, fechas, texto…), separador `;`
  y coma decimal; grafo de dependencias con recálculo solo de lo afectado; referencias circulares
  detectadas; referencias estructuradas a tablas; funciones volátiles (F9). Como Excel, los
  números se comparan con 15 cifras significativas (0,1+0,2=0,3 es VERDADERO), una suma o resta
  que solo deja error binario da 0, y SUBTOTALES ignora las filas que oculta un filtro (con
  101-111, también las ocultas a mano), así que la fila de totales de una tabla suma lo visible.
- **Edición**: cuadrícula dibujada en canvas (solo lo visible: un libro de 160.000 celdas se abre
  y se recorre sin bloquear la interfaz), barra de fórmulas, cuadro de nombres (ir a celdas,
  rangos, nombres y tablas), autocompletar de funciones con su sintaxis, referencias coloreadas y
  elegidas con el ratón o con las flechas mientras se escribe una fórmula (Mayús amplía el
  rango), F4 para `$`, cierre automático de paréntesis, deshacer/rehacer (200 pasos). Tras
  escribir una fila con Tab, Intro baja a la columna donde se empezó. Ctrl ; escribe la fecha de
  hoy y Ctrl Mayús ; la hora (en teclado español, Ctrl Mayús , y Ctrl Mayús .).
- **Formato automático** al escribir: una fórmula en una celda sin formato toma el de Excel
  (fecha para HOY(), AHORA(), FECHA(), FECHA.MES()…; el de la primera celda con formato en
  operaciones y sumas, p. ej. =SUMA() de euros). Una fecha o un importe que no cabe en una
  columna de ancho estándar la ensancha al escribirlo o pegarlo, en vez de mostrar «########».
- **Formato**: fuente, tamaño, negrita, cursiva, subrayado, tachado, colores, bordes,
  alineación, ajustar texto, combinar, formatos de número (general, número, moneda, contabilidad,
  porcentaje, fecha, hora, fracción, científica, texto y códigos personalizados en español).
- **Datos**: ordenar por varias columnas, filtro automático (valores y condiciones), tablas con
  estilos y fila de totales, validación de datos (lista desplegable, números, fechas, longitud,
  fórmula), formato condicional (comparaciones, texto, duplicados, 10 mejores, promedio, barras de
  datos, escalas de color, fórmulas), nombres definidos, buscar y reemplazar en la hoja o el libro.
- **Filas y columnas**: insertar y eliminar (ajustando todas las fórmulas del libro, con `#¡REF!`
  si se borra lo referenciado), insertar/eliminar celdas desplazando, ocultar, ancho y alto,
  autoajustar con doble clic, inmovilizar paneles. Las filas sin alto propio crecen solas con la
  letra grande y el texto ajustado, como en Excel.
- **Copiar y pegar** con el portapapeles del sistema (texto y HTML para otras aplicaciones;
  fórmulas y formato dentro de Astra), cortar y pegar moviendo referencias, pegado especial
  (valores, fórmulas, formato, transponer, anchos), controlador de relleno con series (números,
  fechas, meses, días, textos con número), Ctrl D / Ctrl R.
- **Hojas**: añadir, renombrar (doble clic), duplicar, eliminar, mover (arrastrar), ocultar y
  mostrar, color de pestaña.
- **Gráficos** desde la selección, movibles y redimensionables, con diálogo de opciones.
- **Imprimir y exportar a PDF** con la configuración de página de cada hoja (orientación, papel,
  márgenes, escala o ajuste a una página, área de impresión, filas que se repiten, cuadrícula y
  encabezados) y los gráficos en su sitio.
- **Plantillas**: presupuesto mensual, factura, control de gastos, horario semanal y ventas por
  mes (`src/core/sheets/templates.ts`), disponibles en el inicio.

## Pruebas

- Unitarias (`tests/sheets/`): fórmulas y funciones, motor, ida y vuelta XLSX (estilos,
  validación, formato condicional, tablas, gráficos, nombres), operaciones de edición (insertar y
  eliminar filas, ordenar, rellenar, copiar/cortar/pegar, hojas, filtros, tablas, buscar), CSV y
  plantillas.
- Extremo a extremo: `tests/e2e/sheets.e2e.test.ts` y `tests/e2e/sheets-extra.e2e.test.ts`.

## Limitaciones conocidas

- No se conservan (se avisa al abrir): **tablas dinámicas** (se quedan sus valores), **macros**,
  **imágenes**, **formas y cuadros de texto**, **minigráficos**, **segmentaciones**, conjuntos de
  iconos del formato condicional y vínculos a otros libros (se conserva el último valor).
- Las funciones que Astra no calcula conservan el último valor guardado por Excel; el archivo se
  guarda pidiendo a Excel que recalcule al abrirlo.
- Las fórmulas matriciales existentes se conservan, pero no se pueden crear nuevas (Ctrl Mayús
  Intro) ni hay matrices dinámicas con desbordamiento.
- Del filtro automático se guarda el rango y las filas ocultas, no los criterios de cada columna.
- El texto girado se muestra horizontal en pantalla (se conserva en el archivo).
- Los gráficos combinados se muestran con el tipo de la primera serie; los 3D, en plano.
- Solo hay notas de celda; los comentarios con respuestas de Excel 365 no se editan como hilos.
- Al pegar desde otras aplicaciones se pegan los valores, no el formato.
- El CSV solo guarda los valores de la hoja activa (se avisa al guardar).
- La resta que da casi cero se deja en 0 en cualquier operación + o −, no solo en la última de
  la fórmula como hace Excel (=1*(0,5-0,4-0,1) da 0 aquí y −2,78E−17 en Excel).
- Faltan funciones como AGREGAR, DECIMAL, MONEDA y las financieras (PAGO, VA, VF…): dan
  #¿NOMBRE? al escribirlas (en un archivo de Excel se conserva su último valor).

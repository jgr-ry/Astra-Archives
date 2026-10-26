# Módulo de documentos (DOCX)

## Qué hace

- **Abrir y guardar DOCX** con un lector y un escritor propios (`src/core/documents/docx-read.ts`,
  `docx-write.ts`), que se ejecutan en un *web worker* para no bloquear la interfaz.
- **Formato de texto:** fuentes, tamaños, negrita, cursiva, subrayado, tachado, subíndice,
  superíndice, color y resaltado.
- **Párrafos:** estilos (Normal, Título, Subtítulo, Título 1-3, Cita), alineación, interlineado,
  espaciado antes/después, sangrías, sangría de primera línea, tabulaciones (tecla Tab).
- **Listas** con viñetas y numeradas, con niveles. Una lista numerada de Word interrumpida por
  otros párrafos sigue contando (1, 2, párrafo, 3) y se conserva el número inicial al guardar.
- **Tablas:** insertar, filas y columnas, combinar y dividir celdas, fila de encabezado, color de
  celda, ancho de columnas arrastrando.
- **Imágenes** (PNG, JPEG, GIF, BMP; WebP, SVG y AVIF se convierten a PNG), redimensionables,
  también pegando o arrastrando.
- **Enlaces** (Ctrl + clic para abrirlos en el navegador), **saltos de página** (Ctrl Intro),
  **notas al pie**, **índice** generado con los títulos y sus números de página.
- **Configurar página:** tamaño de papel, orientación, márgenes y columnas, por sección.
- **Encabezado y pie de página** con número de página y total de páginas.
- **Paginación real en pantalla:** la vista muestra las mismas hojas que el PDF exportado
  (verificado en la prueba de extremo a extremo comparando el número de páginas). Las tablas
  se parten entre filas, como en el PDF y en Word (nunca por dentro de una celda combinada
  verticalmente).
- **Buscar y reemplazar** (Ctrl F / Ctrl H) con mayúsculas/minúsculas y palabra completa. Empieza
  por la coincidencia más cercana al cursor; el texto eliminado con el control de cambios no
  cuenta.
- **Revisión:** comentarios con respuestas y estado resuelto; control de cambios (inserciones y
  eliminaciones con autor y fecha; lo escrito o borrado seguido forma un solo cambio) con
  aceptar/rechazar uno a uno o todo; comparar con otro DOCX y guardar el resultado como documento
  nuevo con los cambios marcados. Activar o desactivar el control de cambios no se deshace con
  Ctrl Z.
- **Pegar desde otras aplicaciones:** colores `rgb()`, tamaños en píxeles y listas de fuentes se
  convierten a lo que admite Word (color hexadecimal, puntos, una fuente).
- **Exportar a PDF e imprimir** con el mismo HTML y CSS que la vista (`src/core/documents/render.ts`).
- **Plantillas:** carta, informe, currículum, acta y propuesta (`src/core/documents/templates.ts`).

## Cómo encaja

| Pieza | Archivo |
|---|---|
| Modelo (JSON de ProseMirror) | `src/core/documents/model.ts` |
| CSS y HTML compartidos pantalla/PDF | `src/core/documents/render.ts` |
| Comparación | `src/core/documents/compare.ts` |
| Esquema del editor (TipTap) | `src/renderer/src/modules/documents/schema.ts` |
| Paginación | `src/renderer/src/modules/documents/pagination.ts` |
| Control de cambios | `src/renderer/src/modules/documents/trackChanges.ts` |
| Buscar y reemplazar | `src/renderer/src/modules/documents/search.ts` |
| Editor, barra, diálogos, panel | `src/renderer/src/modules/documents/*.tsx` |

## Pruebas

- Unitarias: `tests/documents/*.test.ts` (lectura/escritura de DOCX, ida y vuelta, comparación,
  plantillas, HTML imprimible).
- Extremo a extremo: `tests/e2e/documents.e2e.test.ts` (abrir, escribir con formato, listas y
  tablas, paginación, guardar y releer el DOCX, PDF con el mismo número de páginas, buscar y
  reemplazar, comentarios, control de cambios, reabrir, índice, notas al pie, imágenes, pegar con
  color y guardar, alinear un estilo centrado, unir párrafos con control de cambios, tabla larga
  partida con las mismas páginas en el PDF, márgenes imposibles).
- Regresiones: `tests/documents/regresiones.test.ts`, `search.test.ts` y `track-changes.test.ts`
  (estas dos prueban los plugins de ProseMirror con un esquema mínimo, sin DOM).

## Limitaciones conocidas

- Los elementos de Word que el editor no admite (formas, cuadros de texto, gráficos, ecuaciones,
  SmartArt, notas al final, saltos de columna…) **no se muestran y se pierden si se guarda
  encima**: al abrir el archivo se avisa y se recomienda «Guardar como». Otros se muestran de
  forma aproximada y así se guardan (bordes y sombreado de párrafo, mayúsculas y versalitas,
  encabezados distintos en la primera página, estilos personalizados…); también se avisa.
- Los **bordes de tabla** propios del documento (por ejemplo, tablas sin bordes) no se leen:
  todas las tablas se muestran y se guardan con el borde fino por defecto, sin aviso.
- Las **tabulaciones personalizadas** (alineadas a la derecha, con relleno…) se muestran como
  tabulaciones normales.
- Las **columnas** se aplican al imprimir, al exportar a PDF y en Word; en pantalla el texto se ve
  en una sola columna.
- Las **notas al pie** son notas al pie reales en el DOCX; en pantalla y en el PDF aparecen al
  final del documento.
- Una **fila de tabla** más alta que una hoja no se parte por dentro en pantalla (al imprimir, sí).
- La **comparación** convierte las listas y tablas del resultado en párrafos y no conserva el
  formato de los párrafos cambiados.
- Al editar el **encabezado o el pie** desde el diálogo, quedan como texto sin formato especial.
- La **comparación** tiene en cuenta el texto, no los cambios de formato; el **control de
  cambios** marca lo escrito y lo borrado, no los cambios de formato.
- La coincidencia exacta de líneas entre la vista y el PDF depende de que las fuentes del
  documento estén instaladas; si falta una fuente, ambas usan la misma sustituta. Cuando una hoja
  queda llena justo hasta el borde, el PDF puede pasar a la hoja siguiente el último párrafo
  vacío (una hoja más al final).
- Con el **control de cambios**, unir o partir párrafos se aplica sin registrarse como cambio, y
  borrar una selección de varios párrafos marca el texto pero no une los párrafos.

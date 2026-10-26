# Módulo de presentaciones (PPTX)

## Qué hace

- **Abrir y guardar PPTX** con un lector y un escritor propios (`src/core/slides/pptx-read.ts`,
  `pptx-write.ts`) que se ejecutan en un *web worker*: una presentación grande no bloquea la
  interfaz (200 diapositivas con 12 MB de imágenes se escriben y se leen en ~1 s en las pruebas).
  El escritor genera OOXML directamente (no usa pptxgenjs) para conservar los colores del tema,
  degradados, grupos, transiciones, animaciones, marcadores y gráficos con sus datos.
- **Miniaturas:** añadir (con diseño), duplicar, eliminar, ocultar, copiar y pegar diapositivas
  (también entre presentaciones; si son de distinto tamaño, la diapositiva pegada se ajusta a la de
  destino), reordenar arrastrando o con Ctrl + flechas, menú contextual (actúa sobre la miniatura
  del clic derecho).
- **Lienzo:** seleccionar (clic, Mayús/Ctrl + clic, recuadro), mover con guías inteligentes
  (bordes y centros de la diapositiva y de los demás elementos; Alt las desactiva), redimensionar
  con 8 tiradores (Mayús mantiene la proporción; en imágenes es al revés), girar (Mayús: de 15 en
  15°), extremos de las líneas, zoom (Ctrl + rueda, botones, «ajustar»).
- **Texto enriquecido en el sitio** (TipTap) con el mismo aspecto que la vista: fuente, tamaño,
  negrita, cursiva, subrayado, tachado, color (del tema o fijo), alineación, viñetas, numeración y
  niveles (Tab / Mayús Tab); con clic derecho en el texto que se edita, menú del texto (cortar,
  copiar, seleccionar todo; para pegar, Ctrl V). Sin editar, el formato se aplica a todo el texto de los elementos
  elegidos. Los cuadros de texto crecen con el texto (también al estrecharlos o al cambiar la letra
  o las viñetas desde la cinta); un cuadro de texto que se deja vacío se elimina.
- **Insertar:** cuadros de texto, 23 formas (con relleno y contorno: color, grosor, trazo,
  flecha), imágenes (archivo, pegar; WebP/SVG/AVIF se convierten a PNG), tablas (escribir con Tab
  entre celdas, filas y columnas, sombreado) y gráficos (columnas, barras, líneas, circular, con
  editor de datos que admite números en formato español: «1.500», «2,5»). Tablas, gráficos e imágenes ocupan el marcador de contenido vacío si lo hay.
- **Organizar:** capas, alinear, distribuir, agrupar/desagrupar, girar 90°, voltear.
- **Diseños** (título, título y contenido, dos columnas, solo título, sección, imagen con título,
  en blanco): cambiar el diseño conserva el título y el contenido.
- **Temas** (8), **fondos** (color, degradado, imagen; a una o a todas), tamaño 16:9 o 4:3.
- **Notas del orador**, **deshacer y rehacer** (también dentro del texto que se edita: cuando el
  texto ya no tiene nada que deshacer, Ctrl Z sale de la edición y sigue deshaciendo en la
  presentación, p. ej. quita el cuadro recién insertado).
- **Transiciones** (desvanecer, empujar, barrido, zoom; dirección y duración; a todas) y
  **animaciones de entrada** por clic (aparecer, desvanecer, desplazar hacia dentro, zoom), con su
  número de clic en el lienzo.
- **Presentación** a pantalla completa (F5 desde el principio, Mayús F5 desde la actual): avanza
  con clic, flechas, espacio, Intro, Av Pág o la rueda del ratón hacia abajo; retrocede con flecha
  izquierda, Re Pág, clic derecho o la rueda hacia arriba; B/W pantalla negra/blanca; Esc sale. Reproduce transiciones y animaciones.
  **Vista del moderador** (Alt F5): diapositiva actual, siguiente, notas, cronómetro y hora.
- **Exportar a PDF e imprimir** (una diapositiva por página, tamaño exacto de la diapositiva) y
  **exportar PNG** (una imagen de 1920 px de ancho por diapositiva).
- **Plantillas** (`src/core/slides/templates.ts`): presentación corporativa, informe de proyecto,
  sesión de formación, propuesta comercial y lanzamiento de producto, disponibles en el inicio.
  `blankPresentation(título)` genera la presentación nueva (tema Astra, diapositiva de título) y
  es lo que usa «Nueva presentación» (`src/core/formats/blank.ts`).
- **Aviso al abrir** un archivo con contenido que no se puede representar (SmartArt, vídeo,
  audio, ecuaciones, gráficos de tipos no compatibles, formas libres…): dice qué se perderá si se
  guarda encima y recomienda «Guardar como».

### Atajos

| Tecla | Acción |
|---|---|
| Ctrl Z / Ctrl Y | Deshacer / rehacer |
| Supr | Eliminar los elementos elegidos (o la diapositiva, si el foco está en las miniaturas; al insertar o pegar elementos el foco pasa al lienzo) |
| Ctrl C / Ctrl X / Ctrl V | Copiar / cortar / pegar elementos o diapositivas |
| Ctrl D | Duplicar elementos (o la diapositiva) |
| Flechas | Mover 1 pt (Mayús: 10 pt); sin selección, cambiar de diapositiva |
| Ctrl A, Ctrl G, Ctrl Mayús G | Seleccionar todo, agrupar, desagrupar |
| Ctrl B / I / U, Ctrl Mayús > / < | Formato del texto, tamaño de letra |
| Intro / F2 o empezar a escribir | Editar el texto del elemento elegido |
| Ctrl M | Nueva diapositiva |
| F5 / Mayús F5 / Alt F5 | Presentar desde el principio / desde la actual / vista del moderador |
| Rueda del ratón (presentando) | Siguiente / anterior |
| Ctrl + rueda | Acercar / alejar |

## Cómo encaja

| Pieza | Archivo |
|---|---|
| Modelo inmutable, temas y diseños, geometría de formas | `src/core/slides/model.ts`, `themes.ts`, `geometry.ts` |
| Operaciones (alinear, capas, guías, redimensionar, diapositivas) | `src/core/slides/ops.ts` |
| Edición (formato, tablas, cambio de diseño, elementos nuevos) | `src/core/slides/edit.ts` |
| Texto del editor ↔ modelo | `src/core/slides/richtext.ts` |
| Renderizador único HTML + SVG (lienzo, miniaturas, presentación, PDF, PNG) | `src/core/slides/render.ts` |
| Lector y escritor PPTX | `src/core/slides/pptx-read.ts`, `pptx-write.ts` |
| Worker de lectura/escritura | `src/renderer/src/modules/slides/pptx.worker.ts`, `pptxClient.ts` |
| Estado e historial | `src/renderer/src/modules/slides/state.ts` |
| Editor, cinta, lienzo, miniaturas, texto, presentación, diálogos | `src/renderer/src/modules/slides/*.tsx` |

El renderizador trabaja a escala 1 (1 pt = 1 px CSS) y quien lo muestra escala con `transform`.
El PNG se obtiene pintando ese mismo HTML en un SVG con `foreignObject` sobre un lienzo.

## Pruebas

- Unitarias (`npx vitest run tests/slides`): ida y vuelta escritor → lector de todo lo que
  representa el modelo (texto y formato, viñetas, enlaces, formas con ajustes, giro y volteo,
  degradados, líneas con flecha, imágenes recortadas, tablas con celdas combinadas y bordes,
  gráficos, iconos, grupos, fondos, notas, transiciones, animaciones, diapositivas ocultas, 4:3),
  estabilidad de una segunda vuelta, partes y relaciones del paquete, archivos de pptxgenjs y de la
  plantilla de python-pptx (procede de PowerPoint: herencia de marcadores, gráfico con libro
  incrustado, grupos), rendimiento con 200 diapositivas, plantillas, renderizador, edición y texto
  enriquecido, ajuste de diapositivas a otro tamaño, números del editor de gráficos, color de las
  viñetas y que el PPTX nunca lleve caracteres que XML no admite.
- Extremo a extremo (`tests/e2e/slides.e2e.test.ts`): abrir un PPTX, editar el título, nueva
  diapositiva con cuadro de texto con formato, insertar forma y moverla/redimensionarla/girarla,
  flechas, deshacer/rehacer, copiar/pegar/duplicar, imagen desde archivo y pegada, notas, reordenar
  arrastrando, Ctrl M y cambio de diseño, tabla con Tab y fila nueva, gráfico con su editor de
  datos, tema y transición, guardar y releer el PPTX, PDF con una página por diapositiva y
  proporción 16:9, PNG de 1920 px, presentación (F5, avanzar, retroceder, Esc), vista del
  moderador, animaciones clic a clic, aviso de contenido no compatible, menú contextual sobre otra
  miniatura u otro elemento, Supr tras insertar desde la cinta, Ctrl Z en el texto recién escrito,
  menú del texto con clic derecho mientras se edita, alto de los cuadros al estrecharlos, datos del gráfico en formato español, rueda del ratón al
  presentar, paso del zoom y pegar una diapositiva 16:9 en una presentación 4:3.
- Los archivos generados se han abierto también con LibreOffice y python-pptx durante el
  desarrollo para comprobar que son válidos.

## Limitaciones conocidas

**Lo que se pierde o se aproxima al guardar un PPTX hecho con otro programa:**

- Se avisa al abrir, y **se pierden**: SmartArt, vídeo, audio, ecuaciones, objetos incrustados,
  dibujos a mano alzada, zooms de diapositiva, gráficos de tipos no compatibles e imágenes EMF,
  WMF o TIFF. Las **formas libres** y las formas especiales se convierten en rectángulos, los
  rellenos de trama en color sólido, y las transiciones y animaciones de entrada especiales en
  «desvanecer»; las animaciones de énfasis, salida y trayectoria se pierden.
- Se pierden **sin aviso específico**: sombras, iluminados, reflejos y efectos 3D; WordArt;
  espaciado entre caracteres, superíndice/subíndice y resaltado del texto; texto vertical y
  columnas dentro de un cuadro; tabulaciones; enlaces a otras diapositivas y acciones; secciones;
  presentaciones personalizadas; comentarios; fuentes incrustadas; formato del texto de las notas
  (quedan como texto sin formato).
- **Patrón y diseños:** al abrir, los elementos decorativos del patrón y de los diseños (logotipos,
  bandas) se copian en cada diapositiva como elementos normales; al guardar, el archivo usa el
  patrón y los 8 diseños de Astra Archives con el formato explícito en cada elemento. Se ve igual,
  pero el patrón original ya no existe en el archivo.
- La fecha, el pie y el número de diapositiva quedan como texto fijo.
- Las viñetas personalizadas (otros caracteres, imágenes, colores) pasan a «•» y la numeración a
  «1.»; las sangrías se normalizan por nivel.
- Los estilos de tabla de Office se aproximan (encabezado con el color de énfasis y filas
  alternas); los márgenes de celda son fijos.
- Los gráficos solo pueden ser de columnas, barras, líneas o circular con una serie de categorías;
  apilados y combinados se muestran como agrupados; el formato propio del gráfico (ejes, etiquetas,
  estilos) se sustituye por el de Astra Archives.
- Los grupos anidados se aplanan en un solo grupo.
- Los degradados radiales y los contornos degradados o compuestos se convierten en lineales y
  sólidos.
- El «ajuste del texto al cuadro» de PowerPoint se aplica una vez al abrir (los tamaños quedan
  reducidos); no se recalcula al escribir.

**Del editor:**

- No hay recorte de imágenes, rellenos degradados para formas ni selector de efectos; los
  recortes y degradados que ya traiga el archivo se respetan.
- En tablas no se pueden combinar ni dividir celdas ni ajustar columnas una a una (la tabla se
  escala entera); insertar o eliminar filas o columnas en una tabla con celdas combinadas las
  separa (se avisa).
- No se edita el patrón de diapositivas ni hay vista clasificador, comentarios ni buscar y
  reemplazar.
- Al voltear una forma con texto, el texto no se voltea (PowerPoint gira 180° el texto al voltear
  en vertical).
- El interlineado sencillo se aproxima a 1,2 veces el tamaño de letra; si una fuente no está
  instalada, se usa una sustituta (Segoe UI o Arial) en pantalla, en el PDF y en el PNG.
- Cambiar de tema no cambia los colores fijos (hexadecimales) que tenga el contenido; cambiar el
  tamaño de diapositiva reescala posiciones y tamaños, pero no el tamaño de letra.
- Las diapositivas ocultas no se presentan ni se exportan a PDF (como en PowerPoint); sí se
  exportan a PNG.
- Las miniaturas se pintan todas (sin virtualización): con cientos de diapositivas el panel puede
  tardar en aparecer.

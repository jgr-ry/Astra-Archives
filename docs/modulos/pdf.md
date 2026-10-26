# Módulo PDF (editor y gestor)

## Qué hace

Todo funciona sin Internet. El archivo original nunca se toca salvo con el flujo normal de
«Guardar»; cualquier operación que produce archivos nuevos (unir, dividir, extraer, exportar,
comprimir, lotes…) pasa por «Guardar como» o por elegir una carpeta, y nunca sobrescribe.

- **Ver:** páginas con capa de texto (seleccionar y copiar), miniaturas, zoom (Ctrl +/−/0 y
  Ctrl + rueda), página actual, giro de la vista por página.
- **Buscar** (Ctrl F) en todo el documento sin distinguir mayúsculas ni tildes, con resaltado de
  todos los resultados y siguiente/anterior. También busca en el texto reconocido por OCR.
- **Organizar páginas** (vista de rejilla y barra lateral): reordenar arrastrando, girar, eliminar,
  duplicar, insertar página en blanco, insertar páginas de otro PDF (también protegidos, pidiendo
  su contraseña), extraer la selección a un PDF nuevo.
- **Anotaciones reales** (objetos `/Annot` del PDF con flujo de apariencia, visibles en cualquier
  lector): resaltar, subrayar y tachar texto seleccionado (con comentario), dibujo a mano alzada
  (Ink), cuadro de texto (FreeText), nota adhesiva (Text), rectángulo, elipse, línea y flecha.
  Se mueven, se redimensionan y se borran mientras el documento está abierto. Cada anotación
  guarda su descripción en una clave privada `/AstraItem`, así que **al reabrir el archivo en
  Astra Archives siguen siendo editables** (en otros lectores son anotaciones normales).
- **Firma visual:** dibujada, escrita o importada de una imagen (con quitado del fondo blanco);
  se coloca y se redimensiona en la página y se dibuja en el contenido al guardar. Solo se guarda
  en el equipo (localStorage) si el usuario marca la casilla; se pueden borrar desde el diálogo.
  **No es una firma digital con certificado.**
- **Imágenes:** insertar PNG, JPEG, WebP, GIF o BMP (los que pdf-lib no admite se convierten a PNG).
- **Formularios (AcroForm):** campos de texto, casillas, botones de opción, desplegables y
  listas se rellenan directamente sobre la página; los valores se escriben en el PDF al guardar
  y, opcionalmente, se **aplana** el formulario (los valores pasan a ser contenido fijo).
- **Numeración / encabezado / pie** (`{n}` y `{total}`), y **marca de agua** de texto (opacidad,
  diagonal u horizontal, intervalo de páginas). Se ven como vista previa y se escriben como texto
  real en las páginas al guardar, derechos respecto a la rotación de cada página.
- **Reconocer texto (OCR)** local con tesseract.js (español e inglés, datos en
  `src/renderer/public/ocr`), con progreso y cancelación. Añade una capa de texto invisible
  (modo de render 3) sobre la imagen: el PDF pasa a ser buscable y se puede copiar su texto.
- **Proteger con contraseña:** AES-256 con @cantoo/pdf-lib, contraseña de apertura y/o de
  permisos (imprimir, copiar, modificar, comentar, rellenar, organizar). Quitar la contraseña de un
  PDF abierto con ella. Los archivos protegidos piden la contraseña al abrirlos.
- **Redacción que elimina de verdad:** se marcan zonas; al aplicarlas, cada página afectada se
  pinta a 200 ppp con las zonas en negro y **se sustituye por esa imagen**. El texto, las
  imágenes, las anotaciones y los campos de formulario de esas páginas desaparecen del archivo
  (comprobado en las pruebas buscando el texto en todos los flujos descomprimidos). La interfaz lo
  explica antes de aplicar. Si se guarda con zonas marcadas sin aplicar, se aplican al guardar.
- **Unir** varios PDF (con el documento actual incluido o no, orden libre, contraseñas por archivo)
  y **dividir** por intervalos («1-3, 5, 8-») o cada N páginas, a una carpeta.
- **Imágenes → PDF** (A4, Carta o el tamaño de cada imagen), **páginas → PNG** (72/150/300 ppp).
- **Comprimir:** reescritura con flujos de objetos y sin objetos inalcanzables (sin pérdida) y,
  opcionalmente, reducción de las imágenes grandes a JPEG (con pérdida, tres niveles). El diálogo
  dice el tamaño antes y después, cuántas imágenes había y cuántas se redujeron, y **no ofrece
  guardar si el resultado no es menor**.
- **Comparar** con otro PDF: diferencia de texto página a página (palabras añadidas y quitadas),
  panel lateral e informe `.txt`.
- **Extraer texto** (`.txt`, por líneas) y **tablas** (`.csv`, con separador `;` y BOM para Excel),
  estas últimas de forma aproximada (columnas deducidas de la posición del texto).
- **Lotes:** girar, marca de agua, numeración, comprimir y proteger varios PDF a la vez; los
  resultados se guardan como «nombre (procesado).pdf» en la carpeta elegida; los fallos se listan.
- **Propiedades:** título, autor, asunto y palabras clave; o quitar todos los metadatos.
- **Deshacer / rehacer** (Ctrl Z / Ctrl Y) de todas las ediciones; **Guardar**, **Guardar como**,
  **Exportar a PDF**, **Imprimir** y las copias de recuperación usan el contrato común de la
  aplicación (`serialize` / `exportPdf` / `toPrintableHtml`).

## Cómo encaja

El editor acumula las ediciones en un estado inmutable (`PdfEditState`) y, al guardar, **vuelve a
construir el PDF desde el archivo original** aplicando todas las ediciones de una vez
(`buildDocument`). Guardar varias veces da el mismo resultado y nada se pierde por el camino.
pdf.js solo se usa para mostrar y leer (texto, campos); pdf-lib, para escribir.

| Pieza | Archivo |
|---|---|
| Modelo de edición | `src/core/pdf/types.ts` |
| Geometría (viewport idéntico al de pdf.js, marcos derechos, cuadriláteros) | `src/core/pdf/geometry.ts` |
| Construcción del PDF final (páginas, imágenes, OCR, sellos, formularios, metadatos) | `src/core/pdf/build.ts` |
| Anotaciones con apariencia y recuperación de `/AstraItem` | `src/core/pdf/annotations.ts` |
| Cifrado y permisos | `src/core/pdf/security.ts` |
| Unir, dividir, imágenes → PDF, comprimir, lotes, inspección | `src/core/pdf/ops.ts` |
| Texto: líneas, búsqueda, tablas, comparación | `src/core/pdf/text.ts` |
| Intervalos de páginas | `src/core/pdf/ranges.ts` |
| Mover / redimensionar elementos | `src/core/pdf/items.ts` |
| Utilidades pdf-lib (abrir con contraseña, recolección de objetos, texto seguro) | `src/core/pdf/lowlevel.ts` |
| Worker de operaciones (pdf-lib fuera del hilo de la interfaz) y cliente | `src/renderer/src/modules/pdf/ops.worker.ts`, `opsClient.ts` |
| Documentos abiertos en pdf.js, imágenes de la sesión, render de páginas | `src/renderer/src/modules/pdf/session.ts` |
| Redacción (rasterizado), exportar PNG, HTML para imprimir | `src/renderer/src/modules/pdf/raster.ts` |
| OCR con tesseract.js | `src/renderer/src/modules/pdf/ocr.ts` |
| Editor, páginas, capa de elementos, formularios, miniaturas, barra, búsqueda | `src/renderer/src/modules/pdf/PdfEditor.tsx`, `Pages.tsx`, `Overlay.tsx`, `FormLayer.tsx`, `Thumbs.tsx`, `Toolbar.tsx`, `FindBar.tsx` |
| Diálogos (sellos, marca de agua, seguridad, propiedades, redacción, OCR, firma, archivos) | `src/renderer/src/modules/pdf/dialogs.tsx`, `fileDialogs.tsx`, `SignatureDialog.tsx` |
| Estilos | `src/renderer/src/modules/pdf/pdf.css` |

Coordenadas: los elementos se guardan en el espacio de usuario de la página de origen (puntos
PDF, origen abajo a la izquierda, sin rotación) junto con la rotación visual con la que se
crearon; por eso siguen en su sitio aunque la página se gire después.

Las pestañas no activas permanecen montadas pero ocultas: el editor ignora anchos 0 al calcular
el zoom, no tiene listeners globales de teclado (los atajos cuelgan de su raíz) y las páginas
fuera de la vista liberan sus lienzos.

## Pruebas

- Unitarias (`tests/pdf/*.test.ts`, 38 pruebas, Node + pdf-lib + pdf.js para verificar):
  organizar páginas (y que las eliminadas no dejen su contenido), anotaciones de todos los tipos
  con apariencia y recuperación al reabrir, imágenes/firmas, sellos y marcas de agua (también con
  páginas giradas), capa OCR buscable, redacción (texto ausente de todos los flujos, campos
  retirados), formularios (rellenar y aplanar), contraseña (abrir, rechazar, quitar), metadatos,
  caracteres fuera de WinAnsi, intervalos, unir (con protegidos), dividir, imágenes → PDF,
  comprimir (sustitución solo si reduce), lotes, geometría contra pdf.js, búsqueda, texto por
  líneas, tablas y comparación.
- Extremo a extremo (`tests/e2e/pdf.e2e.test.ts`, 21 pruebas con la aplicación real): abrir,
  buscar, anotar de todos los tipos, mover y deshacer, firmar, organizar (giro, borrado, blanco,
  arrastre), guardar y verificar el PDF con pdf-lib/pdf.js, reabrir con anotaciones editables,
  numerar y marca de agua, unir, dividir, exportar PNG, texto y tablas, comprimir, comparar,
  contraseña (poner, abrir con ella, rechazar la incorrecta, quitar), redacción real (texto
  ausente de todos los flujos), formulario, OCR local y archivo buscable, imágenes → PDF y lotes.
  Capturas en `tests/e2e/capturas/pdf-*.png`.

## Limitaciones conocidas

- **No se edita el texto existente del PDF** (ni se mueven sus imágenes): se puede tapar con una
  redacción y escribir encima con un cuadro de texto, pero el PDF no es un formato de edición.
- Las anotaciones **ajenas** (creadas en otros programas) se muestran, pero no se pueden editar ni
  borrar desde Astra Archives; se conservan al guardar. Las páginas duplicadas pierden sus campos
  de formulario (un campo no puede estar en dos páginas).
- Los cuadros de texto, sellos, marcas de agua y la capa OCR usan la fuente estándar Helvetica
  (WinAnsi): todo el español se escribe bien; emojis o alfabetos no latinos se sustituyen por «?»
  en la apariencia (el texto completo sí queda en la anotación).
- La **redacción** elimina lo que hay en las páginas afectadas, pero no revisa marcadores,
  adjuntos, metadatos ni otras páginas; en esas páginas el texto deja de poder seleccionarse (se
  puede recuperar con OCR). Las miniaturas no muestran las anotaciones hasta que se guardan.
- **Comprimir** solo recodifica imágenes JPEG y RGB/grises de 8 bits sin máscara; en PDF de texto
  el ahorro es pequeño o nulo (y se dice).
- Las **tablas** se extraen por posición: fallan con celdas combinadas o texto que salta de línea
  dentro de una celda. La **comparación** es solo de texto y compara la página N con la N.
- Al **unir**, los formularios de los archivos añadidos pasan a contenido fijo (los campos no se
  conservan como campos). Los **lotes** no admiten contraseñas distintas por archivo (una para
  todos los de entrada).
- La **firma** es una imagen; no hay firma digital (certificados X.509).
- El OCR depende de la calidad del escaneo; se descartan palabras con confianza menor del 30 %.
- Imprimir rasteriza las páginas a 150 ppp (el motor de impresión de la aplicación recibe HTML).

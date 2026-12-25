# Arquitectura de Astra Archives

## Decisión de tecnología

**Electron + React + TypeScript**, compilado con electron-vite.

Por qué, frente a las alternativas:

| Opción | Motivo para descartarla o elegirla |
|---|---|
| **Electron** (elegida) | Las bibliotecas maduras de DOCX, XLSX, PPTX y PDF son de JavaScript. Electron las ejecuta todas en el proceso principal (Node) y en la interfaz (Chromium) sin puentes. El motor de render es el mismo en todos los equipos, así que lo que se ve coincide con lo que se exporta. |
| Tauri | Instalador más ligero, pero la interfaz usa WebView2 y el lado nativo es Rust, que tiene pocas bibliotecas de formatos Office. Duplicaría el trabajo sin ganar compatibilidad. |
| .NET / WinUI 3 | Nativo de Windows, pero las bibliotecas libres de DOCX/XLSX/PPTX son más limitadas y las buenas (Aspose, Syncfusion) son de pago. |
| Embeber LibreOffice | Compatibilidad excelente, pero añade más de 300 MB y una licencia MPL que condiciona la distribución. Queda como opción para conversiones difíciles en el futuro. |

El coste de Electron es el tamaño (unos 100 MB instalado) y la memoria. Para una suite ofimática es aceptable.

## Estructura

```
src/
  shared/        Tipos y contrato IPC compartidos (sin Node ni DOM)
  core/          Lógica pura, probada en Node sin Electron
    errors.ts      Errores con código estable y mensajes en español
    settings.ts    Ajustes con validación
    formats/       Detección por contenido, documentos en blanco, resumen de contenido
    files/         Guardado atómico, versiones, nombres, biblioteca, recuperación, escaneo
    documents/     Modelo del documento, lector y escritor DOCX, HTML/CSS compartido, comparar, plantillas
    sheets/        Modelo del libro, motor de fórmulas, formatos de número, XLSX/CSV, operaciones, plantillas
    slides/        Modelo de la presentación, temas, lector y escritor PPTX, renderizador, plantillas
    pdf/           Operaciones sobre PDF (páginas, anotaciones, formularios, OCR, cifrado…)
  main/          Proceso principal de Electron
    index.ts       Ventana (Mica en Windows 11), instancia única, archivos por línea de comandos
    protocol.ts    Esquema astra://app con política de seguridad de contenido
    ipc.ts         Única puerta de acceso al disco desde la interfaz
    store.ts       Persistencia JSON atómica y serializada
    watcher.ts     Aviso de cambios externos en archivos abiertos
    print.ts       HTML → PDF e impresión en una sesión aislada (sin scripts ni red)
    log.ts         Registro de diagnóstico en la carpeta de datos
    associations.ts Asociación de formatos en Windows (con consentimiento)
    updates.ts     Actualizaciones: buscar, descargar, comprobar e instalar en un momento tranquilo
    modules/       Canales IPC propios de cada módulo (mod:<módulo>:*)
  preload/       Puente mínimo y tipado (window.astra)
  renderer/      Interfaz React
    state/         Estado global y acciones (pestañas, guardar, exportar, recuperación, diálogos)
    views/         Inicio, recientes, favoritos, tipos, carpetas, vista de archivo
    components/    Barra lateral, pestañas, búsqueda global, diálogos, ajustes, plantillas
    modules/
      types.ts       Contrato de los editores (serialize, toPrintableHtml, exportPdf, servicios)
      registry.ts    Carga perezosa de cada editor
      common/        Barra de herramientas y controles compartidos
      documents/     Editor de documentos (TipTap + paginación propia)
      sheets/        Editor de hojas (cuadrícula en canvas, barra de fórmulas)
      slides/        Editor de presentaciones (lienzo, miniaturas, presentación)
      pdf/           Editor de PDF (pdf.js + operaciones de core/pdf)
```

Cada módulo es independiente: la aplicación le entrega los bytes del archivo y él devuelve bytes
al guardar (`EditorHandle.serialize`) y HTML autocontenido para imprimir o exportar
(`toPrintableHtml`), o su propio PDF (`exportPdf`). Todo lo demás (pestañas, guardar, guardar como,
conflictos, recuperación, cambios externos, impresión) es común. Los detalles de cada módulo están
en `docs/modulos/`.

Los editores abiertos permanecen montados aunque no se vean, así que cambiar de pestaña no pierde
cambios, historial de deshacer ni posición. La lectura y la escritura de los formatos se hacen en
*web workers* para no bloquear la interfaz con archivos grandes.

## Seguridad

- La interfaz no tiene acceso a Node: `contextIsolation`, `sandbox` y sin `nodeIntegration`.
- El proceso principal solo lee o escribe rutas que el usuario ha elegido (diálogo, recientes,
  favoritos, carpetas añadidas, arrastrar a la ventana o argumentos de inicio). Cualquier otra
  devuelve `access-denied`; hay una prueba de extremo a extremo que lo comprueba.
- La interfaz se sirve desde `astra://app` con CSP estricta: sin scripts externos, sin `eval`,
  sin conexiones a Internet. El HTML que se imprime se renderiza en una sesión aparte sin
  JavaScript ni red.
- La ventana no navega fuera de la aplicación y no concede permisos del navegador (cámara,
  ubicación…), salvo escribir en el portapapeles al copiar y la pantalla completa de las
  presentaciones. Leer el portapapeles no está permitido: se pega solo con Ctrl V. Los enlaces se
  abren en el navegador del sistema.
- Los archivos con macros (`.docm`, `.xlsm`…) se rechazan; las macros de un `.xlsx`/`.pptx` no se
  ejecutan ni se conservan. El JavaScript y los formularios XFA de los PDF no se ejecutan.
- No hay telemetría ni servicios en la nube. La única conexión es la de las actualizaciones en
  GitHub, que se puede desactivar. Solo se instala un archivo de una versión publicada en este
  repositorio cuyo tamaño y SHA-256 sean los que da GitHub. Por su cuenta, solo tras 5 minutos sin
  nadie en el equipo, sin nada a pantalla completa, sin cámara ni micrófono en uso y sin cambios sin
  guardar; un intento fallido no se repite solo.
- El OCR se hace en el equipo con tesseract.js y los datos de idioma incluidos en la aplicación.

## Guardado y recuperación

- **Guardado atómico**: se escribe un temporal en la misma carpeta, se fuerza a disco y se
  renombra sobre el original. Si algo falla, el original queda intacto. Reintenta ante bloqueos
  breves del antivirus de Windows.
- **Versiones**: antes de sobrescribir se guarda una copia en
  `%APPDATA%/Astra Archives/versiones` (por defecto las 10 últimas). Se consultan desde el menú
  del archivo (*Versiones anteriores…*): guardar una como copia o restaurarla (el contenido que
  había pasa también al historial). Al renombrar, el historial acompaña al archivo.
- **Conflictos**: al guardar se compara la huella (fecha y tamaño) con la que tenía el archivo al
  abrirlo; si otra aplicación lo cambió, se avisa en lugar de sobrescribir.
- **Crear, duplicar y las plantillas nunca sobrescriben** un archivo existente.
- **Recuperación**: mientras hay cambios sin guardar se guardan instantáneas periódicas; al
  arrancar tras un cierre inesperado se ofrece recuperarlas.
- **Elementos no compatibles**: si un archivo tiene contenido que el editor no puede representar,
  se avisa al abrirlo diciendo qué se perderá si se guarda encima y se recomienda «Guardar como».

## Bibliotecas y licencias

| Biblioteca | Uso | Licencia |
|---|---|---|
| electron, electron-vite | Aplicación de escritorio | MIT |
| react, react-dom | Interfaz | MIT |
| @tiptap/* (ProseMirror) | Edición de texto enriquecido en documentos y presentaciones | MIT |
| pdfjs-dist | Visualización de PDF | Apache-2.0 |
| @cantoo/pdf-lib | Crear, modificar y cifrar PDF | MIT |
| tesseract.js | OCR local | Apache-2.0 |
| docx | Escribir DOCX | MIT |
| exceljs | Leer y escribir XLSX (celdas y estilos) | MIT |
| jszip, fast-xml-parser | Leer y escribir paquetes OOXML | MIT |
| diff | Comparar documentos | BSD-3-Clause |
| lucide-react | Iconos | ISC |

Todas permiten uso comercial y distribución cerrada. El motor de fórmulas, los lectores y
escritores de DOCX y PPTX, los gráficos y la paginación son propios.

**Descartadas por licencia**: HyperFormula (GPL-3.0) y MuPDF (AGPL). pptxgenjs se usa solo en
las pruebas para generar presentaciones de otra aplicación.

## Pruebas

- `npm test`: pruebas unitarias de la capa de archivos y de cada núcleo (fórmulas y funciones,
  lectura y escritura de DOCX, XLSX, PPTX y CSV con ida y vuelta, operaciones de edición,
  plantillas, PDF).
- `npm run test:e2e`: arranca la aplicación real con Playwright y una carpeta de datos aislada y
  recorre cada módulo de principio a fin: abrir, editar, guardar y releer el archivo, exportar a
  PDF (comprobando las páginas), buscar, filtros, presentación, recuperación, cambios externos,
  bloqueo de rutas no elegidas. Guarda capturas en `tests/e2e/capturas/`.
- CI en `windows-latest` ejecuta todo lo anterior y genera el instalador.

## Limitaciones conocidas

Cada módulo documenta las suyas en `docs/modulos/`. Las generales:

- ODT, ODS, ODP y los formatos de Office 97-2003 se reconocen pero no se abren.
- Los documentos de Office protegidos con contraseña se detectan pero no se descifran (los PDF sí).
- El instalador no está firmado: Windows SmartScreen mostrará un aviso la primera vez.
- Las pruebas usan documentos generados con las propias bibliotecas y algunos de otras
  aplicaciones; conviene probar con documentos reales de distintas procedencias.

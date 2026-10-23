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
  core/          Lógica pura de Node, probada sin Electron
    errors.ts      Errores con código estable y mensajes en español
    settings.ts    Ajustes con validación
    formats/       Detección por contenido, documentos en blanco, resumen de contenido
    files/         Guardado atómico, versiones, nombres, biblioteca, recuperación, escaneo
  main/          Proceso principal de Electron
    index.ts       Ventana (Mica en Windows 11), instancia única, archivos por línea de comandos
    protocol.ts    Esquema astra://app con política de seguridad de contenido
    ipc.ts         Única puerta de acceso al disco desde la interfaz
    store.ts       Persistencia JSON atómica y serializada
    watcher.ts     Aviso de cambios externos en archivos abiertos
  preload/       Puente mínimo y tipado (window.astra)
  renderer/      Interfaz React
    state/         Estado global y acciones
    views/         Inicio, recientes, favoritos, tipos, carpetas, vista de archivo
    components/    Barra lateral, pestañas, búsqueda global, diálogos, ajustes
    modules/pdf/   Visor PDF (pdf.js), cargado bajo demanda
```

Cada módulo de edición (documentos, hojas, presentaciones, PDF) vivirá en `renderer/modules/<módulo>` y en `core/formats/<formato>`, y compartirá el sistema de archivos, los diálogos, los ajustes y el lenguaje visual.

## Seguridad

- La interfaz no tiene acceso a Node: `contextIsolation`, `sandbox` y sin `nodeIntegration`.
- El proceso principal solo lee o escribe rutas que el usuario ha elegido (diálogo, recientes, favoritos, carpetas añadidas o argumentos de inicio). Cualquier otra devuelve `access-denied`; hay una prueba de extremo a extremo que lo comprueba.
- La interfaz se sirve desde `astra://app` con CSP estricta: sin scripts externos, sin `eval`, sin conexiones a Internet.
- La ventana no navega fuera de la aplicación y no concede permisos del navegador (cámara, ubicación…).
- Los archivos con macros (`.docm`, `.xlsm`…) se rechazan. El JavaScript y los formularios XFA de los PDF no se ejecutan.
- No hay telemetría ni servicios en la nube.

## Guardado y recuperación

- **Guardado atómico**: se escribe un temporal en la misma carpeta, se fuerza a disco y se renombra sobre el original. Si algo falla, el original queda intacto. Reintenta ante bloqueos breves del antivirus de Windows.
- **Versiones**: antes de sobrescribir se guarda una copia en `%APPDATA%/Astra Archives/versiones` (por defecto las 10 últimas).
- **Conflictos**: al guardar se compara la huella (fecha y tamaño) con la que tenía el archivo al abrirlo; si otra aplicación lo cambió, se avisa en lugar de sobrescribir.
- **Crear y duplicar nunca sobrescriben** un archivo existente.
- **Recuperación**: almacén de instantáneas listo en `core/files/recovery.ts`; lo usarán los editores a partir de la fase 2.

## Bibliotecas y licencias

| Biblioteca | Uso | Licencia |
|---|---|---|
| electron | Aplicación de escritorio | MIT |
| react, react-dom | Interfaz | MIT |
| pdfjs-dist | Visualización de PDF | Apache-2.0 |
| pdf-lib | Crear y modificar PDF | MIT |
| docx | Escribir DOCX | MIT |
| exceljs | Leer y escribir XLSX | MIT |
| pptxgenjs | Escribir PPTX | MIT |
| jszip | Leer paquetes OOXML | MIT (doble licencia MIT/GPL; se usa bajo MIT) |
| lucide-react | Iconos | ISC |

Todas permiten uso comercial y distribución cerrada.

**Descartadas por licencia**: HyperFormula (GPL-3.0; obligaría a publicar el código de la aplicación) y MuPDF (AGPL). Para el motor de fórmulas se construirá uno propio (fase 3); para la redacción permanente de PDF y el cifrado se evaluarán PDFium (BSD) y qpdf (Apache-2.0) en la fase 5.

Dependencias transitivas con avisos de seguridad (`uuid` en exceljs, `image-size` en pptxgenjs) se fuerzan a versiones corregidas con `overrides` en package.json. `npm audit` da 0 vulnerabilidades.

## Pruebas

- `npm test`: pruebas unitarias de la capa de archivos y formatos (crear, reabrir, detectar dañados, cifrados, macros, guardado atómico, conflictos, versiones, recuperación, permisos).
- `npm run test:e2e`: arranca la aplicación real con Playwright y una carpeta de datos aislada; crea documentos, abre PDF, renombra, comprueba cambios externos, persistencia tras reiniciar y bloqueo de rutas no elegidas. Guarda capturas en `tests/e2e/capturas/`.
- CI en `windows-latest` ejecuta todo lo anterior y genera el instalador.

## Limitaciones conocidas (fase 1)

- Los documentos de Word, Excel y PowerPoint se abren, se validan y se resume su contenido, pero **todavía no se editan**. La interfaz lo dice en cada archivo.
- El visor PDF muestra, amplía, gira la vista, navega y permite seleccionar y copiar texto. No edita todavía, no busca texto y no muestra anotaciones de formularios.
- CSV, ODT, ODS, ODP y los formatos de Office 97-2003 se reconocen pero no se abren.
- Los documentos de Office protegidos con contraseña se detectan pero no se descifran.
- Sin plantillas: solo documentos en blanco.
- Las asociaciones de archivos con Windows no se registran (se ofrecerán con consentimiento).
- El instalador no está firmado: Windows SmartScreen mostrará un aviso.
- Las pruebas usan documentos generados con las propias bibliotecas; falta un corpus de documentos reales de Office de distintas complejidades.

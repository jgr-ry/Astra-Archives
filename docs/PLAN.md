# Plan de trabajo y estado

Rama de integración: `suite-completa` (sobre `fase-1-base`, PR #1).

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Base: interfaz, archivos, crear/abrir, visor PDF | Hecha (PR #1) |
| Base de edición | Guardar, guardar como, exportar a PDF, imprimir, recuperación, cambios sin guardar, registro de editores | Hecha |
| 2 | Editor de documentos (DOCX) y herramientas PDF | En curso (ramas `mod-documentos`, `mod-pdf`) |
| 3 | Hojas de cálculo y motor de fórmulas | En curso (rama `mod-hojas`) |
| 4 | Presentaciones | En curso (rama `mod-presentaciones`) |
| 5 | Revisión (comentarios, control de cambios, comparar), OCR, firmas, redacción, lotes | Incluida en las ramas de módulo |
| 6 | Registro de diagnóstico, asociación de formatos, actualizaciones, atajos, instalador más ligero | Hecha en `suite-completa`; plantillas en el inicio pendientes de integrar |

## Integración pendiente

1. Revisar el diff de cada rama de módulo y rebasarla sobre `suite-completa`.
2. Conectar las plantillas (`src/core/{documents,sheets,slides}/templates.ts`) a la pantalla de inicio
   mediante `files.createFrom`.
3. Atender las «peticiones de cambios compartidos» de cada módulo.
4. Pasar todas las pruebas (unitarias y de extremo a extremo) y revisar capturas.
5. Actualizar `docs/ARQUITECTURA.md`, `README.md` y la guía de usuario.

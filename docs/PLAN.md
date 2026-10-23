# Plan de trabajo y estado

Rama de integración: `suite-completa`.

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Base: interfaz, archivos, crear/abrir, visor PDF | Hecha |
| Base de edición | Guardar, guardar como, exportar a PDF, imprimir, recuperación, cambios sin guardar, registro de editores | Hecha |
| 2 | Editor de documentos (DOCX) | Hecho ([detalle](modulos/documentos.md)) |
| 2 | Herramientas PDF | En integración (rama del módulo PDF) |
| 3 | Hojas de cálculo y motor de fórmulas | Hecho ([detalle](modulos/hojas.md)) |
| 4 | Presentaciones | En integración (rama del módulo de presentaciones) |
| 5 | Revisión de documentos (comentarios, control de cambios, comparar) | Hecho |
| 5 | OCR, firmas, redacción, lotes de PDF | En integración (rama del módulo PDF) |
| 6 | Registro de diagnóstico, asociación de formatos, actualizaciones, atajos, plantillas en el inicio, abrir arrastrando | Hecho |

## Pendiente

1. Integrar las ramas de presentaciones y PDF en `suite-completa` y pasar todas las pruebas.
2. Añadir las plantillas de presentaciones a la galería del inicio.
3. Actualizar `docs/ARQUITECTURA.md` y `README.md` con el estado final.

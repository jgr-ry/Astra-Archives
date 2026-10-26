# Plan de trabajo y estado

Rama de integración: `suite-completa`.

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Base: interfaz, archivos, crear/abrir, visor PDF | Hecha |
| Base de edición | Guardar, guardar como, exportar a PDF, imprimir, recuperación, cambios sin guardar, registro de editores | Hecha |
| 2 | Editor de documentos (DOCX) | Hecho ([detalle](modulos/documentos.md)) |
| 2 | Herramientas PDF | Hecho ([detalle](modulos/pdf.md)) |
| 3 | Hojas de cálculo y motor de fórmulas | Hecho ([detalle](modulos/hojas.md)) |
| 4 | Presentaciones | Hecho ([detalle](modulos/presentaciones.md)) |
| 5 | Revisión de documentos (comentarios, control de cambios, comparar) | Hecho |
| 5 | OCR, firmas, redacción, lotes de PDF | Hecho ([detalle](modulos/pdf.md)) |
| 6 | Registro de diagnóstico, asociación de formatos, actualizaciones, atajos, plantillas en el inicio, abrir arrastrando | Hecho |

Todos los módulos están integrados y las pruebas (unitarias y de extremo a extremo) pasan en
`suite-completa`.

## Siguientes pasos posibles

1. Probar con documentos reales de distintas procedencias (Word, Excel, PowerPoint, PDF de
   escáneres y de formularios oficiales) y corregir lo que aparezca.
2. Firmar el instalador de Windows para evitar el aviso de SmartScreen.
3. Abrir ODT/ODS/ODP y los formatos de Office 97-2003 (hoy se reconocen pero no se abren).
4. Editar el texto existente de un PDF (hoy se añade texto, anotaciones y formularios).

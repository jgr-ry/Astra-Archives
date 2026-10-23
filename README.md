# Astra Archives

Suite ofimática todo en uno para Windows: documentos, hojas de cálculo, presentaciones y PDF en una sola aplicación, con procesamiento local y sin nube obligatoria.

## Estado

| Fase | Contenido | Estado |
|---|---|---|
| 1 | Base: interfaz, gestión de archivos, crear/guardar/abrir, visor PDF | Hecha |
| 2 | Editor de documentos (DOCX) y herramientas PDF | Pendiente |
| 3 | Hojas de cálculo y motor de fórmulas | Pendiente |
| 4 | Presentaciones | Pendiente |
| 5 | Revisión, OCR, firmas, lotes | Pendiente |
| 6 | Estabilización y distribución | Pendiente |

Qué hace hoy y qué no: [docs/ARQUITECTURA.md](docs/ARQUITECTURA.md#limitaciones-conocidas-fase-1).

## Desarrollo

Requisitos: Node 22 o superior.

```sh
npm install          # instala dependencias y copia los recursos de pdf.js
npm run dev          # abre la aplicación con recarga en caliente
npm test             # pruebas unitarias
npm run test:e2e     # compila y prueba la aplicación real
npm run typecheck    # comprobación de tipos
npm run dist:win     # genera el instalador de Windows en release/
```

## Atajos de teclado

| Atajo | Acción |
|---|---|
| Ctrl K | Búsqueda global de archivos y acciones |
| Ctrl O | Abrir archivo |
| Ctrl , | Ajustes |
| Ctrl W | Cerrar pestaña |
| Ctrl Tab / Ctrl Mayús Tab | Pestaña siguiente / anterior |
| Ctrl + / Ctrl − / Ctrl 0 | Zoom del PDF / ajustar al ancho |

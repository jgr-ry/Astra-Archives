# Astra Archives

Suite ofimática todo en uno para Windows: documentos, hojas de cálculo, presentaciones y PDF en
una sola aplicación, con procesamiento local y sin nube obligatoria.

## Qué hace

| Módulo | Formatos | Resumen |
|---|---|---|
| [Documentos](docs/modulos/documentos.md) | .docx | Editor con páginas reales (la vista coincide con el PDF), estilos, listas, tablas, imágenes, notas al pie, índice, encabezados y pies, buscar y reemplazar, comentarios, control de cambios y comparación de documentos. |
| [Hojas de cálculo](docs/modulos/hojas.md) | .xlsx, .csv | Motor de fórmulas propio con 142 funciones en español, cuadrícula en canvas para libros grandes, formatos, ordenar y filtrar, tablas, validación, formato condicional, gráficos de Excel, nombres, impresión por hoja. |
| [Presentaciones](docs/modulos/presentaciones.md) | .pptx | Lienzo con formas, texto enriquecido, imágenes, tablas y gráficos; diseños, temas, transiciones y animaciones; presentación a pantalla completa con vista del moderador; PDF y PNG. |
| [PDF](docs/modulos/pdf.md) | .pdf | Visor con búsqueda, organizar páginas, unir y dividir, anotaciones, firmas, formularios, OCR local, cifrado, redacción, comparar, extraer texto y tablas, lotes. |

Común a todos: pestañas, guardado atómico con versiones, aviso de cambios externos, recuperación
tras un cierre inesperado, exportar a PDF e imprimir, plantillas, búsqueda global (Ctrl K),
tema claro y oscuro con color de acento, atajos (F1) y archivos arrastrados a la ventana.

Guía de uso: [docs/GUIA.md](docs/GUIA.md). Arquitectura y seguridad:
[docs/ARQUITECTURA.md](docs/ARQUITECTURA.md). Estado del plan: [docs/PLAN.md](docs/PLAN.md).

## Privacidad

- Todo se procesa en el equipo. No hay cuenta, telemetría ni servicios en la nube.
- La única conexión opcional es comprobar actualizaciones en GitHub, desactivada por defecto.
- No se ejecutan macros ni el JavaScript de los PDF. La aplicación solo accede a los archivos y
  carpetas que el usuario elige.

## Desarrollo

Requisitos: Node 22 o superior.

```sh
npm install          # instala dependencias y copia los recursos de pdf.js y del OCR
npm run dev          # abre la aplicación con recarga en caliente
npm test             # pruebas unitarias
npm run test:e2e     # compila y prueba la aplicación real (Playwright)
npm run typecheck    # comprobación de tipos
npm run dist:win     # genera el instalador de Windows en release/
```

Las pruebas de extremo a extremo arrancan la aplicación con una carpeta de datos aislada y dejan
capturas en `tests/e2e/capturas/`. En Linux necesitan `xvfb-run`.

## Atajos de teclado principales

| Atajo | Acción |
|---|---|
| Ctrl K | Búsqueda global de archivos y acciones |
| Ctrl O | Abrir archivo |
| Ctrl S / Ctrl Mayús S | Guardar / guardar como |
| Ctrl P | Imprimir |
| Ctrl F / Ctrl H | Buscar / buscar y reemplazar |
| Ctrl , | Ajustes |
| Ctrl W / Ctrl Mayús T | Cerrar pestaña / reabrir la última cerrada |
| Ctrl Tab / Ctrl Mayús Tab | Pestaña siguiente / anterior |
| F1 | Todos los atajos, incluidos los de cada editor |

## Licencia

© 2026 JoseGR. Todos los derechos reservados: puedes instalarla y usarla gratis, pero no copiar ni
repartir su código. Ver [LICENSE](LICENSE).

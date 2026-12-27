---
name: triaje-qa
description: Procesa los reportes crudos de la columna "Bandeja QA" (capturas, clips de replay, maquetas Antes/Después y explicaciones en voz+láser generadas por MesaDeQa), inspecciona imágenes/fotogramas y telemetría, cruza contra el código fuente del proyecto, agrupa reportes con la misma causa raíz y crea tarjetas oficiales en Backlog. Úsala siempre que el usuario diga "procesa la Bandeja QA", "revisa los reportes de QA", "agrupa las capturas de QA" o invoque triaje-qa.
---

# Triaje de Bandeja QA (`MesaDeQa`)

Esta skill es **agnóstica**: funciona en cualquier proyecto registrado en `~/.mesa-qa/config.json` (o con `.mesa-qa.json` en su raíz).

## Reglas de seguridad
- Nunca incluyas datos reales (nombres, cédulas, correos, tokens, claves) en Issues nuevos ni en comentarios.
- Nunca hagas `git commit` de adjuntos `.png`, `.webm` ni `.json` de QA: descárgalos en una carpeta temporal ignorada por git (en Ceiba: `.ai-workspace/scratch/triaje-qa/`).
- No modifiques `main` directamente: este flujo solo **lee** código y **gestiona Issues/tablero**.

## Procedimiento paso a paso

1. **Identificar el proyecto activo**
   - Lee `.mesa-qa.json` en la raíz del proyecto o busca la entrada correspondiente en `~/.mesa-qa/config.json` (si está disponible el MCP `mesa-qa`, llama a `listar_bandeja_qa`).
   - Respeta las convenciones y etiquetas reales del proyecto (por ejemplo en Ceiba lee `docs/operacion/trabajo-en-equipo.md` / etiquetas `area:*`, `toca-migracion`, `bloquea-lote`).

2. **Listar la Bandeja QA**
   - GitHub: `gh issue list -R <repo> --label <etiqueta> --state open --json number,title,url,body,createdAt --limit 100`.
   - Local: revisa la carpeta de respaldo indicada en la config (`reporte.json` y `reporte.md`).

3. **Descargar e inspeccionar todas las evidencias**
   - Para cada reporte de GitHub con adjuntos en `<mediaRelease>`:
     ```bash
     gh release download <mediaRelease> -R <repo> -p "<reporteId>-*" -D <carpetaTemporal>/<reporteId> --clobber
     ```
   - Inspecciona **visualmente** con tu herramienta de lectura de imágenes/video:
     - `captura.png` / `captura-limpia.png` (Disparo en Frío: busca `:hover`, tooltips, menús Radix y pines `① ② ③`).
     - `antes.png` y `despues.png` (Maqueta en Vivo: compara el acomodo y lee `operacionesMaqueta` en `reporte.json`).
     - `frames/*.png` y `video.webm` (Replay 30 s y Señalar y Hablar: revisa la secuencia de fotogramas alrededor del `F5`, clic o error HTTP).
     - En reportes de modo **`voz`** (`Señalar y Hablar`): si la transcripción automática está incompleta o ausente, **escucha/transcribe directamente `audio.ogg` o `video.webm`** (`read_file` con `AudioOptions` o `VideoOptions` con `ContentLayers: ["frames", "transcript"]`) y cruza cada frase con `senalesDeVoz` (puntos numerados `① ② ③` y áreas `▭` con `elementosEnArea`).
   - Lee `reporte.json` completo: `pines`, `operacionesMaqueta`, `marcasDeVoz`, `senalesDeVoz` y `telemetria` (peticiones fallidas, errores de consola, recargas `F5`).

4. **Cruzar contra el código real del proyecto**
   - Ubica cada componente o `archivo:línea` reportado (desde `data-qa-origen`, `react-fiber`, `vue`, `svelte` o `selector`).
   - Comprueba si varios reportes apuntan al mismo archivo, componente o causa raíz (por ejemplo, 3 capturas distintas provocadas por el mismo bug de CSS o el mismo estado de caché).
   - Distingue claramente entre: **defecto real**, **mejora de UX/layout**, **propuesta de diseño** y **falso positivo / ya corregido en `main`**.

5. **Agrupar y crear tarjetas oficiales en `Backlog`**
   - Antes de crear, presenta una tabla resumen si el usuario pide confirmación, o créalas directamente si ya te pidió procesar la bandeja de corrido.
   - Cada tarjeta oficial en `Backlog` debe ser autocontenida:
     - Título claro en español que describa el problema o cambio (no «Bug en pantalla»).
     - Etiquetas reales del repositorio que apliquen (p. ej. `area:web`, `bug` / `enhancement`, `accessibility`).
     - Sección **Reportes agrupados:** enlaces `#N1`, `#N2`, ...
     - Sección **Qué ocurre / Qué se pide** (con detalles de pines, diff de maqueta Antes→Después o transcripción).
     - Sección **Archivos implicados** (`ruta:línea` verificada en el código).
     - Sección **Criterios de aceptación** verificables.
   - Añade la tarjeta oficial al Project v2 del proyecto en la columna **`Backlog`**.

6. **Cerrar o enlazar las entradas crudas**
   - En cada Issue crudo de `Bandeja QA` ya procesado, comenta `Procesado y agrupado en #<tarjeta_oficial>` (o `Ya corregido / no reproducible: <razón>`) y ciérralo con `gh issue close <n> -R <repo>`.
   - Al final, entrega un resumen corto: cuántas entradas entraron, cuántas tarjetas oficiales se crearon y qué quedó pendiente de aclaración del usuario.

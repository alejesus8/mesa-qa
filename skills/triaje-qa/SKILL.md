---
name: triaje-qa
description: Procesa los reportes crudos de la columna "Bandeja QA" (capturas, clips de replay, maquetas Antes/Después y explicaciones en voz+láser generadas por MesaDeQa), inspecciona imágenes/fotogramas y telemetría, cruza contra el código fuente del proyecto, agrupa reportes con la misma causa raíz y crea tarjetas oficiales en Backlog. Úsala siempre que el usuario diga "procesa la Bandeja QA", "revisa los reportes de QA", "agrupa las capturas de QA" o invoque triaje-qa.
---

# Triaje de Bandeja QA (`MesaDeQa`)

Esta skill es **agnóstica** (sirve para cualquier proyecto web y para cualquier agente de IA: **Google Antigravity / Gemini CLI**, **Anthropic Claude Code**, **OpenAI Codex CLI / Cursor**). Funciona con proyectos registrados en `~/.mesa-qa/config.json` o con un `.mesa-qa.json` en la raíz del repo.

## Reglas de seguridad
- Nunca incluyas datos reales (nombres, documentos, correos, tokens, claves) en Issues nuevos ni en comentarios.
- Nunca hagas `git commit` de adjuntos `.png`, `.webm`, `.ogg` ni `.json` de QA: descárgalos en una carpeta temporal ignorada por git (por ejemplo `/tmp/mesa-qa-triaje/<reporteId>` o la carpeta temporal del proyecto si ya está en `.gitignore`).
- No modifiques `main` directamente: este flujo solo **lee** código y **gestiona Issues/tablero**.

## Procedimiento paso a paso

1. **Identificar el proyecto activo**
   - Lee `.mesa-qa.json` en la raíz del proyecto o busca la entrada correspondiente en `~/.mesa-qa/config.json`.
   - Si tienes conectado el servidor MCP `mesa-qa`, llama a `listar_bandeja_qa` (y usa `leer_reporte_qa` para cada reporte).
   - Revisa `AGENTS.md`, `CLAUDE.md` o la documentación de flujo del repo para respetar sus etiquetas y convenciones reales.

2. **Listar la Bandeja QA**
   - **GitHub:** `gh issue list -R <repo> --label <etiqueta> --state open --json number,title,url,body,createdAt --limit 100`.
   - **Local:** revisa la carpeta de reportes indicada en la config (`reporte.json` y `reporte.md`).

3. **Descargar e inspeccionar todas las evidencias**
   - Para cada reporte de GitHub con adjuntos en `<mediaRelease>`:
     ```bash
     gh release download <mediaRelease> -R <repo> -p "<reporteId>-*" -D /tmp/mesa-qa-triaje/<reporteId> --clobber
     ```
   - Inspecciona **visualmente** los archivos según tu ecosistema:
     - `captura.png` / `captura-limpia.png` (**Disparo en Frío**): busca `:hover`, tooltips, menús desplegables y pines `① ② ③`.
     - `antes.png` y `despues.png` (**Maqueta en Vivo**): compara el acomodo y lee `operacionesMaqueta` en `reporte.json`.
     - `frames/*.png` y `video.webm` (**Replay 30 s** y **Señalar y Hablar**): revisa la secuencia de fotogramas alrededor de `F5`, clic o error HTTP.
   - Manejo de audio en reportes **`voz` (`Señalar y Hablar`)**:
     - **Google (Antigravity / Gemini CLI):** si la transcripción automática está incompleta o vacía, lee directamente `audio.ogg` o `video.webm` con tu herramienta de lectura multimedia (`read_file`) y cruza cada frase con `senalesDeVoz` (puntos numerados `① ② ③` y áreas `▭` con `elementosEnArea`).
     - **Anthropic (Claude Code):** usa las marcas de `marcasDeVoz` y `senalesDeVoz` en `reporte.json` junto con `frames/*.png`. Si falta transcripción del audio y está disponible `OPENAI_API_KEY`, `GROQ_API_KEY`, `GEMINI_API_KEY` o Whisper local (`MESA_QA_WHISPER_BIN`), puedes transcribir `audio.ogg` localmente; si no, avisa al usuario qué frase falta.
     - **OpenAI (Codex CLI / Cursor):** revisa `frames/*.png` y `reporte.json`. Si falta transcripción de `audio.ogg` y está configurada `OPENAI_API_KEY` (o Whisper local), transcribe el audio con `/v1/audio/transcriptions` o el binario local antes de cruzar con `senalesDeVoz`.
   - Lee `reporte.json` completo: `pines`, `operacionesMaqueta`, `marcasDeVoz`, `senalesDeVoz` y `telemetria` (peticiones fallidas, errores de consola, recargas `F5`).

4. **Cruzar contra el código real del proyecto**
   - Ubica cada componente o `archivo:línea` reportado (desde `data-qa-origen`, `react-fiber`, `vue`, `svelte` o `selector`).
   - Comprueba si varios reportes apuntan al mismo archivo, componente o causa raíz (por ejemplo, 3 capturas distintas provocadas por el mismo bug de CSS o el mismo estado de caché).
   - Distingue claramente entre: **defecto real**, **mejora de UX/layout**, **propuesta de diseño** y **falso positivo / ya corregido en `main`**.

5. **Agrupar y crear tarjetas oficiales en `Backlog`**
   - Si el usuario pidió confirmar antes de crear, presenta primero una tabla resumen; si pidió procesar la bandeja de corrido, crea las tarjetas directamente.
   - Cada tarjeta oficial en `Backlog` debe ser autocontenida:
     - Título claro en español que describa el problema o cambio (no «Bug en pantalla»).
     - Etiquetas reales del repositorio que apliquen (por ejemplo `bug`, `enhancement`, `accessibility`, etiquetas de área del proyecto).
     - Sección **Reportes agrupados:** enlaces `#N1`, `#N2`, ...
     - Sección **Qué ocurre / Qué se pide** (detalles de pines, diff de maqueta Antes→Después o transcripción sincronizada con puntos/áreas).
     - Sección **Archivos implicados** (`ruta:línea` verificada en el código).
     - Sección **Criterios de aceptación** verificables.
   - Si el proyecto usa GitHub Projects v2, añade la tarjeta oficial en la columna **`Backlog`**.

6. **Cerrar o enlazar las entradas crudas**
   - En cada Issue crudo de `Bandeja QA` ya procesado, comenta `Procesado y agrupado en #<tarjeta_oficial>` (o `Ya corregido / no reproducible: <razón>`) y ciérralo con `gh issue close <n> -R <repo>`.
   - Al final, entrega un resumen corto: cuántas entradas entraron, cuántas tarjetas oficiales se crearon y qué quedó pendiente de aclaración del usuario.

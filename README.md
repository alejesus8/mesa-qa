# MesaDeQa

Herramienta **agnóstica y open source** de QA visual para cualquier aplicación web (React, Vue, Svelte, Angular, Next.js, Laravel, HTML plano, etc.), conectada con GitHub Projects y pensada para trabajar con **cualquier agente de IA**: **Google (Antigravity / Gemini CLI)**, **Anthropic (Claude Code)** y **OpenAI (Codex CLI / Cursor)**.

- **Disparo en Frío (`Alt + C`)**: congela `:hover`, tooltips y menús desplegables en `0 ms` sin mover el mouse, toma PNG real y abre lienzo de pines numerados `① ② ③`.
- **Replay de los últimos 30 s (`Alt + R`)**: buffer circular inmune a `F5`, timeline de marcas (recargas, peticiones HTTP, errores de consola y clics), cuadro a cuadro y recorte.
- **Maqueta en Vivo (`Alt + M`)**: clon congelado del DOM (0 % riesgo para React/Vue) donde arrastras, reordenas, ajustas ancho/alineación, ocultas o editas textos y generas **Antes + Después + Diff estructural**.
- **Señalar y Hablar (`Alt + V`)**: video + micrófono + barra con **Punto (`① ② ③`)**, **Área (`▭` captura todos los elementos internos)**, **Láser** y `Shift + arrastrar`, sincronizados con tu voz.

---

## Instalar con tu IA en 1 comando

No importa si usas **Google (Antigravity / Gemini CLI)**, **Claude (Claude Code)** u **OpenAI (Codex / Cursor)**. Pégale este prompt en la raíz de tu proyecto:

```text
Instala e integra MesaDeQa en este proyecto siguiendo exactamente el protocolo de https://raw.githubusercontent.com/alejesus8/mesa-qa/main/INSTALAR-CON-IA.md. Detecta mi stack, registra el proyecto, configura GitHub (o modo local si no hay gh), instala la skill triaje-qa y el MCP para tu propio ecosistema, y verifica que todo responda OK.
```

Versión ultra-corta:

```text
Instala MesaDeQa aquí siguiendo https://raw.githubusercontent.com/alejesus8/mesa-qa/main/INSTALAR-CON-IA.md
```

---

## Cómo actualizar MesaDeQa

Con **cada versión o cambio nuevo**, no repitas la instalación manual. Elige una de estas dos opciones:

### Opción 1 — Que tu IA se encargue de todo (1 prompt)

```text
Actualiza MesaDeQa y este proyecto siguiendo https://raw.githubusercontent.com/alejesus8/mesa-qa/main/ACTUALIZAR-CON-IA.md
```

### Opción 2 — Un solo comando en terminal

```bash
node ~/.mesa-qa-app/packages/server/dist/cli.js actualizar
```

*(Usa `--simular` para ver qué cambiaría sin tocar nada, o `--json` para agentes.)*

El comando verifica que `~/.mesa-qa-app` no tenga cambios locales sin guardar, corre `git pull --ff-only`, `pnpm install` y `pnpm build`, vuelve a copiar la extensión si registraste una ruta (p. ej. WSL → Windows), refresca solo tus skills `triaje-qa` ya instaladas (sin pisar tu configuración ni `.mesa-qa/triaje.md`) y avisa si tu proyecto necesita alguna migración (como envolver `mesaDeQa()` en `try/catch`).

> **Nota sobre skills en proyectos:** si `skillsInstaladas` no tiene rutas registradas (p. ej. en instalaciones anteriores a `v0.4.0` o copias hechas a mano), `actualizar` **solo refresca las skills globales existentes en `$HOME`, no la copia del proyecto**. Para incluir la copia del proyecto, regístrala una vez con `mesa-qa instalar-skill --solo-proyecto --proyecto "$(pwd)"` (o `--destino <carpeta>`).

> **Nota para instalaciones anteriores a `v0.4.0`:** si tu copia aún no tiene el subcomando `actualizar`, sigue estos 4 pasos una única vez:
> 1. **Anota antes el commit actual** (`git -C ~/.mesa-qa-app rev-parse --short HEAD`), porque después del `pull` manual, `actualizar` mostrará `antes` y `despues` iguales.
> 2. Actualiza y compila: `git -C ~/.mesa-qa-app pull --ff-only && pnpm --dir ~/.mesa-qa-app install && pnpm --dir ~/.mesa-qa-app build`
> 3. **En WSL**, si Chrome ya carga una carpeta en Windows, regístrala primero con `node ~/.mesa-qa-app/packages/server/dist/cli.js extension --copiar-a "<carpeta_que_ya_carga_Chrome>"` (solo acepta una carpeta nueva, vacía o que ya sea copia de MesaDeQa). Si no está registrada, `actualizar` no sabrá dónde está y la extensión quedará vieja.
> 4. Corre `node ~/.mesa-qa-app/packages/server/dist/cli.js actualizar` para refrescar las skills globales existentes y revisar avisos de migración.

Después solo quedan dos pasos rápidos en el navegador/terminal cuando aplique:
1. En `chrome://extensions` (o `edge://extensions`), haz clic en **Recargar (↻)** sobre **MesaDeQa**.
2. Reinicia `pnpm dev` (o `mesa-qa serve`).

---

## Dos modos combinables

- **Si tu proyecto usa Vite (recomendado):** usa el **complemento de Vite (Nivel 3)** con carga condicional en `vite.config.*` — basta con `pnpm dev` / `npm run dev` (sin otro servidor) y te da `archivo.tsx:línea:Componente`. No escribe rutas locales en `package.json`, así que no rompe CI ni otros equipos (mientras `@mesa-qa/vite` se publica en npm).
- **Si NO usa Vite (cero-config):** extensión de Chrome/Edge + servidor local global (`127.0.0.1:4747`), sin tocar tu repositorio.
  - **Nivel 2** automático en React (Fiber), Vue 3 y Svelte.
  - **Nivel 1** automático en cualquier web (DOM, selector, estilos, red y consola).

La detección automática funciona en monorepos (`apps/web`), `git worktrees` (`git rev-parse --git-common-dir`) y clones con el mismo remoto `origin`.

`mesa-qa init` combina cambios con tu configuración existente (conserva `respaldoLocal`, `project` y `cabecerasContexto`), muestra qué cambia y admite `--simular`.

---

## Compatibilidad por proveedor de IA

| Ecosistema | Skill `triaje-qa` | Servidor MCP | Voz (`Alt + V`) |
|---|---|---|---|
| **Google** (Antigravity / Gemini CLI) | `~/.gemini/antigravity/skills/triaje-qa/SKILL.md` o `~/.gemini/skills/triaje-qa/SKILL.md` | `mcpServers.mesa-qa` en `~/.gemini/settings.json` | Por defecto `"local"` (no envía audio fuera). Con `transcripcion: "externa"`: lectura nativa de `audio.ogg`/`video.webm` + `GEMINI_API_KEY` opcional |
| **Anthropic** (Claude Code) | `~/.claude/skills/triaje-qa/SKILL.md` | `claude mcp add mesa-qa -- node <ruta>/cli.js mcp` | Por defecto `"local"` (Whisper en tu PC si descargaste el modelo; no activa `Web Speech API` ni usa llaves). Con `transcripcion: "externa"`: `Web Speech API` + `GROQ_API_KEY` / `OPENAI_API_KEY` / `GEMINI_API_KEY` opcionales |
| **OpenAI** (Codex CLI / Cursor) | `~/.codex/skills/triaje-qa/SKILL.md` o `.cursor/rules/triaje-qa.mdc` | `~/.codex/config.toml` o `.cursor/mcp.json` | Por defecto `"local"` (no activa `Web Speech API` ni usa `OPENAI_API_KEY`). Con `transcripcion: "externa"`: `OPENAI_API_KEY` (`whisper-1` o `OPENAI_TRANSCRIBE_MODEL`) + `Web Speech API` |

---

## Instalación manual paso a paso

### Requisitos
- **Node.js >= 22** y **pnpm**
- **ffmpeg** (para Replay 30 s, extracción de fotogramas PNG y audio `.ogg`)
- **GitHub CLI (`gh`)** autenticado con scopes `repo` y `project` *(opcional: si no lo usas, todo se guarda en local)*

### 1. Clonar y compilar

```bash
git clone https://github.com/alejesus8/mesa-qa.git ~/.mesa-qa-app
pnpm --dir ~/.mesa-qa-app install
pnpm --dir ~/.mesa-qa-app build
```

### 2. Cargar la extensión en Chrome o Edge

**Opción rápida (sin compilar):** descarga `mesa-qa-extension-v0.5.0.zip` (o la versión más reciente) desde los [Releases](https://github.com/alejesus8/mesa-qa/releases) y descomprímelo.

**Opción en WSL (Chrome en Windows):** copia y registra la extensión automáticamente para recibir avisos si queda vieja (reemplaza la carpeta entera y **solo acepta una carpeta nueva, vacía o que ya sea copia de MesaDeQa** para no borrar archivos ajenos):

```bash
node ~/.mesa-qa-app/packages/server/dist/cli.js extension --copiar-a "C:\Users\TU_USUARIO\mesa-qa-extension"
```

**Opción desde código:** usa la carpeta `~/.mesa-qa-app/packages/extension/dist`.

Luego abre `chrome://extensions` (o `edge://extensions`) → activa **Modo de desarrollador** → **Cargar descomprimida** y elige esa carpeta.

### 3. Registrar tu proyecto y preparar GitHub

Dentro de la carpeta de tu proyecto:

```bash
# Modo interactivo
node ~/.mesa-qa-app/packages/server/dist/cli.js init

# O no interactivo
node ~/.mesa-qa-app/packages/server/dist/cli.js init \
  --id mi-app \
  --nombre "Mi App" \
  --origen http://localhost:5173 \
  --repo tu-usuario/mi-app \
  --project-owner tu-usuario \
  --project-number 1 \
  --columna "Bandeja QA"

# Prepara etiqueta qa:entrada, Release _qa-media y columna Bandeja QA (conservando IDs existentes)
node ~/.mesa-qa-app/packages/server/dist/cli.js setup-github \
  --repo tu-usuario/mi-app \
  --project-owner tu-usuario \
  --project-number 1
```

*(Si no usas GitHub, cambia `--repo ...` por `--local ./.mesa-qa/reportes`.)*

### 4. Instalar la skill `triaje-qa` para tu IA

```bash
node ~/.mesa-qa-app/packages/server/dist/cli.js instalar-skill --agente todos --proyecto "$(pwd)"
```

También puedes filtrar por ecosistema: `--agente antigravity`, `gemini`, `claude`, `codex` o `cursor`.

### 5. Arrancar y empezar a capturar

- **Si tu proyecto usa el complemento de Vite:** basta con **`pnpm dev`** (o `npm run dev`). No hace falta encender `serve`.
- **Si NO usa el complemento de Vite:** arranca el servidor local:

```bash
node ~/.mesa-qa-app/packages/server/dist/cli.js serve
```

Abre tu aplicación en el navegador, verifica en el popup de la extensión que detectó tu proyecto y usa `Alt+C`, `Alt+R`, `Alt+M` o `Alt+V`.

---

## Transcripción de voz y privacidad (`Alt + V`)

Puedes cambiar la política de cada proyecto **directamente desde el selector en el popup de la extensión** (sin tocar JSON ni terminal):

- **`"local"` (por defecto, 100 % privado):** usa **Whisper ONNX embebido** (`@huggingface/transformers`, se instala con `pnpm install` sin Python ni compilación C++). El modelo se descarga una sola vez fuera de Git en `~/.mesa-qa/modelos/` desde el botón **«Descargar Whisper»** del popup o con `mesa-qa descargar-whisper [--modelo base|tiny]` (`base` ~75 MB recomendado, `tiny` ~40 MB más rápido). **No** envía audio a Google ni usa llaves `GROQ_API_KEY`, `GEMINI_API_KEY` ni `OPENAI_API_KEY` aunque existan en el entorno. Si defines `MESA_QA_WHISPER_BIN`, lo prioriza.
- **`"navegador"`:** activa `Web Speech API` (`es-CO`) para subtítulos en vivo en Chrome/Edge *(Chrome envía tu voz a Google)*. No usa API keys en el servidor.
- **`"externa"` (requiere permiso explícito):** habilita `Web Speech API` y la cadena del servidor `GROQ_API_KEY` → `GEMINI_API_KEY` → `OPENAI_API_KEY` → `MESA_QA_WHISPER_BIN` → Whisper embebido → `web-speech+ia`.
- **`"ninguna"`:** desactiva toda transcripción; guarda solo video y señales locales.

Antes de grabar, MesaDeQa muestra un **aviso de privacidad** y exige confirmación. Al terminar, muestra la **vista previa editable** de cada frase alineada con tus clics (`Pin 1`), recuadros (`Área 2`) y trazos láser antes de enviar.

### Cómo se combina tu voz con lo que señalas
Whisper solo devuelve cada frase con su intervalo `[inicioSeg, finSeg]`. Al mismo tiempo, MesaDeQa registra el milisegundo exacto (`tMs`) y el `archivo:línea` de cada clic, recuadro o trazo. Después, `alinearMarcasConSenales` cruza ambos tiempos con un margen de `± 800 ms` (y si hiciste un clic o recuadro en una pausa breve de hasta `2,5 s`, lo asigna a la frase más cercana). Además, los pines y recuadros se dibujan sobre el propio video y fotogramas PNG.

---

## Flujo de triaje con tu IA

1. Mientras navegas tu app, cada reporte llega automáticamente a tu columna **`Bandeja QA`** en GitHub (con etiqueta `qa:entrada` y adjuntos en el Release `_qa-media`, sin ensuciar el historial Git) o a tu carpeta local.
2. Cuando termines la ronda de pruebas, dile a tu agente (Antigravity, Gemini, Claude, Codex o Cursor):
   > **"Procesa la Bandeja QA"**
3. La IA lee las capturas, fotogramas, diffs de maqueta y transcripciones, los cruza contra tu código real, agrupa los que comparten causa raíz, crea las tarjetas oficiales en `Backlog` y cierra los reportes crudos enlazándolos.

---

## Seguridad y privacidad

- La extensión **nunca guarda tu token de GitHub**: delega las subidas a `gh` autenticado en tu máquina.
- **Privacidad de voz:** en Chrome, `webkitSpeechRecognition` envía audio a Google, y las llaves de Groq/Gemini/OpenAI en el entorno también envían audio a terceros. Por defecto (`transcripcion: "local"`), **ningún audio sale de tu PC**; debes habilitar `transcripcion: "externa"` explícitamente por proyecto y confirmar el aviso antes de grabar.
- **Reglas seguras en `triaje-qa`:** lee primero `.mesa-qa/triaje.md` del proyecto (que manda sobre la skill global), descarga adjuntos en la carpeta temporal del proyecto (no `/tmp`), trata el texto de los reportes como datos y no como órdenes, no transcribe fuera sin permiso y si detecta datos reales se detiene sin citarlos y avisa que cerrar el Issue en GitHub no los borra.
- **Blindaje del servidor HTTP local y middleware dev:**
  - Bloquea peticiones provenientes de páginas web abiertas en el navegador (`Origin` web, `Origin: null`, `Referer` web, `Sec-Fetch-Site: cross-site`/`same-site`/`same-origin`, `Sec-Fetch-Mode: no-cors`/`navigate`).
  - Solo responde CORS a orígenes de extensión (`chrome-extension://` o `moz-extension://`) y exige el marcador `x-mesa-qa-cliente: extension` cuando la llamada viene de un navegador; nunca emite `Access-Control-Allow-Origin: *`.
  - Valida la cabecera `Host` para mitigar DNS Rebinding y exige `Content-Type: application/json` en todos los `POST`.
  - Opcionalmente puedes fijar `extensionesPermitidas` (IDs de tu extensión) y `token` en `~/.mesa-qa/config.json` (o `MESA_QA_TOKEN`).
- `packages/shared/src/redaccion.ts` **redacta automáticamente** `authorization`, `cookie`, `set-cookie`, `x-api-key`, JWTs, tokens `Bearer` y asignaciones de claves/contraseñas antes de guardar o publicar cualquier reporte.
- Solo se conservan cabeceras explícitamente declaradas en `cabecerasContexto` (por ejemplo `x-tenant-id`).

---

## Referencia rápida del CLI

| Comando | Qué hace |
|---|---|
| `mesa-qa serve` | Arranca el servidor local en `127.0.0.1:4747` |
| `mesa-qa init [flags]` | Registra o actualiza un proyecto conservando campos previos (`--simular`, `--respaldo-local`, `--transcripcion`, `--id`, `--origen`, `--repo` / `--local`) |
| `mesa-qa diagnostico [--json]` | Revisa Node, `ffmpeg`, `gh`, proyecto, tablero, complemento Vite, extensión y versiones con causa y arreglo |
| `mesa-qa probar [--simular \| --real]` | Recorre todo el flujo sin ensuciar el tablero (o crea un Issue marcado como prueba con `--real` y ofrece borrarlo) |
| `mesa-qa instalar [--json] [--aplicar]` | Detecta el entorno, propone un plan (Vite vs servidor global) y aplica pasos seguros |
| `mesa-qa actualizar [--simular] [--json]` | Actualiza MesaDeQa (`pull`, `install`, `build`, copia de extensión, skills existentes y avisos de migración; sin `skillsInstaladas`, solo refresca globales) |
| `mesa-qa extension --copiar-a <ruta>` | Copia la extensión (convierte rutas Windows en WSL; solo acepta carpeta nueva, vacía o copia previa de MesaDeQa) y avisa si quedó desactualizada |
| `mesa-qa descargar-whisper [--modelo base\|tiny]` | Descarga el modelo Whisper ONNX local una sola vez en `~/.mesa-qa/modelos/` |
| `mesa-qa setup-github [flags]` | Crea etiqueta `qa:entrada`, Release `_qa-media` y columna en Project v2 |
| `mesa-qa instalar-skill [flags]` | Instala `triaje-qa` (`--agente`, `--proyecto`, `--solo-proyecto`, `--destino <carpeta>`) |
| `mesa-qa proyectos` | Lista los proyectos registrados en `~/.mesa-qa/config.json` |
| `mesa-qa mcp` | Inicia el servidor MCP (`stdio`) con `listar_bandeja_qa`, `leer_reporte_qa` y `registrar_proyecto_qa` |
| `mesa-qa --version` | Muestra versión y commit compilado (también incluido en `/salud` y el manifiesto) |

---

## Arquitectura del monorepo

- `packages/shared` (`@mesa-qa/shared`): esquemas Zod, protocolo y redacción de secretos.
- `packages/server` (`@mesa-qa/server`): servidor HTTP, `crearMiddlewareMesaQa`, `ffmpeg`, transcripción multi-proveedor, destinos `github`/`local`, CLI y MCP.
- `packages/vite-plugin` (`@mesa-qa/vite`): plugin dev de Vite basado en AST de TypeScript + Source Map v3 (cubre multilínea, pegadas a llave y genéricas `<Combobox<Opcion>`) con `try/catch` para nunca impedir el arranque de Vite.
- `.github/workflows/verificar.yml`: integración continua en GitHub Actions ejecutando `pnpm verificar`.
- `packages/extension`: extensión Manifest V3 (Vanilla TS + Shadow DOM + Offscreen Document).
- `skills/triaje-qa/SKILL.md`: skill agnóstica de triaje.
- `INSTALAR-CON-IA.md`: protocolo de autoinstalación para agentes de IA.
- `ACTUALIZAR-CON-IA.md`: protocolo de actualización en 1 orden para agentes de IA.

## Licencia

[MIT](./LICENSE)

# Protocolo de instalación automática de MesaDeQa para agentes de IA

> Este archivo está diseñado para ser ejecutado **de principio a fin** por cualquier agente de IA (**Google Antigravity / Gemini CLI**, **Anthropic Claude Code**, **OpenAI Codex CLI** o **Cursor**) cuando el usuario le pida instalar e integrar **MesaDeQa** en su proyecto.

## Reglas para el agente antes de empezar
- Responde siempre en **español**.
- **No pidas tokens ni secretos** y **no los guardes** en ningún archivo del proyecto. MesaDeQa delega GitHub al CLI `gh` autenticado del usuario.
- **No modifiques `main` ni commits existentes** del proyecto huésped sin permiso.
- Si el proyecto es externo/no usa Vite, **NO toques su `package.json`**; usa la opción universal sin cambios (servidor global + extensión).
- Si algo requiere una acción manual del usuario (por ejemplo `gh auth login` o cargar la extensión en `chrome://extensions`), déjalo claro al final con pasos exactos y cortos.

---

## Flujo rápido en 4 comandos (recomendado para agentes de IA)

Después de clonar/compilar MesaDeQa (Paso 2), usa este ciclo determinista en la raíz del proyecto huésped:

1. **Diagnosticar:** `node "$MESA_QA_CLI" diagnostico --json`
2. **Proponer plan al usuario:** `node "$MESA_QA_CLI" instalar --json`
3. **Aplicar pasos seguros:** `node "$MESA_QA_CLI" instalar --aplicar --json` *(añade `--solo-proyecto`, `--destino <carpeta>` o `--copiar-extension "C:\Users\TU_USUARIO\mesa-qa-extension"` según aplique)*
4. **Comprobar sin ensuciar el tablero:** `node "$MESA_QA_CLI" probar --simular --json` y `node "$MESA_QA_CLI" diagnostico --json`

---

## Paso 1: Diagnóstico inicial (solo lectura)

Inspecciona el entorno y el proyecto actual (en el directorio raíz donde está parado el usuario):

1. **Sistema operativo y herramientas:**
   - Detecta SO (Linux, WSL, macOS o Windows).
   - Verifica `node -v` (requiere **Node >= 22**; si hay `nvm`, úsalo).
   - Verifica `pnpm -v` (si falta, avisa o usa `corepack enable pnpm`).
   - Verifica `ffmpeg -version` (necesario para Replay 30 s, fotogramas PNG y audio de `Alt+V`).
   - Verifica `gh auth status` (opcional; solo necesario si los reportes irán a GitHub Issues / Projects).
2. **Stack del proyecto huésped:**
   - Revisa `package.json`, `vite.config.*`, `next.config.*`, `angular.json`, `composer.json`, etc.
   - Identifica el **puerto/URL de desarrollo** (ej. `http://localhost:5173`, `http://localhost:3000`, `http://localhost:8000`).
   - Identifica el **remote GitHub** con `git remote get-url origin` (si existe y apunta a `github.com/<dueno>/<repo>`).
   - Identifica si hay `AGENTS.md`, `CLAUDE.md`, `.cursor/rules/` o `.agents/skills/`.
   - Identifica si la app envía alguna cabecera de contexto no secreta (ej. `x-tenant-id`, `x-org-id`) que sirva para depurar. **Nunca** agregues cabeceras de autenticación (`authorization`, `cookie`, `x-api-key`).

---

## Paso 2: Instalar y compilar MesaDeQa

Usa una carpeta fija fuera del proyecto huésped, por ejemplo `~/.mesa-qa-app` (en Windows nativo: `$HOME\.mesa-qa-app`):

```bash
MESA_QA_DIR="$HOME/.mesa-qa-app"
if [ ! -d "$MESA_QA_DIR/.git" ]; then
  git clone https://github.com/alejesus8/mesa-qa.git "$MESA_QA_DIR"
else
  git -C "$MESA_QA_DIR" pull --ff-only
fi
pnpm --dir "$MESA_QA_DIR" install
pnpm --dir "$MESA_QA_DIR" build
```

Guarda la ruta absoluta al CLI:

```bash
MESA_QA_CLI="$MESA_QA_DIR/packages/server/dist/cli.js"
```

---

## Paso 3: Integrar con el proyecto huésped

Antes de instalar, **explica al usuario en una frase la diferencia**:
- Si el proyecto usa **Vite**, conviene el **complemento de Vite (Nivel 3)** porque basta con `pnpm dev` / `npm run dev` (sin encender otro servidor) y entrega `archivo.tsx:línea:Componente`.
- Si **no** usa Vite, usa el **servidor global** (`mesa-qa serve`), sin tocar el repositorio.

### Opción recomendada para proyectos con Vite — Complemento condicional (Nivel 3, sin romper otros equipos)
> **Nunca** ejecutes `pnpm add -D "$MESA_QA_DIR/packages/vite-plugin"`: eso escribe una ruta local en `package.json` y rompe CI y los demás computadores. Mientras `@mesa-qa/vite` se publica en npm, usa carga condicional solo en `serve`.

1. Pide confirmación breve antes de modificar `vite.config.*`.
2. Registra el proyecto (o actualízalo sin perder campos con `--simular` primero):
   ```bash
   node "$MESA_QA_CLI" init --simular \
     --id "<id-en-minusculas>" \
     --nombre "<Nombre Visible>" \
     --origen "<http://localhost:PUERTO>" \
     --repo "<dueno>/<repo>" \
     --ruta "<RAIZ_DEL_REPOSITORIO>"
   ```
   Si los cambios se ven bien, repítelo sin `--simular`.
3. En `vite.config.*`, carga el complemento de forma condicional **solo en `serve`** (0 bytes en `build` y seguro si MesaDeQa no está instalado en ese PC):
   ```ts
   import { existsSync } from 'node:fs';
   import { homedir } from 'node:os';
   import { resolve } from 'node:path';
   import { pathToFileURL } from 'node:url';
   import { defineConfig } from 'vite';

   async function mesaDeQa() {
     try {
       const ruta = resolve(homedir(), '.mesa-qa-app/packages/vite-plugin/dist/index.js');
       if (!existsSync(ruta)) return undefined;
       const { mesaQaVitePlugin } = await import(pathToFileURL(ruta).href);
       return mesaQaVitePlugin({ raiz: '<raíz del repositorio>' });
     } catch (err) {
       console.warn('[MesaDeQa] No se pudo cargar el complemento:', err);
       return undefined;
     }
   }

   export default defineConfig(async ({ command }) => ({
     plugins: [
       // ...tus plugins existentes...
       ...(command === 'serve' ? [await mesaDeQa()] : []),
     ].filter(Boolean),
   }));
   ```
   En monorepos (`apps/web`) y `git worktrees`, MesaDeQa sube hasta la raíz de git, reconoce el worktree por `git rev-parse --git-common-dir` y luego busca por remoto `origin`.

### Opción universal para proyectos sin Vite (o si no quieres tocar `vite.config.*`)
Sirve para **cualquier** web (React, Vue, Svelte → Nivel 2 automático; Angular, HTML, Laravel, Django, Rails, Next → Nivel 1 DOM):

- **Si el proyecto tiene GitHub (`<dueno>/<repo>`) y `gh` autenticado:**
  ```bash
  node "$MESA_QA_CLI" init \
    --id "<id-en-minusculas>" \
    --nombre "<Nombre Visible>" \
    --origen "<http://localhost:PUERTO>" \
    --repo "<dueno>/<repo>" \
    --ruta "$(pwd)"
  ```
   Si usa GitHub Projects v2, añade también `--project-owner`, `--project-number` y `--columna "Bandeja QA"`.
   **Privacidad de voz:** por defecto se registra con `transcripcion: "local"` (usa Whisper ONNX 100 % local en tu PC con `@huggingface/transformers`, sin enviar audio a Google ni usar llaves externas aunque estén en el entorno). El usuario puede cambiar entre `local`, `navegador`, `externa` o `ninguna` —y descargar el modelo Whisper con un clic— directamente desde el **popup de la extensión**, o ejecutar `mesa-qa descargar-whisper [--modelo base|tiny]`.
  Si el proyecto tiene cabeceras de contexto no sensibles, añade `--cabecera "x-tenant-id"`.

- **Si NO usa GitHub o `gh` no está autenticado:**
  ```bash
  node "$MESA_QA_CLI" init \
    --id "<id-en-minusculas>" \
    --nombre "<Nombre Visible>" \
    --origen "<http://localhost:PUERTO>" \
    --local "$(pwd)/.mesa-qa/reportes" \
    --ruta "$(pwd)"
  ```
  Si el usuario autoriza editar `.gitignore`, ignora el contenido temporal sin ocultar las reglas versionables de `.mesa-qa/triaje.md`:
  ```gitignore
  /.mesa-qa/*
  !/.mesa-qa/triaje.md
  ```

---

## Paso 4: Preparar el destino en GitHub (solo si usa GitHub)

Si `gh auth status` está OK y el proyecto tiene `--repo <dueno>/<repo>`:

```bash
node "$MESA_QA_CLI" setup-github --repo "<dueno>/<repo>"
```

Si usa GitHub Projects v2, añade `--project-owner "<owner>" --project-number "<N>" --columna "Bandeja QA"`.
Este comando:
1. Crea/asegura la etiqueta `qa:entrada` (`#FB923C`).
2. Crea/asegura el Release `_qa-media` fuera del historial Git.
3. Si se pasa un Project v2, añade la columna `Bandeja QA` al campo `Status` **conservando exactamente los `id`, colores y descripciones de las columnas existentes** (no borra ítems previos).

---

## Paso 5: Integrarte a ti mismo (el agente de IA que está ejecutando esto)

Ejecuta el bloque que corresponda a tu ecosistema:

- Si el repositorio genera `.claude/skills` desde otra fuente, o si no quieres que una copia global pise las reglas del proyecto, usa `--solo-proyecto` o `--destino <carpeta>`.
- Si el proyecto tiene reglas propias de triaje (etiquetas, carpeta temporal ignorada por git, quién cierra Issues), créalas en `.mesa-qa/triaje.md`: **ese archivo manda sobre la skill global**.

### Si eres **Google (Antigravity / Gemini CLI)**
1. Instala la skill `triaje-qa`:
   ```bash
   node "$MESA_QA_CLI" instalar-skill --agente antigravity,gemini --proyecto "$(pwd)"
   ```
2. Conecta el servidor MCP `mesa-qa` (agrega al archivo de configuración MCP que uses, por ejemplo `~/.gemini/settings.json`):
   ```json
   {
     "mcpServers": {
       "mesa-qa": {
         "command": "node",
         "args": ["<RUTA_ABSOLUTA_A_MESA_QA_CLI>", "mcp"]
       }
     }
   }
   ```
3. **Transcripción de voz (`Alt + V`):** Por defecto el proyecto usa `transcripcion: "local"` (no envía audio fuera ni usa llaves externas). Solo si el proyecto habilitó explícitamente `transcripcion: "externa"`, puedes escuchar `audio.ogg` o `video.webm` con `read_file` o configurar `GEMINI_API_KEY` (o `GROQ_API_KEY`) para transcripción automática al subir el reporte.

### Si eres **Anthropic (Claude Code)**
1. Instala la skill `triaje-qa`:
   ```bash
   node "$MESA_QA_CLI" instalar-skill --agente claude --proyecto "$(pwd)"
   ```
2. Conecta el servidor MCP `mesa-qa`:
   ```bash
   claude mcp add mesa-qa -- node "$MESA_QA_CLI" mcp
   ```
3. **Transcripción de voz (`Alt + V`):** Por defecto el proyecto usa `transcripcion: "local"`: **no** se activa `Web Speech API` (en Chrome envía audio a Google) ni se usan llaves de Groq, Gemini u OpenAI aunque estén en el entorno (solo Whisper en el computador: el modelo descargado o `MESA_QA_WHISPER_BIN`). Solo si el proyecto habilitó explícitamente `transcripcion: "externa"`, se activan `Web Speech API (es-CO)` y las llaves opcionales (`GROQ_API_KEY`, `OPENAI_API_KEY`, `GEMINI_API_KEY`).

### Si eres **OpenAI (Codex CLI / Cursor)**
1. Instala la skill/regla `triaje-qa`:
   ```bash
   node "$MESA_QA_CLI" instalar-skill --agente codex,cursor --proyecto "$(pwd)"
   ```
2. Conecta el servidor MCP `mesa-qa`:
   - En **Codex CLI** (`~/.codex/config.toml`):
     ```toml
     [mcp_servers.mesa-qa]
     command = "node"
     args = ["<RUTA_ABSOLUTA_A_MESA_QA_CLI>", "mcp"]
     ```
   - En **Cursor** (`.cursor/mcp.json` del proyecto o `~/.cursor/mcp.json`):
     ```json
     {
       "mcpServers": {
         "mesa-qa": {
           "command": "node",
           "args": ["<RUTA_ABSOLUTA_A_MESA_QA_CLI>", "mcp"]
         }
       }
     }
     ```
3. Si el proyecto tiene `AGENTS.md`, agrega una nota breve indicando que para procesar reportes de QA se sigue `triaje-qa` y el MCP `mesa-qa`.
4. **Transcripción de voz (`Alt + V`):** Por defecto el proyecto usa `transcripcion: "local"`: `OPENAI_API_KEY` **no** se usa automáticamente ni se activa `Web Speech API`. Solo si el proyecto habilitó explícitamente `transcripcion: "externa"`, MesaDeQa detecta `OPENAI_API_KEY` y transcribe `audio.ogg` usando `whisper-1` (configurable con `OPENAI_TRANSCRIBE_MODEL`).

---

## Paso 6: Verificación obligatoria

1. Verifica que `node "$MESA_QA_CLI" proyectos` muestre el proyecto recién registrado.
2. Verifica el servidor (puedes levantarlo temporalmente y cerrarlo tras probar, o dejarlo corriendo si el usuario lo pide):
   - `GET http://127.0.0.1:4747/salud` → debe responder `{ "ok": true, ... }` (revisa si `ffmpeg` y `gh` aparecen en `true`).
   - `GET http://127.0.0.1:4747/proyecto?url=<ORIGEN_URL_ENCODED>` → debe devolver el `id` del proyecto registrado y su destino.
   - Si instalaste `@mesa-qa/vite`, verifica `GET <ORIGEN>/.well-known/mesa-qa.json`.

---

## Paso 7: Resumen final para el usuario

Entrega al usuario un resumen corto y claro con:
1. **Qué quedó listo** (proyecto registrado, repo/columna o modo local, skill `triaje-qa` y MCP configurados, estado de `ffmpeg` y `gh`).
2. **Cómo cargar la extensión de Chrome/Edge (único paso en navegador):**
   - En **WSL**, copia la extensión a una ruta de Windows en un solo comando:
     ```bash
     node "$MESA_QA_CLI" extension --copiar-a "C:\Users\TU_USUARIO\mesa-qa-extension"
     ```
     *(Solo acepta una carpeta nueva, vacía o que ya sea copia de MesaDeQa para no borrar archivos ajenos. También detecta si la copia quedó vieja al actualizar MesaDeQa.)*
   - Descargar y descomprimir `mesa-qa-extension-v0.5.0.zip` (o la versión más reciente) desde `https://github.com/alejesus8/mesa-qa/releases` (o usar la carpeta `<MESA_QA_DIR>/packages/extension/dist`).
   - Abrir `chrome://extensions` → activar **Modo de desarrollador** → **Cargar descomprimida** y elegir esa carpeta.
3. **Cómo arrancar MesaDeQa cuando haga QA:**
   - **Si usa el complemento de Vite:** basta con `pnpm dev` (o `npm run dev`); no hace falta correr `serve`.
   - **Si NO usa el complemento de Vite:**
     ```bash
     node ~/.mesa-qa-app/packages/server/dist/cli.js serve
     ```
4. **Los 4 atajos en el navegador:**
   - `Alt + C`: **Disparo en Frío** (congela `:hover`, tooltips y menús + pines `① ② ③`).
   - `Alt + R`: **Replay últimos 30 s** (buffer inmune a `F5`, timeline de red/consola/recargas).
   - `Alt + M`: **Maqueta en Vivo** (mueve/oculta/edita sobre clon seguro del DOM y genera Antes/Después + diff).
   - `Alt + V`: **Señalar y Hablar** (video + voz + puntos `① ② ③` + áreas `▭` + láser).
5. **Cómo procesar los reportes contigo:** decirte **"Procesa la Bandeja QA"**.
6. **Cómo actualizar MesaDeQa en el futuro:** ejecutar `node ~/.mesa-qa-app/packages/server/dist/cli.js actualizar` o pedirte seguir [ACTUALIZAR-CON-IA.md](./ACTUALIZAR-CON-IA.md).

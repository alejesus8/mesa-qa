# Protocolo de instalación automática de MesaDeQa para agentes de IA

> Este archivo está diseñado para ser ejecutado **de principio a fin** por cualquier agente de IA (**Google Antigravity / Gemini CLI**, **Anthropic Claude Code**, **OpenAI Codex CLI** o **Cursor**) cuando el usuario le pida instalar e integrar **MesaDeQa** en su proyecto.

## Reglas para el agente antes de empezar
- Responde siempre en **español**.
- **No pidas tokens ni secretos** y **no los guardes** en ningún archivo del proyecto. MesaDeQa delega GitHub al CLI `gh` autenticado del usuario.
- **No modifiques `main` ni commits existentes** del proyecto huésped sin permiso.
- Si el proyecto es externo/no usa Vite, **NO toques su `package.json`**; usa la opción universal sin cambios (servidor global + extensión).
- Si algo requiere una acción manual del usuario (por ejemplo `gh auth login` o cargar la extensión en `chrome://extensions`), déjalo claro al final con pasos exactos y cortos.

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

Elige la mejor opción según el stack detectado en el Paso 1:

### Opción A — Universal, sin tocar el proyecto (recomendada por defecto)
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
  Si el proyecto usa GitHub Projects v2, añade también:
  `--project-owner "<owner>" --project-number "<N>" --columna "Bandeja QA"`.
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
  Verifica que `.mesa-qa/` esté en `.gitignore` (si el usuario autoriza editar `.gitignore`).

### Opción B — Integración Vite Nivel 3 (`data-qa-origen`, 0 bytes en producción)
Si el proyecto usa **Vite** y el usuario quiere **Nivel 3** (coordenada exacta `archivo.tsx:línea:Componente` y endpoint dev `/__mesa-qa` embebido en el mismo servidor de Vite):

1. Pide confirmación breve antes de modificar `package.json` y `vite.config.*`.
2. Instala `@mesa-qa/vite` solo como dependencia de desarrollo apuntando a la copia local:
   ```bash
   pnpm add -D "$MESA_QA_DIR/packages/vite-plugin"
   ```
   *(o usa `npm install -D "$MESA_QA_DIR/packages/vite-plugin"` si el proyecto usa npm)*.
3. Añade el plugin en `vite.config.*` (se activa únicamente en modo dev porque tiene `apply: 'serve'`):
   ```ts
   import { mesaQaVitePlugin } from '@mesa-qa/vite';

   // Dentro de plugins: [ ... ]
   mesaQaVitePlugin({
     // Carpeta con la que registraste el proyecto. Solo hace falta si `vite.config.*` no está en la raíz.
     raiz: process.cwd(),
   })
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
3. **Transcripción de voz (`Alt + V`):** En Antigravity/Gemini puedes escuchar `audio.ogg` o `video.webm` directamente con `read_file`. Opcionalmente, el usuario puede definir `GEMINI_API_KEY` (o `GROQ_API_KEY`) para transcripción automática al subir el reporte.

### Si eres **Anthropic (Claude Code)**
1. Instala la skill `triaje-qa`:
   ```bash
   node "$MESA_QA_CLI" instalar-skill --agente claude --proyecto "$(pwd)"
   ```
2. Conecta el servidor MCP `mesa-qa`:
   ```bash
   claude mcp add mesa-qa -- node "$MESA_QA_CLI" mcp
   ```
3. **Transcripción de voz (`Alt + V`):** Recomienda al usuario configurar opcionalmente `GROQ_API_KEY` (tier gratuito), `OPENAI_API_KEY` (`whisper-1`), `GEMINI_API_KEY` o `MESA_QA_WHISPER_BIN` (Whisper local) para transcripciones de alta precisión en `reporte.json`. Sin ninguna llave, MesaDeQa conserva igualmente los subtítulos del navegador (`Web Speech API es-CO`).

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
4. **Transcripción de voz (`Alt + V`):** Si el usuario ya tiene `OPENAI_API_KEY`, MesaDeQa la detecta automáticamente y transcribe `audio.ogg` usando `whisper-1` (configurable con `OPENAI_TRANSCRIBE_MODEL`).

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
   - Descargar y descomprimir `mesa-qa-extension-v0.1.1.zip` (o la versión más reciente) desde `https://github.com/alejesus8/mesa-qa/releases` (o usar la carpeta `<MESA_QA_DIR>/packages/extension/dist`).
   - Abrir `chrome://extensions` → activar **Modo de desarrollador** → **Cargar descomprimida** y elegir esa carpeta.
3. **Cómo arrancar MesaDeQa cuando haga QA:**
   ```bash
   node ~/.mesa-qa-app/packages/server/dist/cli.js serve
   ```
4. **Los 4 atajos en el navegador:**
   - `Alt + C`: **Disparo en Frío** (congela `:hover`, tooltips y menús + pines `① ② ③`).
   - `Alt + R`: **Replay últimos 30 s** (buffer inmune a `F5`, timeline de red/consola/recargas).
   - `Alt + M`: **Maqueta en Vivo** (mueve/oculta/edita sobre clon seguro del DOM y genera Antes/Después + diff).
   - `Alt + V`: **Señalar y Hablar** (video + voz + puntos `① ② ③` + áreas `▭` + láser).
5. **Cómo procesar los reportes contigo:** decirte **"Procesa la Bandeja QA"**.

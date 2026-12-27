# MesaDeQa

Herramienta **agnóstica** de QA visual para cualquier aplicación web (React, Vue, Svelte, Angular o HTML plano) conectada con GitHub Projects y agentes de IA (Claude Code y Antigravity).

Funciona en **dos modos combinables**:
- **Cero-config (sin tocar el proyecto):** Extensión de Chrome/Edge + servidor global local (`127.0.0.1:4747`), enrutando cada URL a su repositorio GitHub mediante `~/.mesa-qa/config.json`.
- **Con paquete dev en el proyecto (`@mesa-qa/vite` o `crearMiddlewareMesaQa`):** se instala solo en desarrollo (`apply: 'serve'`, **0 bytes en producción**) y expone `/.well-known/mesa-qa.json` + `/__mesa-qa/*` + `data-qa-origen="archivo.tsx:línea:Componente"`. La extensión lo autodescubre primero y cae al servidor global si no está instalado.

## Paquetes

1. **`packages/shared` (`@mesa-qa/shared`)**: esquemas Zod, tipos de reporte y redacción automática de secretos/cabeceras.
2. **`packages/server` (`@mesa-qa/server`)**: motor HTTP reutilizable (`crearMiddlewareMesaQa` y servidor global `127.0.0.1:4747`), `ffmpeg` (concat de replay, fotogramas PNG y extracción `audio.ogg`), transcripción gratuita opcional, destinos (`github` y `local`), CLI y servidor MCP (`stdio`).
3. **`packages/vite-plugin` (`@mesa-qa/vite`)**: plugin dev de Vite que estampa `data-qa-origen` y monta el middleware `/.well-known/mesa-qa.json` + `/__mesa-qa/*`.
4. **`packages/extension`**: extensión Manifest V3 para Chrome/Edge (Vanilla TS + Shadow DOM) con popup de estado/GitHub y los 4 modos:
   - **`Alt + C` — Disparo en Frío**: congela `:hover`, tooltips y menús desplegables en `0 ms` sin mover el mouse, toma PNG real y abre lienzo de pines numerados `① ② ③`.
   - **`Alt + R` — Rescatar últimos 30 s**: buffer circular en Offscreen Document inmune a `F5`, timeline de marcas (`F5`, HTTP, consola, clics), cuadro a cuadro y recorte.
   - **`Alt + M` — Maqueta en Vivo**: clon congelado del DOM (0 % riesgo para React/Vue) donde arrastras, reordenas, ajustas ancho/alineación, ocultas o editas textos y generas **Antes + Después + Diff estructural**.
   - **`Alt + V` — Señalar y Hablar**: video + micrófono + barra con **Punto (`① ② ③`)**, **Área (`▭` captura todos los elementos internos)**, **Láser** y `Shift + arrastrar`, sincronizados con tu voz.
5. **`skills/triaje-qa/SKILL.md`**: protocolo global para que Claude o Antigravity procesen `Bandeja QA`, agrupen reportes y creen tarjetas oficiales en `Backlog`.

## Uso rápido en 3 pasos

1. Arranca el servidor local en WSL:
   ```bash
   export PATH="$HOME/.nvm/versions/node/v24.1.0/bin:$PATH"
   pnpm --dir /var/www/mesa-qa servir
   ```
2. Carga la extensión en Chrome/Edge (`chrome://extensions` → **Modo de desarrollador** → **Cargar descomprimida**):
   `\\wsl.localhost\Ubuntu-24.04\var\www\mesa-qa\packages\extension\dist`
3. Abre tu proyecto (`localhost:5173`, `ceiba.test`, etc.), revisa el popup (debe mostrar el proyecto y destino GitHub) y usa `Alt+C`, `Alt+R`, `Alt+M` o `Alt+V`.

## Transcripción gratuita opcional (`Alt + V`)

Sin configurar nada, `MesaDeQa` combina **`Web Speech API` (`es-CO`)** en vivo + **`audio.ogg`** adjunto (para que Antigravity o Claude escuchen/transcriban el audio durante `triaje-qa`). Si quieres transcripción automática de mayor precisión en el servidor:

- **Groq Whisper (tier gratuito generoso):** `export GROQ_API_KEY=...`
- **Gemini 2.5 Flash (tier gratuito):** `export GEMINI_API_KEY=...`
- **Whisper local (100 % offline):** `export MESA_QA_WHISPER_BIN=/ruta/a/whisper`

## Conectar la extensión a GitHub

La extensión **nunca guarda tu token de GitHub**: delega las subidas al CLI **`gh` autenticado en WSL** (`gh auth status`, scopes `repo` y `project`). Cada proyecto en `~/.mesa-qa/config.json` o `.mesa-qa.json` declara sus `origenes` y su `destino.repo` + `project`, así la extensión sabe automáticamente a qué repo y columna (`Bandeja QA`) enviar cada captura según la URL.

## Registrar otro proyecto

```bash
pnpm --dir /var/www/mesa-qa init-proyecto
```

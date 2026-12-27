# Guía para agentes (`MesaDeQa`)

MesaDeQa es un monorepo TypeScript (`pnpm` workspaces) agnóstico para QA visual conectado con GitHub Projects y agentes de IA (**Google Antigravity / Gemini CLI**, **Anthropic Claude Code**, **OpenAI Codex CLI / Cursor**).

## Idioma y convenciones
- Dominio, documentación, comentarios y mensajes de commit en **español**.
- Framework e infraestructura en inglés.
- Nunca subir rutas personales, tokens, credenciales ni datos reales de proyectos privados.

## Estructura
- `packages/shared` (`@mesa-qa/shared`): esquemas Zod, tipos de protocolo y redacción automática de secretos/cabeceras.
- `packages/server` (`@mesa-qa/server`): servidor HTTP (`127.0.0.1:4747`), `crearMiddlewareMesaQa`, `ffmpeg`, transcripción multi-proveedor (`Groq` → `Gemini` → `OpenAI` → `Whisper local` → `web-speech+ia`), destinos `github`/`local`, CLI (`serve`, `init`, `setup-github`, `instalar-skill`, `proyectos`, `mcp`).
- `packages/vite-plugin` (`@mesa-qa/vite`): plugin dev de Vite (`apply: 'serve'`, 0 bytes en build) con `data-qa-origen`.
- `packages/extension`: extensión Chrome/Edge Manifest V3 (Vanilla TS + Shadow DOM + Offscreen Document).
- `skills/triaje-qa/SKILL.md`: skill agnóstica de triaje.
- `INSTALAR-CON-IA.md`: protocolo paso a paso para que cualquier agente de IA instale e integre MesaDeQa en otro proyecto.

## Comandos
- `pnpm tipos`: verifica TypeScript en todos los paquetes.
- `pnpm test`: ejecuta la suite Vitest (incluye pruebas reales con `ffmpeg`).
- `pnpm build`: compila todos los paquetes y genera `packages/extension/dist/`.
- `pnpm verificar`: corre `tipos`, `test` y `build`.

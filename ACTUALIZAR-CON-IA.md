# Protocolo de actualización automática de MesaDeQa para agentes de IA

> Sigue estos 4 pasos exactos cuando el usuario te pida actualizar **MesaDeQa** (**Google Antigravity / Gemini CLI**, **Anthropic Claude Code**, **OpenAI Codex CLI** o **Cursor**).

## Reglas
- Responde siempre en **español**.
- **No modifiques** el proyecto huésped sin permiso del usuario.
- **No borres ni sobrescribas** `~/.mesa-qa/config.json` ni `.mesa-qa/triaje.md`.

---

## Paso 1: Ejecutar `mesa-qa actualizar --json`

Ubica la instalación de MesaDeQa (por defecto `~/.mesa-qa-app`) y ejecuta:

```bash
MESA_QA_DIR="$HOME/.mesa-qa-app"
node "$MESA_QA_DIR/packages/server/dist/cli.js" actualizar --json --ruta "$(pwd)"
```

*(Si el usuario quiere ver primero qué cambiaría sin tocar nada, usa `--simular`.)*

Este comando:
1. Comprueba que la carpeta de MesaDeQa no tenga cambios locales sin guardar (si los hay, se detiene de forma segura).
2. Ejecuta `git pull --ff-only`, `pnpm install` y `pnpm build`.
3. Vuelve a copiar la extensión si ya había una copia registrada (p. ej. WSL → Windows).
4. Refresca únicamente las copias de la skill `triaje-qa` ya existentes (sin crear copias nuevas ni pisar `.mesa-qa/triaje.md`). Si `skillsInstaladas` no tiene rutas registradas, **solo refresca las skills globales existentes en `$HOME`, no la copia del proyecto**.
5. Detecta avisos de migración en el proyecto actual (por ejemplo, si aún tiene una ruta local a `packages/vite-plugin` en `package.json` o le falta `try/catch` en `mesaDeQa()` dentro de `vite.config.*`).

Si el comando falla porque falta `actualizar` (instalación muy antigua previa a `v0.4.0`):
1. **Anota antes el commit actual** (`git -C "$MESA_QA_DIR" rev-parse --short HEAD`), porque después del `pull` manual, `actualizar` mostrará `antes` y `despues` iguales.
2. Actualiza y compila una única vez:
   ```bash
   git -C "$MESA_QA_DIR" pull --ff-only && pnpm --dir "$MESA_QA_DIR" install && pnpm --dir "$MESA_QA_DIR" build
   ```
3. **En WSL**, si Chrome ya carga una carpeta en Windows, regístrala primero con `extension --copiar-a` (solo acepta una carpeta nueva, vacía o que ya sea copia de MesaDeQa; si no está registrada, la extensión queda vieja):
   ```bash
   node "$MESA_QA_DIR/packages/server/dist/cli.js" extension --copiar-a "<carpeta_que_ya_carga_Chrome>"
   ```
4. Después corre `actualizar`:
   ```bash
   node "$MESA_QA_DIR/packages/server/dist/cli.js" actualizar --json --ruta "$(pwd)"
   ```

---

## Paso 2: Revisar `avisosMigracion`

Si `avisosMigracion` del JSON trae elementos:
- Muéstraselos al usuario y pídele confirmación antes de editar el proyecto huésped.
- Si el `package.json` del proyecto tenía una ruta local a `packages/vite-plugin`, quítala de `devDependencies` y usa la carga condicional de [INSTALAR-CON-IA.md](./INSTALAR-CON-IA.md).
- Si `vite.config.*` llama a `mesaQaVitePlugin` sin `try/catch`, envuelve `mesaDeQa()` en `try/catch` para que un complemento dañado nunca impida que Vite arranque.

---

## Paso 3: Comprobar que todo quedó sano (sin ensuciar el tablero)

```bash
node "$MESA_QA_DIR/packages/server/dist/cli.js" diagnostico --json --ruta "$(pwd)"
node "$MESA_QA_DIR/packages/server/dist/cli.js" probar --simular --json --ruta "$(pwd)"
```

Si `diagnostico` indica que estás en WSL sin copia Windows registrada, ofrece ejecutar (solo acepta una carpeta nueva, vacía o que ya sea copia de MesaDeQa para no borrar archivos ajenos):

```bash
node "$MESA_QA_DIR/packages/server/dist/cli.js" extension --copiar-a "C:\Users\TU_USUARIO\mesa-qa-extension"
```

---

## Paso 4: Resumen corto para el usuario

Entrega en 3 líneas:
1. Versión y commit **anterior → nuevo**.
2. Si debe darle **Recargar (↻)** a **MesaDeQa** en `chrome://extensions` (cuando se actualizó la extensión).
3. Recordar reiniciar `pnpm dev` (o `mesa-qa serve`) para cargar la versión nueva.

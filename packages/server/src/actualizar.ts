import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { cargarConfig, rutaConfigGlobal } from './config.js';
import { copiarExtensionA, esEntornoWsl } from './extension-cli.js';
import { obtenerInfoCompilacion, rutaRaizMesaQa, type InfoCompilacion } from './info-compilacion.js';
import { refrescarSkillsExistentes } from './instalar-skill.js';

const execFileAsync = promisify(execFile);

export interface OpcionesActualizar {
  rutaProyecto?: string;
  rutaMesaQa?: string;
  rutaConfig?: string;
  rutaDistExtension?: string;
  homeDir?: string;
  simular?: boolean;
  omitirGit?: boolean;
  ejecutarComando?: (cmd: string, args: string[], cwd: string) => Promise<string>;
  leerInfo?: () => InfoCompilacion;
}

export interface ResultadoActualizar {
  ok: boolean;
  simulado: boolean;
  antes: InfoCompilacion;
  despues: InfoCompilacion;
  accionesPlaneadas: string[];
  accionesEjecutadas: string[];
  extensionActualizada?: string;
  skillsActualizadas: string[];
  avisosMigracion: string[];
  pasosManuales: string[];
  error?: string;
  arreglo?: string;
}

export const TIMEOUT_COMANDO_ACTUALIZAR_MS = 600_000;

export function opcionesEjecucionActualizar(
  cwd: string,
  envBase: NodeJS.ProcessEnv = process.env,
): {
  cwd: string;
  timeout: number;
  maxBuffer: number;
  env: NodeJS.ProcessEnv;
} {
  return {
    cwd,
    timeout: TIMEOUT_COMANDO_ACTUALIZAR_MS,
    maxBuffer: 16 * 1024 * 1024,
    env: {
      ...envBase,
      ONNXRUNTIME_NODE_INSTALL_CUDA: envBase.ONNXRUNTIME_NODE_INSTALL_CUDA ?? 'skip',
    },
  };
}

async function ejecutarPorDefecto(cmd: string, args: string[], cwd: string): Promise<string> {
  const { stdout } = await execFileAsync(cmd, args, opcionesEjecucionActualizar(cwd));
  return stdout;
}

function detectarAvisosMigracionProyecto(rutaProyecto: string): string[] {
  const avisos: string[] = [];

  const pkgPath = join(rutaProyecto, 'package.json');
  if (existsSync(pkgPath)) {
    try {
      const txt = readFileSync(pkgPath, 'utf8');
      if (txt.includes('packages/vite-plugin')) {
        avisos.push(
          `El package.json de "${rutaProyecto}" parece referenciar una ruta local de packages/vite-plugin. Quítala de devDependencies y usa la carga condicional de INSTALAR-CON-IA.md para no romper CI ni otros equipos.`,
        );
      }
    } catch {
      // Ignorar package.json ilegible.
    }
  }

  const viteCandidatos: string[] = [];
  for (const rel of ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs']) {
    const abs = join(rutaProyecto, rel);
    if (existsSync(abs)) viteCandidatos.push(abs);
  }
  const appsDir = join(rutaProyecto, 'apps');
  if (existsSync(appsDir)) {
    try {
      for (const sub of readdirSync(appsDir)) {
        for (const nom of ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs']) {
          const abs = join(appsDir, sub, nom);
          if (existsSync(abs)) viteCandidatos.push(abs);
        }
      }
    } catch {
      // Ignorar si no se puede leer apps/.
    }
  }

  for (const vc of viteCandidatos) {
    try {
      const txt = readFileSync(vc, 'utf8');
      if (txt.includes('mesaQaVitePlugin') && (!txt.includes('try') || !txt.includes('catch'))) {
        avisos.push(
          `En "${vc}", envuelve la carga de mesaQaVitePlugin en try/catch para que un complemento dañado nunca impida que Vite arranque.`,
        );
      }
    } catch {
      // Ignorar archivo ilegible.
    }
  }

  return avisos;
}

/**
 * Actualiza una instalación existente de MesaDeQa en un solo paso seguro:
 * 1) Comprueba que el repositorio local de MesaDeQa no tenga cambios sin guardar.
 * 2) Ejecuta `git pull --ff-only`, `pnpm install` y `pnpm build`.
 * 3) Re-copia la extensión si hay una copia registrada (p. ej. WSL → Windows).
 * 4) Refresca únicamente las skills `triaje-qa` ya existentes (sin pisar `.mesa-qa/triaje.md`).
 * 5) Revisa el proyecto actual por avisos de migración sin modificarlo sin permiso.
 */
export async function ejecutarActualizar(
  opciones: OpcionesActualizar = {},
): Promise<ResultadoActualizar> {
  const rutaProyecto = resolve(opciones.rutaProyecto ?? process.cwd());
  const rutaMesaQa = resolve(opciones.rutaMesaQa ?? rutaRaizMesaQa());
  const rutaConfig = opciones.rutaConfig ?? rutaConfigGlobal();
  const ejecutar = opciones.ejecutarComando ?? ejecutarPorDefecto;
  const leerInfo = opciones.leerInfo ?? (() => obtenerInfoCompilacion({ sinCache: true }));
  const simular = Boolean(opciones.simular);

  const antes = leerInfo();
  const config = cargarConfig(rutaConfig);
  const avisosMigracion = detectarAvisosMigracionProyecto(rutaProyecto);

  if (!opciones.omitirGit) {
    const estadoGit = (await ejecutar('git', ['-C', rutaMesaQa, 'status', '--porcelain'], rutaMesaQa)).trim();
    if (estadoGit.length > 0) {
      return {
        ok: false,
        simulado: simular,
        antes,
        despues: antes,
        accionesPlaneadas: [],
        accionesEjecutadas: [],
        skillsActualizadas: [],
        avisosMigracion,
        pasosManuales: [],
        error: `La carpeta de MesaDeQa (${rutaMesaQa}) tiene cambios locales sin guardar. Se detuvo la actualización para no perder trabajo.`,
        arreglo: `git -C "${rutaMesaQa}" status`,
      };
    }
  }

  const accionesPlaneadas: string[] = [];
  if (!opciones.omitirGit) {
    accionesPlaneadas.push(`git -C "${rutaMesaQa}" pull --ff-only`);
  }
  accionesPlaneadas.push(`pnpm --dir "${rutaMesaQa}" install`);
  accionesPlaneadas.push(`pnpm --dir "${rutaMesaQa}" build`);
  if (config.copiaExtension?.ruta) {
    accionesPlaneadas.push(`Copiar extensión actualizada a "${config.copiaExtension.ruta}"`);
  }
  accionesPlaneadas.push('Refrescar copias existentes de la skill triaje-qa');

  const pasosManuales: string[] = [];
  if (config.copiaExtension?.ruta) {
    pasosManuales.push('En Chrome/Edge abre chrome://extensions y haz clic en Recargar (↻) sobre MesaDeQa.');
  } else if (esEntornoWsl()) {
    pasosManuales.push(
      'En WSL, registra tu copia Windows con: mesa-qa extension --copiar-a "C:\\Users\\TU_USUARIO\\mesa-qa-extension"',
    );
  }
  pasosManuales.push('Reinicia `pnpm dev` (o `mesa-qa serve`) para cargar la versión nueva.');

  if (simular) {
    return {
      ok: true,
      simulado: true,
      antes,
      despues: antes,
      accionesPlaneadas,
      accionesEjecutadas: [],
      skillsActualizadas: [],
      avisosMigracion,
      pasosManuales,
    };
  }

  const accionesEjecutadas: string[] = [];
  if (!opciones.omitirGit) {
    await ejecutar('git', ['-C', rutaMesaQa, 'pull', '--ff-only'], rutaMesaQa);
    accionesEjecutadas.push(`git pull --ff-only en ${rutaMesaQa}`);
  }
  await ejecutar('pnpm', ['--dir', rutaMesaQa, 'install'], rutaMesaQa);
  accionesEjecutadas.push(`pnpm install en ${rutaMesaQa}`);
  await ejecutar('pnpm', ['--dir', rutaMesaQa, 'build'], rutaMesaQa);
  accionesEjecutadas.push(`pnpm build en ${rutaMesaQa}`);

  const despues = leerInfo();

  let extensionActualizada: string | undefined;
  if (config.copiaExtension?.ruta) {
    const meta = copiarExtensionA(config.copiaExtension.ruta, {
      rutaDist: opciones.rutaDistExtension,
      rutaConfig,
      version: despues.version,
      commit: despues.commit,
    });
    extensionActualizada = meta.ruta;
    accionesEjecutadas.push(`Extensión actualizada en ${meta.ruta} (v${meta.version}, ${meta.commit})`);
  }

  const skillsActualizadas = refrescarSkillsExistentes({
    rutasRegistradas: config.skillsInstaladas,
    homeDir: opciones.homeDir,
  });
  if (skillsActualizadas.length > 0) {
    accionesEjecutadas.push(`Skill triaje-qa refrescada en ${skillsActualizadas.length} ruta(s)`);
  }

  return {
    ok: true,
    simulado: false,
    antes,
    despues,
    accionesPlaneadas,
    accionesEjecutadas,
    ...(extensionActualizada ? { extensionActualizada } : {}),
    skillsActualizadas,
    avisosMigracion,
    pasosManuales,
  };
}

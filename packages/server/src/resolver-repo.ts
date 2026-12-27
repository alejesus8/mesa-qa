import { execFile } from 'node:child_process';
import { existsSync, realpathSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { cargarConfig, cargarConfigLocalDeRepo, type ConfigMesaQa, type ProyectoQa } from './config.js';

const execFileAsync = promisify(execFile);

export interface InfoGitRepo {
  raizGit?: string;
  gitCommonDir?: string;
  repoGithub?: string;
}

export interface OpcionesAutodetectarRepo {
  config?: ConfigMesaQa;
  avisar?: (mensaje: string) => void;
}

export function normalizarRuta(ruta: string): string {
  const absoluta = resolve(ruta);
  try {
    return realpathSync(absoluta);
  } catch {
    return absoluta;
  }
}

/**
 * Normaliza una URL de remoto GitHub (`https://`, `git@github.com:`, `ssh://`)
 * a la forma `dueno/repo` en minúsculas.
 */
export function normalizarRepoGithub(url: string): string | undefined {
  const limpia = url.trim();
  if (!limpia) return undefined;
  const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\/?\s*$/i.exec(limpia);
  return m?.[1]?.toLowerCase();
}

export async function inspeccionarGitRepo(ruta: string): Promise<InfoGitRepo> {
  const resultado: InfoGitRepo = {};

  try {
    const { stdout } = await execFileAsync('git', ['-C', ruta, 'rev-parse', '--show-toplevel'], {
      timeout: 3000,
    });
    const top = stdout.trim();
    if (top) resultado.raizGit = normalizarRuta(top);
  } catch {
    // No está dentro de un repositorio git.
  }

  try {
    const { stdout } = await execFileAsync('git', ['-C', ruta, 'rev-parse', '--git-common-dir'], {
      timeout: 3000,
    });
    const commonRaw = stdout.trim();
    if (commonRaw) {
      resultado.gitCommonDir = normalizarRuta(resolve(ruta, commonRaw));
    }
  } catch {
    // Sin git-common-dir disponible.
  }

  try {
    const { stdout } = await execFileAsync('git', ['-C', ruta, 'remote', 'get-url', 'origin'], {
      timeout: 3000,
    });
    resultado.repoGithub = normalizarRepoGithub(stdout);
  } catch {
    // Repo sin remoto origin.
  }

  return resultado;
}

function combinarOverride(base: ProyectoQa, override?: Partial<ProyectoQa>): ProyectoQa {
  if (!override) return base;
  return {
    ...base,
    ...override,
    origenes: override.origenes ?? base.origenes,
    cabecerasContexto: override.cabecerasContexto ?? base.cabecerasContexto,
    destino: override.destino ?? base.destino,
    respaldoLocal: override.respaldoLocal ?? base.respaldoLocal,
  };
}

/**
 * Autodetecta la configuración de un proyecto (monorepos, subcarpetas como
 * `apps/web`, `git worktrees` y clones):
 * 1) `.mesa-qa.json` en `rutaRepo` o en `raizGit`.
 * 2) Coincidencia de ruta normalizada en `~/.mesa-qa/config.json`.
 * 3) Coincidencia por `git rev-parse --git-common-dir` (worktrees).
 * 4) Coincidencia por remoto `origin` de GitHub normalizado.
 * 5) Si nada coincide, avisa en consola y crea fallback automático sin tablero.
 */
export async function autodetectarProyectoDesdeRepo(
  rutaRepo: string,
  override?: Partial<ProyectoQa>,
  opciones: OpcionesAutodetectarRepo = {},
): Promise<ProyectoQa> {
  const avisar = opciones.avisar ?? ((msg: string) => console.warn(msg));
  const rutaNorm = normalizarRuta(rutaRepo);
  const infoGit = await inspeccionarGitRepo(rutaNorm);

  // 1) `.mesa-qa.json` local o en la raíz del repositorio git.
  const localDirecto = cargarConfigLocalDeRepo(rutaNorm);
  if (localDirecto) return combinarOverride(localDirecto, override);

  if (infoGit.raizGit && infoGit.raizGit !== rutaNorm) {
    const localRaiz = cargarConfigLocalDeRepo(infoGit.raizGit);
    if (localRaiz) return combinarOverride(localRaiz, override);
  }

  const global = opciones.config ?? cargarConfig();

  // 2) Coincidencia exacta de ruta normalizada (`rutaRepo` o `raizGit`).
  const porRuta = global.proyectos.find((p) => {
    const pNorm = normalizarRuta(p.rutaLocal);
    return pNorm === rutaNorm || (infoGit.raizGit !== undefined && pNorm === infoGit.raizGit);
  });
  if (porRuta) return combinarOverride(porRuta, override);

  // 3) Coincidencia por `git-common-dir` (reconoce worktrees y sus subcarpetas).
  if (infoGit.gitCommonDir) {
    for (const p of global.proyectos) {
      if (!existsSync(p.rutaLocal)) continue;
      const pGit = await inspeccionarGitRepo(p.rutaLocal);
      if (pGit.gitCommonDir && pGit.gitCommonDir === infoGit.gitCommonDir) {
        return combinarOverride(p, override);
      }
    }
  }

  // 4) Coincidencia por remoto GitHub normalizado.
  if (infoGit.repoGithub) {
    const porRemoto = global.proyectos.find(
      (p) =>
        p.destino.tipo === 'github' &&
        p.destino.repo.toLowerCase() === infoGit.repoGithub,
    );
    if (porRemoto) return combinarOverride(porRemoto, override);
  }

  // 5) Fallback automático: avisar explícitamente que no hay proyecto/tablero asociado.
  const baseRepo = infoGit.raizGit ?? rutaNorm;
  const nombreCarpeta = basename(baseRepo) || 'proyecto';
  const id = override?.id ?? (nombreCarpeta.toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'proyecto');

  if (!override?.destino) {
    avisar(
      `[MesaDeQa] No se encontró ningún proyecto registrado que coincida con "${baseRepo}"${infoGit.repoGithub ? ` (remoto ${infoGit.repoGithub})` : ''}. ` +
        'Se usará configuración automática sin tablero de GitHub Projects. Regístralo con `mesa-qa init`.',
    );
  }

  return {
    id,
    nombre: override?.nombre ?? nombreCarpeta,
    rutaLocal: baseRepo,
    origenes: override?.origenes ?? ['http://localhost:5173', 'http://localhost:3000'],
    cabecerasContexto: override?.cabecerasContexto ?? [],
    transcripcion: override?.transcripcion ?? 'local',
    destino:
      override?.destino ??
      (infoGit.repoGithub
        ? {
            tipo: 'github',
            repo: infoGit.repoGithub,
            etiqueta: 'qa:entrada',
            mediaRelease: '_qa-media',
          }
        : {
            tipo: 'local',
            carpeta: join(baseRepo, '.mesa-qa', 'reportes'),
          }),
    respaldoLocal: override?.respaldoLocal ?? join(baseRepo, '.mesa-qa', 'reportes'),
  };
}

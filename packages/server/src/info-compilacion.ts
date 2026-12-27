import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

export interface InfoCompilacion {
  version: string;
  commit: string;
}

let cacheInfo: InfoCompilacion | undefined;

export function obtenerInfoCompilacion(opciones: { sinCache?: boolean } = {}): InfoCompilacion {
  if (cacheInfo && !opciones.sinCache) return cacheInfo;
  const dirActual = dirname(fileURLToPath(import.meta.url));
  const buildInfoPath = join(dirActual, 'build-info.json');

  if (existsSync(buildInfoPath)) {
    try {
      const data = JSON.parse(readFileSync(buildInfoPath, 'utf8')) as Partial<InfoCompilacion>;
      if (data.version && data.commit) {
        cacheInfo = { version: data.version, commit: data.commit };
        return cacheInfo;
      }
    } catch {
      // Continuar con fallback.
    }
  }

  let version = '0.4.0';
  let commit = 'desconocido';
  const raiz = join(dirActual, '..', '..', '..');
  try {
    const pkg = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')) as { version?: string };
    if (pkg.version) version = pkg.version;
  } catch {
    // Mantener valor por defecto.
  }
  try {
    commit = execFileSync('git', ['-C', raiz, 'rev-parse', '--short', 'HEAD'], {
      encoding: 'utf8',
      timeout: 2000,
    }).trim();
  } catch {
    // Sin git disponible.
  }

  cacheInfo = { version, commit };
  return cacheInfo;
}

export function rutaRaizMesaQa(): string {
  return join(dirname(fileURLToPath(import.meta.url)), '..', '..', '..');
}

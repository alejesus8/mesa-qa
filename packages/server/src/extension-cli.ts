import {
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { cargarConfig, guardarConfig, rutaConfigGlobal } from './config.js';
import { obtenerInfoCompilacion, rutaRaizMesaQa } from './info-compilacion.js';

export interface MetadatosCopiaExtension {
  ruta: string;
  version: string;
  commit?: string;
  copiadoEn: string;
}

export interface EstadoCopiaExtension {
  esWsl: boolean;
  rutaDist: string;
  distExiste: boolean;
  versionActual: string;
  commitActual: string;
  copia?: MetadatosCopiaExtension;
  desactualizada: boolean;
  motivo?: string;
  arreglo?: string;
}

const ARCHIVO_METADATOS = '.mesa-qa-copia.json';

export function esEntornoWsl(): boolean {
  if (process.env.WSL_DISTRO_NAME) return true;
  try {
    return readFileSync('/proc/version', 'utf8').toLowerCase().includes('microsoft');
  } catch {
    return false;
  }
}

/**
 * En WSL, convierte rutas Windows como `C:\Users\ana\ext` a `/mnt/c/Users/ana/ext`.
 */
export function normalizarRutaWsl(ruta: string, wsl = esEntornoWsl()): string {
  const limpia = ruta.trim();
  if (!wsl) return resolve(limpia);
  const match = /^([A-Za-z]):[\\/](.*)$/.exec(limpia);
  if (match?.[1] && match[2] !== undefined) {
    const unidad = match[1].toLowerCase();
    const resto = match[2].split('\\').join('/');
    return `/mnt/${unidad}/${resto}`;
  }
  return resolve(limpia);
}

export function rutaDistExtension(): string {
  return join(rutaRaizMesaQa(), 'packages', 'extension', 'dist');
}

function esCopiaDeMesaDeQa(carpeta: string): boolean {
  if (existsSync(join(carpeta, ARCHIVO_METADATOS))) return true;
  // Las copias hechas a mano antes de la 0.4.0 no llevan metadatos.
  try {
    const manifiesto: unknown = JSON.parse(readFileSync(join(carpeta, 'manifest.json'), 'utf8'));
    return (manifiesto as { name?: unknown } | null)?.name === 'MesaDeQa';
  } catch {
    return false;
  }
}

/** Copiar reemplaza la carpeta entera: si tiene archivos de otra cosa, se perderían. */
function exigirDestinoReemplazable(destino: string, dist: string): void {
  if (resolve(destino) === resolve(dist)) {
    throw new Error(`"${destino}" es la carpeta de donde se copia la extensión. Indica otra.`);
  }
  if (!existsSync(destino)) return;
  if (statSync(destino).isDirectory()) {
    if (readdirSync(destino).length === 0 || esCopiaDeMesaDeQa(destino)) return;
  }
  throw new Error(
    `"${destino}" ya tiene otros archivos y copiar ahí los borraría. No se cambió nada. ` +
      `Indica una carpeta nueva o vacía, por ejemplo "${join(destino, 'mesa-qa-extension')}".`,
  );
}

export function copiarExtensionA(
  destinoRaw: string,
  opciones: {
    rutaDist?: string;
    rutaConfig?: string;
    version?: string;
    commit?: string;
    wsl?: boolean;
  } = {},
): MetadatosCopiaExtension {
  const wsl = opciones.wsl ?? esEntornoWsl();
  const destino = normalizarRutaWsl(destinoRaw, wsl);
  const dist = opciones.rutaDist ?? rutaDistExtension();
  if (!existsSync(join(dist, 'manifest.json'))) {
    throw new Error(`No se encontró la extensión compilada en ${dist}. Ejecuta \`pnpm build\`.`);
  }

  const info = obtenerInfoCompilacion();
  const version = opciones.version ?? info.version;
  const commit = opciones.commit ?? info.commit;

  exigirDestinoReemplazable(destino, dist);
  rmSync(destino, { recursive: true, force: true });
  mkdirSync(dirname(destino), { recursive: true });
  cpSync(dist, destino, { recursive: true });

  const metadatos: MetadatosCopiaExtension = {
    ruta: destino,
    version,
    commit,
    copiadoEn: new Date().toISOString(),
  };
  writeFileSync(join(destino, ARCHIVO_METADATOS), `${JSON.stringify(metadatos, null, 2)}\n`, 'utf8');

  const rutaConfig = opciones.rutaConfig ?? rutaConfigGlobal();
  const config = cargarConfig(rutaConfig);
  guardarConfig({ ...config, copiaExtension: metadatos }, rutaConfig);

  return metadatos;
}

export function evaluarCopiaExtension(opciones: {
  rutaDist?: string;
  rutaConfig?: string;
  rutaCopia?: string;
  version?: string;
  commit?: string;
  wsl?: boolean;
} = {}): EstadoCopiaExtension {
  const wsl = opciones.wsl ?? esEntornoWsl();
  const dist = opciones.rutaDist ?? rutaDistExtension();
  const distExiste = existsSync(join(dist, 'manifest.json'));
  const info = obtenerInfoCompilacion();
  const versionActual = opciones.version ?? info.version;
  const commitActual = opciones.commit ?? info.commit;
  const config = cargarConfig(opciones.rutaConfig ?? rutaConfigGlobal());

  const rutaEvaluar = opciones.rutaCopia
    ? normalizarRutaWsl(opciones.rutaCopia, wsl)
    : config.copiaExtension?.ruta;

  let copia: MetadatosCopiaExtension | undefined = config.copiaExtension;
  if (rutaEvaluar) {
    const metaPath = join(rutaEvaluar, ARCHIVO_METADATOS);
    if (existsSync(metaPath)) {
      try {
        copia = JSON.parse(readFileSync(metaPath, 'utf8')) as MetadatosCopiaExtension;
      } catch {
        // Usar metadatos de config.
      }
    } else if (!existsSync(join(rutaEvaluar, 'manifest.json'))) {
      return {
        esWsl: wsl,
        rutaDist: dist,
        distExiste,
        versionActual,
        commitActual,
        desactualizada: true,
        motivo: `La copia configurada en "${rutaEvaluar}" no existe.`,
        arreglo: `mesa-qa extension --copiar-a "${rutaEvaluar}"`,
      };
    }
  }

  if (!copia) {
    return {
      esWsl: wsl,
      rutaDist: dist,
      distExiste,
      versionActual,
      commitActual,
      desactualizada: false,
      ...(wsl
        ? {
            motivo: 'Estás en WSL y no has registrado una copia Windows de la extensión.',
            arreglo: 'mesa-qa extension --copiar-a "C:\\Users\\TU_USUARIO\\mesa-qa-extension"',
          }
        : {}),
    };
  }

  const distintaVersion = copia.version !== versionActual;
  const distintoCommit = Boolean(
    copia.commit && commitActual !== 'desconocido' && copia.commit !== commitActual,
  );
  const desactualizada = distintaVersion || distintoCommit;

  return {
    esWsl: wsl,
    rutaDist: dist,
    distExiste,
    versionActual,
    commitActual,
    copia,
    desactualizada,
    ...(desactualizada
      ? {
          motivo: `La copia en "${copia.ruta}" es v${copia.version} (${copia.commit}), pero la versión compilada es v${versionActual} (${commitActual}).`,
          arreglo: `mesa-qa extension --copiar-a "${copia.ruta}"`,
        }
      : {}),
  };
}

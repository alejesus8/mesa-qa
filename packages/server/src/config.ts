import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { z } from 'zod';

export const esquemaDestinoGithub = z.object({
  tipo: z.literal('github'),
  repo: z.string().regex(/^[^/\s]+\/[^/\s]+$/, 'El repo debe tener forma dueno/nombre'),
  etiqueta: z.string().min(1).default('qa:entrada'),
  mediaRelease: z.string().min(1).default('_qa-media'),
  project: z
    .object({
      owner: z.string().min(1),
      number: z.number().int().positive(),
      columna: z.string().min(1).default('Bandeja QA'),
    })
    .optional(),
});

export const esquemaDestinoLocal = z.object({
  tipo: z.literal('local'),
  carpeta: z.string().min(1),
});

export const esquemaProyecto = z.object({
  id: z.string().regex(/^[a-z0-9-]+$/),
  nombre: z.string().min(1),
  rutaLocal: z.string().min(1),
  origenes: z.array(z.string().url()).min(1),
  respaldoLocal: z.string().optional(),
  cabecerasContexto: z.array(z.string()).default([]),
  transcripcion: z.enum(['local', 'navegador', 'externa', 'ninguna']).default('local'),
  destino: z.discriminatedUnion('tipo', [esquemaDestinoGithub, esquemaDestinoLocal]),
});
export type ProyectoQa = z.infer<typeof esquemaProyecto>;

export const esquemaConfigMesaQa = z.object({
  puerto: z.number().int().positive().max(65535).default(4747),
  carpetaPorDefecto: z.string().default(join(homedir(), '.mesa-qa', 'reportes')),
  porDefecto: z.string().optional(),
  extensionesPermitidas: z.array(z.string().min(1)).default([]),
  token: z.string().min(1).optional(),
  modeloWhisper: z.enum(['tiny', 'base']).default('base'),
  copiaExtension: z
    .object({
      ruta: z.string().min(1),
      version: z.string().min(1),
      commit: z.string().optional(),
      copiadoEn: z.string().min(1),
    })
    .optional(),
  skillsInstaladas: z.array(z.string().min(1)).default([]),
  proyectos: z.array(esquemaProyecto).default([]),
});
export type ConfigMesaQa = z.infer<typeof esquemaConfigMesaQa>;

export function rutaConfigGlobal(): string {
  return process.env.MESA_QA_CONFIG ?? join(homedir(), '.mesa-qa', 'config.json');
}

export function cargarConfig(ruta = rutaConfigGlobal()): ConfigMesaQa {
  if (!existsSync(ruta)) {
    return esquemaConfigMesaQa.parse({});
  }
  const crudo = JSON.parse(readFileSync(ruta, 'utf8'));
  return esquemaConfigMesaQa.parse(crudo);
}

export function guardarConfig(config: ConfigMesaQa, ruta = rutaConfigGlobal()): void {
  const validada = esquemaConfigMesaQa.parse(config);
  mkdirSync(dirname(ruta), { recursive: true });
  writeFileSync(ruta, `${JSON.stringify(validada, null, 2)}\n`, 'utf8');
}

/**
 * Carga un `.mesa-qa.json` opcional ubicado en la raíz de un repositorio.
 */
export function cargarConfigLocalDeRepo(rutaRepo: string): ProyectoQa | undefined {
  const archivo = join(rutaRepo, '.mesa-qa.json');
  if (!existsSync(archivo)) return undefined;
  const crudo = JSON.parse(readFileSync(archivo, 'utf8'));
  return esquemaProyecto.parse(crudo);
}

export function normalizarOrigen(urlCruda: string): string | undefined {
  try {
    return new URL(urlCruda).origin.toLowerCase();
  } catch {
    return undefined;
  }
}

export function esOrigenDeDesarrollo(urlCruda: string, config?: ConfigMesaQa): boolean {
  let u: URL;
  try {
    u = new URL(urlCruda);
  } catch {
    return false;
  }
  const host = u.hostname.toLowerCase();
  if (
    host === 'localhost' ||
    host === '127.0.0.1' ||
    host === '::1' ||
    host === '[::1]' ||
    host.endsWith('.test') ||
    host.endsWith('.local')
  ) {
    return true;
  }
  if (!config) return false;
  const origen = u.origin.toLowerCase();
  return config.proyectos.some((p) =>
    p.origenes.some((o) => normalizarOrigen(o) === origen),
  );
}

export function resolverProyectoPorUrl(
  config: ConfigMesaQa,
  urlCruda: string,
): ProyectoQa | undefined {
  const origen = normalizarOrigen(urlCruda);
  if (origen) {
    const exacto = config.proyectos.find((p) =>
      p.origenes.some((o) => normalizarOrigen(o) === origen),
    );
    if (exacto) return exacto;
  }
  if (config.porDefecto) {
    return config.proyectos.find((p) => p.id === config.porDefecto);
  }
  return undefined;
}

export function carpetaRespaldoDelProyecto(
  config: ConfigMesaQa,
  proyecto?: ProyectoQa,
): string {
  if (!proyecto) return config.carpetaPorDefecto;
  if (proyecto.respaldoLocal) return proyecto.respaldoLocal;
  if (proyecto.destino.tipo === 'local') return proyecto.destino.carpeta;
  return join(proyecto.rutaLocal, '.ai-workspace', 'qa');
}

export function agregarOActualizarProyecto(
  config: ConfigMesaQa,
  proyecto: ProyectoQa,
): ConfigMesaQa {
  const validado = esquemaProyecto.parse(proyecto);
  const otros = config.proyectos.filter((p) => p.id !== validado.id);
  return {
    ...config,
    proyectos: [...otros, validado],
  };
}

export interface CambiosInitProyecto {
  id: string;
  nombre?: string;
  rutaLocal?: string;
  origenes?: string[];
  respaldoLocal?: string;
  cabecerasContexto?: string[];
  transcripcion?: 'local' | 'navegador' | 'externa' | 'ninguna';
  destino?:
    | {
        tipo: 'github';
        repo: string;
        etiqueta?: string;
        mediaRelease?: string;
        project?: { owner: string; number: number; columna?: string };
      }
    | {
        tipo: 'local';
        carpeta?: string;
      };
}

export interface DiferenciaCampo {
  campo: string;
  antes: unknown;
  despues: unknown;
}

function registrarSiCambio(
  cambios: DiferenciaCampo[],
  campo: string,
  antes: unknown,
  despues: unknown,
): void {
  if (JSON.stringify(antes) !== JSON.stringify(despues)) {
    cambios.push({ campo, antes, despues });
  }
}

/**
 * Combina los parámetros indicados en `mesa-qa init` con la entrada existente
 * del mismo proyecto sin borrar campos no mencionados (por ejemplo
 * `respaldoLocal`, `destino.project`, `cabecerasContexto` u `origenes`).
 */
export function combinarProyectoConExistente(
  existente: ProyectoQa | undefined,
  entrada: CambiosInitProyecto,
): { proyecto: ProyectoQa; cambios: DiferenciaCampo[] } {
  const rutaBase = entrada.rutaLocal ?? existente?.rutaLocal ?? process.cwd();
  const nombre = entrada.nombre ?? existente?.nombre ?? entrada.id;
  const origenes =
    entrada.origenes && entrada.origenes.length > 0
      ? entrada.origenes
      : existente?.origenes ?? ['http://localhost:5173'];
  const respaldoLocal = entrada.respaldoLocal ?? existente?.respaldoLocal;
  const cabecerasContexto =
    entrada.cabecerasContexto !== undefined
      ? entrada.cabecerasContexto
      : existente?.cabecerasContexto ?? [];
  const transcripcion = entrada.transcripcion ?? existente?.transcripcion ?? 'local';

  let destino: ProyectoQa['destino'];
  if (!entrada.destino) {
    destino = existente?.destino ?? {
      tipo: 'local',
      carpeta: join(rutaBase, '.mesa-qa', 'reportes'),
    };
  } else if (entrada.destino.tipo === 'github') {
    const prevGh =
      existente?.destino.tipo === 'github' &&
      existente.destino.repo.toLowerCase() === entrada.destino.repo.toLowerCase()
        ? existente.destino
        : undefined;
    const project = entrada.destino.project
      ? {
          owner: entrada.destino.project.owner,
          number: entrada.destino.project.number,
          columna: entrada.destino.project.columna ?? prevGh?.project?.columna ?? 'Bandeja QA',
        }
      : prevGh?.project;
    destino = {
      tipo: 'github',
      repo: entrada.destino.repo,
      etiqueta: entrada.destino.etiqueta ?? prevGh?.etiqueta ?? 'qa:entrada',
      mediaRelease: entrada.destino.mediaRelease ?? prevGh?.mediaRelease ?? '_qa-media',
      ...(project ? { project } : {}),
    };
  } else {
    const prevLocal = existente?.destino.tipo === 'local' ? existente.destino : undefined;
    destino = {
      tipo: 'local',
      carpeta: entrada.destino.carpeta ?? prevLocal?.carpeta ?? join(rutaBase, '.mesa-qa', 'reportes'),
    };
  }

  const proyecto = esquemaProyecto.parse({
    id: entrada.id,
    nombre,
    rutaLocal: rutaBase,
    origenes,
    ...(respaldoLocal !== undefined ? { respaldoLocal } : {}),
    cabecerasContexto,
    transcripcion,
    destino,
  });

  const cambios: DiferenciaCampo[] = [];
  if (!existente) {
    cambios.push({ campo: 'proyecto', antes: undefined, despues: proyecto });
  } else {
    registrarSiCambio(cambios, 'nombre', existente.nombre, proyecto.nombre);
    registrarSiCambio(cambios, 'rutaLocal', existente.rutaLocal, proyecto.rutaLocal);
    registrarSiCambio(cambios, 'origenes', existente.origenes, proyecto.origenes);
    registrarSiCambio(cambios, 'respaldoLocal', existente.respaldoLocal, proyecto.respaldoLocal);
    registrarSiCambio(cambios, 'cabecerasContexto', existente.cabecerasContexto, proyecto.cabecerasContexto);
    registrarSiCambio(cambios, 'transcripcion', existente.transcripcion, proyecto.transcripcion);
    registrarSiCambio(cambios, 'destino', existente.destino, proyecto.destino);
  }

  return { proyecto, cambios };
}

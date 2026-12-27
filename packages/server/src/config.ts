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
  destino: z.discriminatedUnion('tipo', [esquemaDestinoGithub, esquemaDestinoLocal]),
});
export type ProyectoQa = z.infer<typeof esquemaProyecto>;

export const esquemaConfigMesaQa = z.object({
  puerto: z.number().int().positive().max(65535).default(4747),
  carpetaPorDefecto: z.string().default(join(homedir(), '.mesa-qa', 'reportes')),
  porDefecto: z.string().optional(),
  extensionesPermitidas: z.array(z.string().min(1)).default([]),
  token: z.string().min(1).optional(),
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

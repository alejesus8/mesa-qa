import { execFile } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { basename, join } from 'node:path';
import { tmpdir } from 'node:os';
import { promisify } from 'node:util';
import {
  esquemaSolicitudReportar,
  redactarCabeceras,
  redactarObjeto,
  redactarTexto,
  type EstadoServidor,
  type InfoProyecto,
  type ManifiestoProyectoDev,
  type RespuestaReportar,
  type SegmentoReplay,
} from '@mesa-qa/shared';
import { z } from 'zod';
import {
  cargarConfig,
  cargarConfigLocalDeRepo,
  carpetaRespaldoDelProyecto,
  esOrigenDeDesarrollo,
  resolverProyectoPorUrl,
  type ConfigMesaQa,
  type ProyectoQa,
} from './config.js';
import { ghDisponible, listarIssuesBandejaGithub, publicarEnGithub } from './destinos/github.js';
import { guardarReporteLocal, listarReportesLocales } from './destinos/local.js';
import { concatenarSegmentosWebm, ffmpegDisponible } from './procesar-video.js';
import { proveedorTranscripcionDisponible } from './transcribir.js';

const execFileAsync = promisify(execFile);
const LIMITE_CUERPO_BYTES = 90 * 1024 * 1024;
const VERSION = '0.1.0';
export const RUTA_MANIFIESTO_DEV = '/.well-known/mesa-qa.json';
export const PREFIJO_MIDDLEWARE_DEV = '/__mesa-qa';

const esquemaConcatenar = z.object({
  segmentos: z
    .array(
      z.object({
        indice: z.number().int().min(0),
        inicioMs: z.number(),
        finMs: z.number(),
        base64: z.string().min(1),
      }),
    )
    .min(1)
    .max(20),
  inicioSeg: z.number().min(0).optional(),
  finSeg: z.number().min(0).optional(),
});

function responderJson(res: ServerResponse, status: number, cuerpo: unknown): void {
  const texto = JSON.stringify(cuerpo);
  res.writeHead(status, {
    'content-type': 'application/json; charset=utf-8',
    'access-control-allow-origin': '*',
    'access-control-allow-methods': 'GET, POST, OPTIONS',
    'access-control-allow-headers': 'content-type',
  });
  res.end(texto);
}

async function leerCuerpoJson(req: IncomingMessage): Promise<unknown> {
  const partes: Buffer[] = [];
  let total = 0;
  for await (const chunk of req) {
    const buf = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    total += buf.length;
    if (total > LIMITE_CUERPO_BYTES) {
      throw new Error('El reporte supera el límite de 90 MB.');
    }
    partes.push(buf);
  }
  const texto = Buffer.concat(partes).toString('utf8');
  return texto ? JSON.parse(texto) : {};
}

function convertirAInfoProyecto(
  proyecto: ProyectoQa | undefined,
  urlCruda: string,
  config: ConfigMesaQa,
): InfoProyecto {
  return {
    id: proyecto?.id ?? 'sin-proyecto',
    nombre: proyecto?.nombre ?? 'Solo local (sin proyecto)',
    origenPermitido: urlCruda ? esOrigenDeDesarrollo(urlCruda, config) : true,
    cabecerasContexto: proyecto?.cabecerasContexto ?? [],
    destinoTipo: proyecto?.destino.tipo ?? 'local',
    ...(proyecto?.destino.tipo === 'github'
      ? {
          repo: proyecto.destino.repo,
          columna: proyecto.destino.project?.columna,
        }
      : {}),
  };
}

/**
 * Autodetecta la configuración de un proyecto a partir de su repositorio local:
 * 1) `.mesa-qa.json` en la raíz del repo.
 * 2) Entrada coincidente en `~/.mesa-qa/config.json`.
 * 3) Remote `origin` de git (`github.com/dueno/repo`) como fallback agnóstico.
 */
export async function autodetectarProyectoDesdeRepo(
  rutaRepo: string,
  override?: Partial<ProyectoQa>,
): Promise<ProyectoQa> {
  const local = cargarConfigLocalDeRepo(rutaRepo);
  if (local) return { ...local, ...override };

  const global = cargarConfig();
  const porRuta = global.proyectos.find((p) => p.rutaLocal === rutaRepo);
  if (porRuta) return { ...porRuta, ...override };

  let repoGithub: string | undefined;
  try {
    const { stdout } = await execFileAsync('git', ['-C', rutaRepo, 'remote', 'get-url', 'origin'], {
      timeout: 3000,
    });
    const m = /github\.com[:/]([^/\s]+\/[^/\s]+?)(?:\.git)?\s*$/.exec(stdout.trim());
    if (m?.[1]) repoGithub = m[1];
  } catch {
    // Repo sin remoto GitHub.
  }

  const nombreCarpeta = basename(rutaRepo) || 'proyecto';
  const id = override?.id ?? nombreCarpeta.toLowerCase().replace(/[^a-z0-9-]+/g, '-');

  return {
    id,
    nombre: override?.nombre ?? nombreCarpeta,
    rutaLocal: rutaRepo,
    origenes: override?.origenes ?? ['http://localhost:5173', 'http://localhost:3000'],
    cabecerasContexto: override?.cabecerasContexto ?? [],
    destino:
      override?.destino ??
      (repoGithub
        ? {
            tipo: 'github',
            repo: repoGithub,
            etiqueta: 'qa:entrada',
            mediaRelease: '_qa-media',
          }
        : {
            tipo: 'local',
            carpeta: join(rutaRepo, '.ai-workspace', 'qa'),
          }),
    respaldoLocal: override?.respaldoLocal ?? join(rutaRepo, '.ai-workspace', 'qa'),
  };
}

export interface OpcionesServidor {
  puerto?: number;
  host?: string;
  obtenerConfig?: () => ConfigMesaQa;
  publicarGithub?: typeof publicarEnGithub;
}

export function crearManejadorMesaQa(opciones: OpcionesServidor = {}) {
  const obtenerConfig = opciones.obtenerConfig ?? (() => cargarConfig());
  const subirAGithub = opciones.publicarGithub ?? publicarEnGithub;

  return async function manejar(
    req: IncomingMessage,
    res: ServerResponse,
    rutaForzada?: string,
  ): Promise<void> {
    const metodo = req.method ?? 'GET';
    const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1');
    const ruta = rutaForzada ?? urlObj.pathname;

    if (metodo === 'OPTIONS') {
      res.writeHead(204, {
        'access-control-allow-origin': '*',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type',
      });
      res.end();
      return;
    }

    if (metodo === 'GET' && ruta === '/salud') {
      const config = obtenerConfig();
      const [ffmpeg, gh] = await Promise.all([ffmpegDisponible(), ghDisponible()]);
      const cuerpo: EstadoServidor & { transcripcion: string } = {
        ok: true,
        version: VERSION,
        ffmpeg,
        gh,
        transcripcion: proveedorTranscripcionDisponible(),
        proyectos: config.proyectos.map((p) => ({
          id: p.id,
          nombre: p.nombre,
          origenes: p.origenes,
        })),
      };
      responderJson(res, 200, cuerpo);
      return;
    }

    if (metodo === 'GET' && ruta === '/proyecto') {
      const targetUrl = urlObj.searchParams.get('url') ?? '';
      const config = obtenerConfig();
      const proyecto = resolverProyectoPorUrl(config, targetUrl);
      const info = convertirAInfoProyecto(proyecto, targetUrl, config);
      responderJson(res, 200, info);
      return;
    }

    if (metodo === 'POST' && ruta === '/concatenar-replay') {
      const body = await leerCuerpoJson(req);
      const parsed = esquemaConcatenar.safeParse(body);
      if (!parsed.success) {
        responderJson(res, 400, { ok: false, error: 'Segmentos inválidos.', detalle: parsed.error.flatten() });
        return;
      }
      const ordenados: SegmentoReplay[] = [...parsed.data.segmentos].sort(
        (a, b) => a.inicioMs - b.inicioMs || a.indice - b.indice,
      );
      const tempDir = mkdtempSync(join(tmpdir(), 'mesa-qa-replay-'));
      try {
        const rutas: string[] = [];
        for (const seg of ordenados) {
          const p = join(tempDir, `seg-${String(seg.indice).padStart(3, '0')}.webm`);
          const idx = seg.base64.indexOf(',');
          const raw = seg.base64.startsWith('data:') && idx !== -1 ? seg.base64.slice(idx + 1) : seg.base64;
          writeFileSync(p, Buffer.from(raw, 'base64'));
          rutas.push(p);
        }
        const salida = join(tempDir, 'replay.webm');
        await concatenarSegmentosWebm(rutas, salida, {
          inicioSeg: parsed.data.inicioSeg,
          finSeg: parsed.data.finSeg,
        });
        const buf = readFileSync(salida);
        responderJson(res, 200, {
          ok: true,
          videoBase64: `data:video/webm;base64,${buf.toString('base64')}`,
          bytes: buf.byteLength,
        });
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
      return;
    }

    if (metodo === 'POST' && ruta === '/reportar') {
      const body = await leerCuerpoJson(req);
      const parsed = esquemaSolicitudReportar.safeParse(body);
      if (!parsed.success) {
        responderJson(res, 400, {
          ok: false,
          error: 'El reporte no cumple el esquema esperado.',
          detalle: parsed.error.flatten(),
        });
        return;
      }

      const config = obtenerConfig();
      const proyecto = resolverProyectoPorUrl(config, parsed.data.reporte.url) ?? (config.proyectos.length === 1 ? config.proyectos[0] : undefined);
      const cabecerasPermitidas = proyecto?.cabecerasContexto ?? [];

      const reporteSeguro = {
        ...parsed.data.reporte,
        proyectoId: proyecto?.id ?? 'sin-proyecto',
        descripcion: redactarTexto(parsed.data.reporte.descripcion),
        cabecerasContexto: redactarCabeceras(
          parsed.data.reporte.cabecerasContexto,
          cabecerasPermitidas,
        ),
        pines: parsed.data.reporte.pines.map((p) => ({
          ...p,
          nota: redactarTexto(p.nota),
          elemento: p.elemento ? redactarObjeto(p.elemento) : undefined,
        })),
        marcasDeVoz: parsed.data.reporte.marcasDeVoz.map((m) => ({
          ...m,
          texto: redactarTexto(m.texto),
        })),
        telemetria: parsed.data.reporte.telemetria.map((ev) => {
          if (ev.tipo === 'red') {
            return {
              ...ev,
              cabecerasContexto: redactarCabeceras(ev.cabecerasContexto, cabecerasPermitidas),
              error: ev.error ? redactarTexto(ev.error) : undefined,
            };
          }
          if (ev.tipo === 'consola') {
            return { ...ev, mensaje: redactarTexto(ev.mensaje) };
          }
          return ev;
        }),
      };

      const carpetaBase = carpetaRespaldoDelProyecto(config, proyecto);
      const guardado = await guardarReporteLocal(carpetaBase, {
        reporte: reporteSeguro,
        adjuntosBase64: parsed.data.adjuntosBase64,
      });

      const respuesta: RespuestaReportar = {
        ok: true,
        reporteId: guardado.reporteCompleto.id,
        carpetaLocal: guardado.carpetaLocal,
      };

      if (proyecto?.destino.tipo === 'github') {
        try {
          const ghRes = await subirAGithub(
            proyecto,
            guardado.reporteCompleto,
            guardado.carpetaLocal,
            guardado.archivosBinarios,
          );
          respuesta.issueUrl = ghRes.issueUrl;
          respuesta.issueNumero = ghRes.issueNumero;
          respuesta.assetsSubidos = ghRes.assetsSubidos;
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          respuesta.advertencia = `Guardado en local, pero falló la subida a GitHub: ${msg}`;
        }
      }

      responderJson(res, 200, respuesta);
      return;
    }

    if (metodo === 'GET' && ruta === '/bandeja') {
      const proyectoId = urlObj.searchParams.get('proyecto') ?? undefined;
      const config = obtenerConfig();
      const proyecto = proyectoId ? config.proyectos.find((p) => p.id === proyectoId) : config.proyectos[0];
      const carpetaBase = carpetaRespaldoDelProyecto(config, proyecto);
      const locales = listarReportesLocales(carpetaBase, proyectoId);
      const remotos =
        proyecto?.destino.tipo === 'github'
          ? await listarIssuesBandejaGithub(proyecto).catch(() => [])
          : [];
      responderJson(res, 200, { ok: true, locales, remotos });
      return;
    }

    if (metodo === 'GET' && ruta.startsWith('/reportes/')) {
      const id = decodeURIComponent(ruta.slice('/reportes/'.length));
      const config = obtenerConfig();
      const proyectoId = urlObj.searchParams.get('proyecto') ?? undefined;
      const bases = proyectoId
        ? [carpetaRespaldoDelProyecto(config, config.proyectos.find((p) => p.id === proyectoId))]
        : [config.carpetaPorDefecto, ...config.proyectos.map((p) => carpetaRespaldoDelProyecto(config, p))];

      for (const base of bases) {
        const entrada = listarReportesLocales(base).find((r) => r.id === id);
        if (entrada) {
          const reporte = JSON.parse(readFileSync(join(entrada.carpetaLocal, 'reporte.json'), 'utf8'));
          const markdown = readFileSync(join(entrada.carpetaLocal, 'reporte.md'), 'utf8');
          responderJson(res, 200, { ok: true, reporte, markdown, carpetaLocal: entrada.carpetaLocal });
          return;
        }
      }
      responderJson(res, 404, { ok: false, error: `No se encontró el reporte ${id}.` });
      return;
    }

    if (metodo === 'POST' && ruta === '/descargar-media') {
      const body = (await leerCuerpoJson(req)) as { proyectoId?: string; reporteId?: string };
      if (!body.proyectoId || !body.reporteId) {
        responderJson(res, 400, { ok: false, error: 'Falta proyectoId o reporteId.' });
        return;
      }
      const config = obtenerConfig();
      const proyecto = config.proyectos.find((p) => p.id === body.proyectoId);
      if (!proyecto || proyecto.destino.tipo !== 'github') {
        responderJson(res, 404, { ok: false, error: 'Proyecto GitHub no encontrado.' });
        return;
      }
      const destino = join(carpetaRespaldoDelProyecto(config, proyecto), 'descargas', body.reporteId);
      await execFileAsync(
        'gh',
        [
          'release',
          'download',
          proyecto.destino.mediaRelease,
          '-R',
          proyecto.destino.repo,
          '-p',
          `${body.reporteId}-*`,
          '-D',
          destino,
          '--clobber',
        ],
        { timeout: 60_000 },
      );
      responderJson(res, 200, { ok: true, carpeta: destino });
      return;
    }

    responderJson(res, 404, { ok: false, error: `Ruta no encontrada: ${metodo} ${ruta}` });
  };
}

export interface OpcionesMiddlewareDev {
  rutaRepo: string;
  proyecto?: Partial<ProyectoQa>;
  framework?: string;
  publicarGithub?: typeof publicarEnGithub;
}

/**
 * Middleware conectable a cualquier dev server (Vite, Express, Connect):
 * - Expone `GET /.well-known/mesa-qa.json` con contexto del proyecto y `endpointBase`.
 * - Atiende `/__mesa-qa/*` reutilizando exactamente el mismo motor del servidor global.
 */
export function crearMiddlewareMesaQa(opciones: OpcionesMiddlewareDev) {
  let cacheProyecto: ProyectoQa | undefined;

  async function resolver(): Promise<ConfigMesaQa> {
    if (!cacheProyecto) {
      cacheProyecto = await autodetectarProyectoDesdeRepo(opciones.rutaRepo, opciones.proyecto);
    }
    return {
      puerto: 4747,
      carpetaPorDefecto: join(opciones.rutaRepo, '.ai-workspace', 'qa'),
      porDefecto: cacheProyecto.id,
      proyectos: [cacheProyecto],
    };
  }

  const manejador = crearManejadorMesaQa({
    obtenerConfig: () => ({
      puerto: 4747,
      carpetaPorDefecto: join(opciones.rutaRepo, '.ai-workspace', 'qa'),
      porDefecto: cacheProyecto?.id,
      proyectos: cacheProyecto ? [cacheProyecto] : [],
    }),
    publicarGithub: opciones.publicarGithub,
  });

  return function middlewareMesaQa(
    req: IncomingMessage,
    res: ServerResponse,
    next: (err?: unknown) => void,
  ): void {
    const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1');
    const path = urlObj.pathname;

    if (path === RUTA_MANIFIESTO_DEV) {
      void (async () => {
        try {
          const config = await resolver();
          const proyecto = config.proyectos[0];
          const gh = await ghDisponible();
          const manifiesto: ManifiestoProyectoDev = {
            version: VERSION,
            proyecto: convertirAInfoProyecto(proyecto, '', config),
            endpointBase: PREFIJO_MIDDLEWARE_DEV,
            fuente: 'paquete-dev',
            framework: opciones.framework,
            ghAutenticado: gh,
            transcripcionDisponible: proveedorTranscripcionDisponible(),
          };
          responderJson(res, 200, manifiesto);
        } catch (error) {
          responderJson(res, 500, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })();
      return;
    }

    if (path.startsWith(`${PREFIJO_MIDDLEWARE_DEV}/`)) {
      const subruta = path.slice(PREFIJO_MIDDLEWARE_DEV.length);
      void (async () => {
        try {
          await resolver();
          await manejador(req, res, subruta);
        } catch (error) {
          responderJson(res, 500, {
            ok: false,
            error: error instanceof Error ? error.message : String(error),
          });
        }
      })();
      return;
    }

    next();
  };
}

export function crearServidorMesaQa(opciones: OpcionesServidor = {}): Server {
  const manejar = crearManejadorMesaQa(opciones);
  return createServer(async (req, res) => {
    try {
      await manejar(req, res);
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      responderJson(res, 500, { ok: false, error: msg });
    }
  });
}

export async function iniciarServidorMesaQa(opciones: OpcionesServidor = {}): Promise<{
  server: Server;
  puerto: number;
  host: string;
}> {
  const config = (opciones.obtenerConfig ?? (() => cargarConfig()))();
  const host = opciones.host ?? '127.0.0.1';
  const puerto = opciones.puerto ?? Number(process.env.MESA_QA_PORT ?? config.puerto);
  const server = crearServidorMesaQa(opciones);

  await new Promise<void>((resolve, reject) => {
    server.once('error', reject);
    server.listen(puerto, host, () => resolve());
  });

  const addr = server.address();
  const puertoReal = typeof addr === 'object' && addr ? addr.port : puerto;
  return { server, puerto: puertoReal, host };
}

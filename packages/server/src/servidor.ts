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
  type ElementoSenalado,
  type EstadoServidor,
  type EstadoTranscripcionServidor,
  type InfoProyecto,
  type ManifiestoProyectoDev,
  type ModeloWhisperLocal,
  type PoliticaTranscripcion,
  type RespuestaReportar,
  type SegmentoReplay,
} from '@mesa-qa/shared';
import { z } from 'zod';
import {
  agregarOActualizarProyecto,
  cargarConfig,
  carpetaRespaldoDelProyecto,
  combinarProyectoConExistente,
  esOrigenDeDesarrollo,
  guardarConfig,
  resolverProyectoPorUrl,
  rutaConfigGlobal,
  type ConfigMesaQa,
  type ProyectoQa,
} from './config.js';
import { ghDisponible, listarIssuesBandejaGithub, publicarEnGithub } from './destinos/github.js';
import { guardarReporteLocal, listarReportesLocales } from './destinos/local.js';
import { obtenerInfoCompilacion } from './info-compilacion.js';
import { concatenarSegmentosWebm, ffmpegDisponible } from './procesar-video.js';
import { autodetectarProyectoDesdeRepo } from './resolver-repo.js';
import {
  alinearMarcasConSenales,
  extraerAudioOgg,
  proveedorTranscripcionDisponible,
  transcribirAudioGratuito,
} from './transcribir.js';
import {
  carpetaModelosWhisper,
  descargarModeloWhisper,
  estadoDescargaWhisper,
  modeloWhisperDescargado,
} from './whisper-local.js';

export { autodetectarProyectoDesdeRepo } from './resolver-repo.js';

const execFileAsync = promisify(execFile);
const LIMITE_CUERPO_BYTES = 90 * 1024 * 1024;
export const RUTA_MANIFIESTO_DEV = '/.well-known/mesa-qa.json';
export const PREFIJO_MIDDLEWARE_DEV = '/__mesa-qa';
const PATRON_ORIGEN_EXTENSION = /^(chrome-extension|moz-extension):\/\/([a-z0-9-]+)$/i;
const PATRON_REPORTE_ID = /^[a-zA-Z0-9._-]+$/;
const PATRON_REFERER_WEB = /^(https?|file):\/\//i;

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

function extraerHostnameHost(hostHeader: string | undefined): string | undefined {
  if (!hostHeader) return undefined;
  const limpio = hostHeader.trim();
  if (!limpio) return undefined;
  try {
    return new URL(`http://${limpio}`).hostname.toLowerCase();
  } catch {
    return undefined;
  }
}

function esLoopback(host: string): boolean {
  return host === '127.0.0.1' || host === 'localhost' || host === '[::1]' || host === '::1';
}

function cabeceraComoTexto(valor: string | string[] | undefined): string | undefined {
  if (typeof valor === 'string') return valor.trim();
  if (Array.isArray(valor)) return valor[0]?.trim();
  return undefined;
}

export type ResultadoValidacionAcceso =
  | { permitido: true; origenCors?: string }
  | { permitido: false; status: number; motivo: string };

/**
 * Bloquea cualquier petición originada desde una página web abierta en el
 * navegador (CORS estricto, `Host`/DNS rebinding, `Origin`, `Referer`,
 * `Sec-Fetch-*`, marcador `x-mesa-qa-cliente: extension` y token opcional).
 * Solo permite:
 * - El Service Worker de la extensión (`chrome-extension://` / `moz-extension://`).
 * - Procesos locales fuera del navegador (CLI, Node, MCP, curl) sin cabeceras web.
 */
export function validarAccesoHttp(
  req: IncomingMessage,
  opciones: { modo: 'global' | 'middleware'; config: ConfigMesaQa },
): ResultadoValidacionAcceso {
  const { modo, config } = opciones;
  const metodo = (req.method ?? 'GET').toUpperCase();

  // 1) Validación de Host (mitiga DNS Rebinding).
  const hostname = extraerHostnameHost(cabeceraComoTexto(req.headers.host));
  if (!hostname) {
    return { permitido: false, status: 403, motivo: 'Cabecera Host ausente o inválida.' };
  }
  if (modo === 'global') {
    if (!esLoopback(hostname)) {
      return { permitido: false, status: 403, motivo: `Host no permitido en servidor local: ${hostname}.` };
    }
  } else {
    const hostsProyecto = new Set<string>();
    for (const p of config.proyectos) {
      for (const o of p.origenes) {
        try {
          hostsProyecto.add(new URL(o).hostname.toLowerCase());
        } catch {
          // Ignorar origen malformado.
        }
      }
    }
    const permitidoMiddleware =
      esLoopback(hostname) ||
      hostname.endsWith('.test') ||
      hostname.endsWith('.local') ||
      hostsProyecto.has(hostname);
    if (!permitidoMiddleware) {
      return { permitido: false, status: 403, motivo: `Host no permitido en middleware dev: ${hostname}.` };
    }
  }

  // 2) Validación de Origin (solo se aceptan extensiones del navegador).
  const origin = cabeceraComoTexto(req.headers.origin);
  let origenCors: string | undefined;
  if (origin !== undefined && origin !== '') {
    const match = PATRON_ORIGEN_EXTENSION.exec(origin);
    if (!match?.[2]) {
      return {
        permitido: false,
        status: 403,
        motivo: 'Origen web no permitido. Solo se aceptan peticiones de la extensión MesaDeQa o clientes locales.',
      };
    }
    const extId = match[2];
    if (
      config.extensionesPermitidas.length > 0 &&
      !config.extensionesPermitidas.some((id) => id.toLowerCase() === extId.toLowerCase())
    ) {
      return {
        permitido: false,
        status: 403,
        motivo: 'El ID de la extensión no está autorizado en extensionesPermitidas.',
      };
    }
    origenCors = origin;
  }

  // 3) Validación de Referer (bloquea GET/<img>/<script>/navegación desde páginas web).
  const referer = cabeceraComoTexto(req.headers.referer);
  if (!origenCors && referer && PATRON_REFERER_WEB.test(referer)) {
    return { permitido: false, status: 403, motivo: 'Referer web no permitido.' };
  }

  // 4) Validación de Fetch Metadata cuando no hay Origin válido de extensión.
  const secFetchSite = cabeceraComoTexto(req.headers['sec-fetch-site'])?.toLowerCase();
  const secFetchMode = cabeceraComoTexto(req.headers['sec-fetch-mode'])?.toLowerCase();
  const secFetchDest = cabeceraComoTexto(req.headers['sec-fetch-dest'])?.toLowerCase();
  const clienteHeader = cabeceraComoTexto(req.headers['x-mesa-qa-cliente'])?.toLowerCase();
  // Nota: undici (fetch de Node 24) envía `sec-fetch-mode: cors` sin `sec-fetch-site` ni `sec-fetch-dest`.
  // Los navegadores reales siempre envían `sec-fetch-site`/`sec-fetch-dest` (y `no-cors`/`navigate`).
  const haySecFetch = Boolean(
    secFetchSite || secFetchDest || secFetchMode === 'no-cors' || secFetchMode === 'navigate',
  );

  if (!origenCors && haySecFetch) {
    if (
      secFetchSite === 'cross-site' ||
      secFetchSite === 'same-site' ||
      secFetchSite === 'same-origin'
    ) {
      return { permitido: false, status: 403, motivo: 'Solicitud de navegador bloqueada (Sec-Fetch-Site).' };
    }
    if (secFetchMode === 'no-cors' || secFetchMode === 'navigate') {
      return { permitido: false, status: 403, motivo: 'Modo de solicitud de navegador no permitido (Sec-Fetch-Mode).' };
    }
    if (clienteHeader !== 'extension') {
      return {
        permitido: false,
        status: 403,
        motivo: 'Falta cabecera x-mesa-qa-cliente: extension.',
      };
    }
  }

  // 5) Token opcional (config.token o MESA_QA_TOKEN).
  const tokenEsperado = process.env.MESA_QA_TOKEN?.trim() || config.token?.trim();
  if (tokenEsperado && metodo !== 'OPTIONS') {
    const tokenRecibido = cabeceraComoTexto(req.headers['x-mesa-qa-token']);
    if (tokenRecibido !== tokenEsperado) {
      return { permitido: false, status: 403, motivo: 'Token de MesaDeQa inválido o ausente.' };
    }
  }

  return { permitido: true, ...(origenCors ? { origenCors } : {}) };
}

function responderJson(
  res: ServerResponse,
  status: number,
  cuerpo: unknown,
  origenCors?: string,
): void {
  const texto = JSON.stringify(cuerpo);
  const headers: Record<string, string> = {
    'content-type': 'application/json; charset=utf-8',
  };
  if (origenCors) {
    headers['access-control-allow-origin'] = origenCors;
    headers.vary = 'Origin';
  }
  res.writeHead(status, headers);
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
    transcripcion: proyecto?.transcripcion ?? 'local',
    destinoTipo: proyecto?.destino.tipo ?? 'local',
    ...(proyecto?.destino.tipo === 'github'
      ? {
          repo: proyecto.destino.repo,
          columna: proyecto.destino.project?.columna,
        }
      : {}),
  };
}

export interface MonitorGh {
  estado: () => boolean | undefined;
  refrescar: () => void;
}

/**
 * Monitor no bloqueante de `gh auth status` compartido entre `/salud` y el
 * manifiesto de Vite. Evita que las peticiones esperen 1–3 s de red y
 * devuelve `undefined` mientras no concluye la primera comprobación.
 */
export function crearMonitorGh(verificar: () => Promise<boolean> = ghDisponible): MonitorGh {
  let ultimoEstado: boolean | undefined;
  let revisando = false;
  return {
    estado: () => ultimoEstado,
    refrescar: () => {
      if (revisando) return;
      revisando = true;
      void verificar()
        .then((disponible) => {
          ultimoEstado = disponible;
        })
        .catch(() => {
          ultimoEstado = false;
        })
        .finally(() => {
          revisando = false;
        });
    },
  };
}

export interface OpcionesServidor {
  puerto?: number;
  host?: string;
  modo?: 'global' | 'middleware';
  rutaConfig?: string;
  obtenerConfig?: () => ConfigMesaQa;
  publicarGithub?: typeof publicarEnGithub;
  monitorGh?: MonitorGh;
  alActualizarProyecto?: (proyecto: ProyectoQa) => void;
}

const esquemaActualizarTranscripcion = z.object({
  proyectoId: z.string().min(1).optional(),
  url: z.string().optional(),
  transcripcion: z.enum(['local', 'navegador', 'externa', 'ninguna']),
  modeloWhisper: z.enum(['tiny', 'base']).optional(),
});

const esquemaDescargarWhisper = z.object({
  modelo: z.enum(['tiny', 'base']).optional(),
});

const esquemaTranscribirVoz = z.object({
  videoBase64: z.string().min(1),
  url: z.string().optional(),
  proyectoId: z.string().optional(),
  senalesDeVoz: z.array(z.unknown()).default([]),
  inicioGrabacionMs: z.number().optional(),
});

/**
 * La política es la misma que `/proyecto` le mostró a la página. Sin proyecto para esa
 * URL es `'local'`: tomar la de otro proyecto enviaría la voz afuera tras prometer que no.
 */
function politicaDeVoz(config: ConfigMesaQa, url: string, proyectoId?: string): PoliticaTranscripcion {
  const proyecto = proyectoId
    ? config.proyectos.find((p) => p.id === proyectoId)
    : resolverProyectoPorUrl(config, url);
  return proyecto?.transcripcion ?? 'local';
}

function construirEstadoTranscripcion(
  config: ConfigMesaQa,
  proyecto?: ProyectoQa,
): EstadoTranscripcionServidor {
  const modelo: ModeloWhisperLocal = config.modeloWhisper ?? 'base';
  const descarga = estadoDescargaWhisper();
  const politica: PoliticaTranscripcion = proyecto?.transcripcion ?? 'local';
  return {
    whisperListo: modeloWhisperDescargado(modelo),
    descargando: descarga.descargando,
    ...(descarga.progreso !== undefined ? { progreso: descarga.progreso } : {}),
    ...(descarga.error ? { errorDescarga: descarga.error } : {}),
    modelo,
    carpetaModelos: carpetaModelosWhisper(),
    llavesDetectadas: {
      groq: Boolean(process.env.GROQ_API_KEY?.trim()),
      gemini: Boolean(process.env.GEMINI_API_KEY?.trim()),
      openai: Boolean(process.env.OPENAI_API_KEY?.trim()),
      whisperBin: Boolean(process.env.MESA_QA_WHISPER_BIN?.trim()),
    },
    proveedorEfectivo: proveedorTranscripcionDisponible(politica, modelo),
  };
}

export function crearManejadorMesaQa(opciones: OpcionesServidor = {}) {
  const modo = opciones.modo ?? 'global';
  const rutaConfig = opciones.rutaConfig ?? rutaConfigGlobal();
  const obtenerConfig = opciones.obtenerConfig ?? (() => cargarConfig(rutaConfig));
  const subirAGithub = opciones.publicarGithub ?? publicarEnGithub;
  const monitorGh = opciones.monitorGh ?? crearMonitorGh();
  monitorGh.refrescar();

  return async function manejar(
    req: IncomingMessage,
    res: ServerResponse,
    rutaForzada?: string,
  ): Promise<void> {
    const metodo = (req.method ?? 'GET').toUpperCase();
    const urlObj = new URL(req.url ?? '/', 'http://127.0.0.1');
    const ruta = rutaForzada ?? urlObj.pathname;
    const config = obtenerConfig();

    const acceso = validarAccesoHttp(req, { modo, config });
    if (!acceso.permitido) {
      responderJson(res, acceso.status, { ok: false, error: acceso.motivo });
      return;
    }
    const origenCors = acceso.origenCors;

    if (metodo === 'OPTIONS') {
      if (!origenCors) {
        responderJson(res, 403, { ok: false, error: 'Preflight CORS no permitido.' });
        return;
      }
      res.writeHead(204, {
        'access-control-allow-origin': origenCors,
        vary: 'Origin',
        'access-control-allow-methods': 'GET, POST, OPTIONS',
        'access-control-allow-headers': 'content-type, x-mesa-qa-cliente, x-mesa-qa-token',
      });
      res.end();
      return;
    }

    if (metodo === 'POST') {
      const contentType = cabeceraComoTexto(req.headers['content-type'])?.toLowerCase() ?? '';
      if (!contentType.startsWith('application/json')) {
        responderJson(
          res,
          415,
          { ok: false, error: 'Se requiere Content-Type: application/json.' },
          origenCors,
        );
        return;
      }
    }

    if (metodo === 'GET' && ruta === '/salud') {
      const ffmpeg = await ffmpegDisponible();
      const infoBuild = obtenerInfoCompilacion();
      monitorGh.refrescar();
      const cuerpo: EstadoServidor & { transcripcion: string } = {
        ok: true,
        version: infoBuild.version,
        commit: infoBuild.commit,
        ffmpeg,
        gh: monitorGh.estado(),
        transcripcion: proveedorTranscripcionDisponible(
          config.proyectos[0]?.transcripcion ?? 'local',
          config.modeloWhisper ?? 'base',
        ),
        proyectos: config.proyectos.map((p) => ({
          id: p.id,
          nombre: p.nombre,
          origenes: p.origenes,
        })),
      };
      responderJson(res, 200, cuerpo, origenCors);
      return;
    }

    if (metodo === 'GET' && ruta === '/proyecto') {
      const targetUrl = urlObj.searchParams.get('url') ?? '';
      const proyecto = resolverProyectoPorUrl(config, targetUrl);
      const info = convertirAInfoProyecto(proyecto, targetUrl, config);
      responderJson(res, 200, info, origenCors);
      return;
    }

    if (metodo === 'GET' && ruta === '/transcripcion/estado') {
      const targetUrl = urlObj.searchParams.get('url') ?? '';
      const proyecto = targetUrl
        ? resolverProyectoPorUrl(config, targetUrl)
        : config.proyectos[0];
      responderJson(
        res,
        200,
        construirEstadoTranscripcion(config, proyecto),
        origenCors,
      );
      return;
    }

    if (metodo === 'POST' && ruta === '/transcripcion/descargar') {
      const body = await leerCuerpoJson(req);
      const parsed = esquemaDescargarWhisper.safeParse(body);
      if (!parsed.success) {
        responderJson(res, 400, { ok: false, error: 'Modelo inválido. Usa tiny o base.' }, origenCors);
        return;
      }
      const modelo: ModeloWhisperLocal = parsed.data.modelo ?? config.modeloWhisper ?? 'base';
      if (parsed.data.modelo && !opciones.obtenerConfig) {
        const confDisco = cargarConfig(rutaConfig);
        guardarConfig({ ...confDisco, modeloWhisper: modelo }, rutaConfig);
      }
      void descargarModeloWhisper(modelo).catch(() => undefined);
      responderJson(
        res,
        200,
        {
          ok: true,
          estado: construirEstadoTranscripcion({ ...config, modeloWhisper: modelo }, config.proyectos[0]),
        },
        origenCors,
      );
      return;
    }

    if (metodo === 'POST' && ruta === '/proyecto/transcripcion') {
      const body = await leerCuerpoJson(req);
      const parsed = esquemaActualizarTranscripcion.safeParse(body);
      if (!parsed.success) {
        responderJson(
          res,
          400,
          { ok: false, error: 'Solicitud inválida.', detalle: parsed.error.flatten() },
          origenCors,
        );
        return;
      }
      const confDisco = cargarConfig(rutaConfig);
      // `config` cubre el proyecto autodetectado por Vite, que aún no está en el disco.
      const buscar = (conf: ConfigMesaQa): ProyectoQa | undefined =>
        parsed.data.proyectoId
          ? conf.proyectos.find((p) => p.id === parsed.data.proyectoId)
          : resolverProyectoPorUrl(conf, parsed.data.url ?? '');
      // En modo middleware no se buscan proyectos ajenos en el config global para no pisar cacheProyecto.
      const existente =
        modo === 'middleware' ? buscar(config) : buscar(confDisco) ?? buscar(config);

      if (!existente) {
        responderJson(
          res,
          404,
          { ok: false, error: 'No se encontró el proyecto para actualizar su transcripción.' },
          origenCors,
        );
        return;
      }

      const { proyecto: actualizado } = combinarProyectoConExistente(existente, {
        id: existente.id,
        transcripcion: parsed.data.transcripcion,
      });
      const nuevaConfig: ConfigMesaQa = {
        ...agregarOActualizarProyecto(confDisco, actualizado),
        ...(parsed.data.modeloWhisper ? { modeloWhisper: parsed.data.modeloWhisper } : {}),
      };
      guardarConfig(nuevaConfig, rutaConfig);
      opciones.alActualizarProyecto?.(actualizado);
      responderJson(
        res,
        200,
        {
          ok: true,
          proyecto: convertirAInfoProyecto(actualizado, parsed.data.url ?? '', nuevaConfig),
          estadoTranscripcion: construirEstadoTranscripcion(nuevaConfig, actualizado),
        },
        origenCors,
      );
      return;
    }

    if (metodo === 'POST' && ruta === '/transcribir') {
      const body = await leerCuerpoJson(req);
      const parsed = esquemaTranscribirVoz.safeParse(body);
      if (!parsed.success) {
        responderJson(
          res,
          400,
          { ok: false, error: 'Datos de transcripción inválidos.', detalle: parsed.error.flatten() },
          origenCors,
        );
        return;
      }
      const politica = politicaDeVoz(config, parsed.data.url ?? '', parsed.data.proyectoId);
      const modeloWhisper: ModeloWhisperLocal = config.modeloWhisper ?? 'base';

      if (politica === 'ninguna' || politica === 'navegador') {
        responderJson(res, 200, { ok: true, proveedor: politica, marcasDeVoz: [] }, origenCors);
        return;
      }

      const tempDir = mkdtempSync(join(tmpdir(), 'mesa-qa-trans-'));
      try {
        const videoPath = join(tempDir, 'voz.webm');
        const audioPath = join(tempDir, 'audio.ogg');
        const idx = parsed.data.videoBase64.indexOf(',');
        const raw =
          parsed.data.videoBase64.startsWith('data:') && idx !== -1
            ? parsed.data.videoBase64.slice(idx + 1)
            : parsed.data.videoBase64;
        writeFileSync(videoPath, Buffer.from(raw, 'base64'));

        const tieneAudio = await extraerAudioOgg(videoPath, audioPath);
        if (!tieneAudio) {
          responderJson(res, 200, { ok: true, proveedor: 'sin-audio', marcasDeVoz: [] }, origenCors);
          return;
        }

        const trans = await transcribirAudioGratuito(audioPath, politica, {
          modeloWhisper,
          autoDescargarWhisper: false,
        });
        const inicioBase = parsed.data.inicioGrabacionMs ?? 0;
        const senales = parsed.data.senalesDeVoz as ElementoSenalado[];
        const marcasDeVoz =
          trans.segmentos.length > 0
            ? alinearMarcasConSenales(trans.segmentos, senales, inicioBase)
            : [];
        responderJson(
          res,
          200,
          { ok: true, proveedor: trans.proveedor, marcasDeVoz },
          origenCors,
        );
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
      return;
    }

    if (metodo === 'POST' && ruta === '/concatenar-replay') {
      const body = await leerCuerpoJson(req);
      const parsed = esquemaConcatenar.safeParse(body);
      if (!parsed.success) {
        responderJson(
          res,
          400,
          { ok: false, error: 'Segmentos inválidos.', detalle: parsed.error.flatten() },
          origenCors,
        );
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
        responderJson(
          res,
          200,
          {
            ok: true,
            videoBase64: `data:video/webm;base64,${buf.toString('base64')}`,
            bytes: buf.byteLength,
          },
          origenCors,
        );
      } finally {
        rmSync(tempDir, { recursive: true, force: true });
      }
      return;
    }

    if (metodo === 'POST' && ruta === '/reportar') {
      const body = await leerCuerpoJson(req);
      const parsed = esquemaSolicitudReportar.safeParse(body);
      if (!parsed.success) {
        responderJson(
          res,
          400,
          {
            ok: false,
            error: 'El reporte no cumple el esquema esperado.',
            detalle: parsed.error.flatten(),
          },
          origenCors,
        );
        return;
      }

      const proyecto =
        resolverProyectoPorUrl(config, parsed.data.reporte.url) ??
        (config.proyectos.length === 1 ? config.proyectos[0] : undefined);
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
      const guardado = await guardarReporteLocal(
        carpetaBase,
        {
          reporte: reporteSeguro,
          adjuntosBase64: parsed.data.adjuntosBase64,
        },
        {
          politicaTranscripcion: politicaDeVoz(config, parsed.data.reporte.url),
          modeloWhisper: config.modeloWhisper ?? 'base',
        },
      );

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
          if (ghRes.advertencia) {
            respuesta.advertencia = ghRes.advertencia;
          }
        } catch (error) {
          const msg = error instanceof Error ? error.message : String(error);
          respuesta.advertencia = `Guardado en local, pero falló la subida a GitHub: ${msg}`;
        }
      }

      responderJson(res, 200, respuesta, origenCors);
      return;
    }

    if (metodo === 'GET' && ruta === '/bandeja') {
      const proyectoId = urlObj.searchParams.get('proyecto') ?? undefined;
      const proyecto = proyectoId ? config.proyectos.find((p) => p.id === proyectoId) : config.proyectos[0];
      const carpetaBase = carpetaRespaldoDelProyecto(config, proyecto);
      const locales = listarReportesLocales(carpetaBase, proyectoId);
      const remotos =
        proyecto?.destino.tipo === 'github'
          ? await listarIssuesBandejaGithub(proyecto).catch(() => [])
          : [];
      responderJson(res, 200, { ok: true, locales, remotos }, origenCors);
      return;
    }

    if (metodo === 'GET' && ruta.startsWith('/reportes/')) {
      const id = decodeURIComponent(ruta.slice('/reportes/'.length));
      const proyectoId = urlObj.searchParams.get('proyecto') ?? undefined;
      const bases = proyectoId
        ? [carpetaRespaldoDelProyecto(config, config.proyectos.find((p) => p.id === proyectoId))]
        : [config.carpetaPorDefecto, ...config.proyectos.map((p) => carpetaRespaldoDelProyecto(config, p))];

      for (const base of bases) {
        const entrada = listarReportesLocales(base).find((r) => r.id === id);
        if (entrada) {
          const reporte = JSON.parse(readFileSync(join(entrada.carpetaLocal, 'reporte.json'), 'utf8'));
          const markdown = readFileSync(join(entrada.carpetaLocal, 'reporte.md'), 'utf8');
          responderJson(
            res,
            200,
            { ok: true, reporte, markdown, carpetaLocal: entrada.carpetaLocal },
            origenCors,
          );
          return;
        }
      }
      responderJson(res, 404, { ok: false, error: `No se encontró el reporte ${id}.` }, origenCors);
      return;
    }

    if (metodo === 'POST' && ruta === '/descargar-media') {
      const body = (await leerCuerpoJson(req)) as { proyectoId?: string; reporteId?: string };
      if (!body.proyectoId || !body.reporteId) {
        responderJson(res, 400, { ok: false, error: 'Falta proyectoId o reporteId.' }, origenCors);
        return;
      }
      if (!PATRON_REPORTE_ID.test(body.reporteId) || body.reporteId.includes('..')) {
        responderJson(res, 400, { ok: false, error: 'reporteId inválido.' }, origenCors);
        return;
      }
      const proyecto = config.proyectos.find((p) => p.id === body.proyectoId);
      if (!proyecto || proyecto.destino.tipo !== 'github') {
        responderJson(res, 404, { ok: false, error: 'Proyecto GitHub no encontrado.' }, origenCors);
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
      responderJson(res, 200, { ok: true, carpeta: destino }, origenCors);
      return;
    }

    responderJson(res, 404, { ok: false, error: `Ruta no encontrada: ${metodo} ${ruta}` }, origenCors);
  };
}

export interface OpcionesMiddlewareDev {
  rutaRepo: string;
  rutaConfig?: string;
  proyecto?: Partial<ProyectoQa>;
  framework?: string;
  publicarGithub?: typeof publicarEnGithub;
  monitorGh?: MonitorGh;
}

/**
 * Middleware conectable a cualquier dev server (Vite, Express, Connect):
 * - Expone `GET /.well-known/mesa-qa.json` con contexto del proyecto y `endpointBase`.
 * - Atiende `/__mesa-qa/*` reutilizando exactamente el mismo motor del servidor global.
 */
export function crearMiddlewareMesaQa(opciones: OpcionesMiddlewareDev) {
  let cacheProyecto: ProyectoQa | undefined;
  const monitorGh = opciones.monitorGh ?? crearMonitorGh();
  monitorGh.refrescar();

  async function resolver(): Promise<ConfigMesaQa> {
    if (!cacheProyecto) {
      cacheProyecto = await autodetectarProyectoDesdeRepo(opciones.rutaRepo, opciones.proyecto);
    }
    const confGlobal = cargarConfig(opciones.rutaConfig);
    return {
      puerto: 4747,
      carpetaPorDefecto: join(opciones.rutaRepo, '.ai-workspace', 'qa'),
      porDefecto: cacheProyecto.id,
      extensionesPermitidas: [],
      modeloWhisper: confGlobal.modeloWhisper ?? 'base',
      skillsInstaladas: [],
      proyectos: [cacheProyecto],
    };
  }

  const manejador = crearManejadorMesaQa({
    modo: 'middleware',
    rutaConfig: opciones.rutaConfig,
    obtenerConfig: () => {
      const confGlobal = cargarConfig(opciones.rutaConfig);
      return {
        puerto: 4747,
        carpetaPorDefecto: join(opciones.rutaRepo, '.ai-workspace', 'qa'),
        porDefecto: cacheProyecto?.id,
        extensionesPermitidas: [],
        modeloWhisper: confGlobal.modeloWhisper ?? 'base',
        skillsInstaladas: [],
        proyectos: cacheProyecto ? [cacheProyecto] : [],
      };
    },
    alActualizarProyecto: (actualizado) => {
      if (!cacheProyecto || cacheProyecto.id === actualizado.id) {
        cacheProyecto = actualizado;
      }
    },
    publicarGithub: opciones.publicarGithub,
    monitorGh,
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
          const acceso = validarAccesoHttp(req, { modo: 'middleware', config });
          if (!acceso.permitido) {
            responderJson(res, acceso.status, { ok: false, error: acceso.motivo });
            return;
          }
          if ((req.method ?? 'GET').toUpperCase() === 'OPTIONS') {
            if (!acceso.origenCors) {
              responderJson(res, 403, { ok: false, error: 'Preflight CORS no permitido.' });
              return;
            }
            res.writeHead(204, {
              'access-control-allow-origin': acceso.origenCors,
              vary: 'Origin',
              'access-control-allow-methods': 'GET, OPTIONS',
              'access-control-allow-headers': 'content-type, x-mesa-qa-cliente, x-mesa-qa-token',
            });
            res.end();
            return;
          }
          const proyecto = config.proyectos[0];
          const infoBuild = obtenerInfoCompilacion();
          monitorGh.refrescar();
          const manifiesto: ManifiestoProyectoDev = {
            version: infoBuild.version,
            commit: infoBuild.commit,
            proyecto: convertirAInfoProyecto(proyecto, '', config),
            endpointBase: PREFIJO_MIDDLEWARE_DEV,
            fuente: 'paquete-dev',
            framework: opciones.framework,
            ghAutenticado: monitorGh.estado(),
            transcripcionDisponible: proveedorTranscripcionDisponible(
              proyecto?.transcripcion ?? 'local',
              config.modeloWhisper ?? 'base',
            ),
          };
          responderJson(res, 200, manifiesto, acceso.origenCors);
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

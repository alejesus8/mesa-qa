import { mkdirSync, readdirSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import type {
  ModeloWhisperLocal,
  PoliticaTranscripcion,
  ReporteDeQa,
  SolicitudReportar,
} from '@mesa-qa/shared';
import { formatearIssueMarkdown } from '../formatear-issue.js';
import { extraerFotogramasClave } from '../procesar-video.js';
import {
  alinearMarcasConSenales,
  extraerAudioOgg,
  transcribirAudioGratuito,
} from '../transcribir.js';

export interface ResultadoGuardadoLocal {
  carpetaLocal: string;
  reporteCompleto: ReporteDeQa;
  archivosBinarios: string[];
  markdown: string;
}

function decodificarDataUrlOBase64(entrada: string): Buffer {
  const idx = entrada.indexOf(',');
  const base64 = entrada.startsWith('data:') && idx !== -1 ? entrada.slice(idx + 1) : entrada;
  return Buffer.from(base64, 'base64');
}

/**
 * Determina si las marcas de voz ya no deben volver a transcribirse en el servidor:
 * - Un texto editado o borrado por la persona (`origen: 'usuario'`) o ya generado por el
 *   servidor (`origen: 'servidor'`) siempre se respeta (incluido texto vacío tras borrar).
 * - En `'externa'`, las marcas intactas de Chrome (`origen: 'navegador'`) SÍ permiten que
 *   el servidor intente mejorarlas con Groq, Gemini u OpenAI si hay llave.
 */
export function marcasYaRevisadas(
  marcas: ReporteDeQa['marcasDeVoz'],
  politica: PoliticaTranscripcion = 'local',
): boolean {
  if (marcas.length === 0) return false;
  if (marcas.some((m) => m.origen === 'usuario' || m.origen === 'servidor')) {
    return true;
  }
  const reales = marcas.filter((m) => !m.texto.startsWith('(Sin transcripción'));
  if (reales.length === 0) return false;
  if (politica === 'externa' && reales.every((m) => m.origen === 'navegador')) {
    return false;
  }
  return true;
}

export async function guardarReporteLocal(
  carpetaBase: string,
  solicitud: SolicitudReportar,
  opciones: {
    politicaTranscripcion?: PoliticaTranscripcion;
    modeloWhisper?: ModeloWhisperLocal;
    transcribirAudio?: typeof transcribirAudioGratuito;
  } = {},
): Promise<ResultadoGuardadoLocal> {
  const fecha = solicitud.reporte.creadoEn.slice(0, 10) || new Date().toISOString().slice(0, 10);
  const idSeguro = solicitud.reporte.id.replace(/[^a-zA-Z0-9_-]/g, '-');
  const carpetaLocal = join(carpetaBase, fecha, idSeguro);
  mkdirSync(carpetaLocal, { recursive: true });

  const archivosBinarios: string[] = [];
  const adjuntos: ReporteDeQa['adjuntos'] = { fotogramasPng: [] };

  const mapa: Array<[keyof SolicitudReportar['adjuntosBase64'], string, keyof ReporteDeQa['adjuntos']]> = [
    ['capturaPng', 'captura.png', 'capturaPng'],
    ['capturaLimpiaPng', 'captura-limpia.png', 'capturaLimpiaPng'],
    ['antesPng', 'antes.png', 'antesPng'],
    ['despuesPng', 'despues.png', 'despuesPng'],
    ['videoWebm', 'video.webm', 'videoWebm'],
    ['audioWebm', 'audio.webm', 'audioWebm'],
  ];

  for (const [claveBase64, nombreArchivo, claveDestino] of mapa) {
    const dato = solicitud.adjuntosBase64[claveBase64];
    if (!dato) continue;
    const ruta = join(carpetaLocal, nombreArchivo);
    writeFileSync(ruta, decodificarDataUrlOBase64(dato));
    archivosBinarios.push(ruta);
    if (claveDestino !== 'fotogramasPng') {
      adjuntos[claveDestino] = ruta;
    }
  }

  let marcasDeVozFinales = solicitud.reporte.marcasDeVoz;
  if (adjuntos.videoWebm) {
    const frames = await extraerFotogramasClave(
      adjuntos.videoWebm,
      join(carpetaLocal, 'frames'),
      undefined,
      solicitud.reporte.telemetria,
    );
    adjuntos.fotogramasPng = frames;
    archivosBinarios.push(...frames);

    if (solicitud.reporte.modo === 'voz') {
      const rutaAudioOgg = join(carpetaLocal, 'audio.ogg');
      const tieneAudio = await extraerAudioOgg(adjuntos.videoWebm, rutaAudioOgg);
      if (tieneAudio) {
        adjuntos.audioOgg = rutaAudioOgg;
        archivosBinarios.push(rutaAudioOgg);
        const politica = opciones.politicaTranscripcion ?? 'local';
        if (!marcasYaRevisadas(marcasDeVozFinales, politica)) {
          const soloDeNavegador =
            marcasDeVozFinales.length > 0 &&
            marcasDeVozFinales.every((m) => m.origen === 'navegador');
          const transcribir = opciones.transcribirAudio ?? transcribirAudioGratuito;
          const trans = await transcribir(rutaAudioOgg, politica, {
            modeloWhisper: opciones.modeloWhisper,
            soloProveedoresExternos: soloDeNavegador,
          });
          if (trans.segmentos.length > 0) {
            const inicioBase = solicitud.reporte.inicioGrabacionMs ?? Date.parse(solicitud.reporte.creadoEn);
            marcasDeVozFinales = alinearMarcasConSenales(
              trans.segmentos,
              solicitud.reporte.senalesDeVoz,
              Number.isFinite(inicioBase) ? inicioBase : Date.now(),
            );
          }
        }
      }
    }
  }

  const reporteCompleto: ReporteDeQa = {
    ...solicitud.reporte,
    id: idSeguro,
    marcasDeVoz: marcasDeVozFinales,
    adjuntos,
  };

  const markdown = formatearIssueMarkdown(reporteCompleto, { carpetaLocal });
  const rutaJson = join(carpetaLocal, 'reporte.json');
  const rutaMd = join(carpetaLocal, 'reporte.md');
  writeFileSync(rutaJson, `${JSON.stringify(reporteCompleto, null, 2)}\n`, 'utf8');
  writeFileSync(rutaMd, markdown, 'utf8');

  return { carpetaLocal, reporteCompleto, archivosBinarios, markdown };
}

export interface EntradaBandejaLocal {
  id: string;
  fecha: string;
  carpetaLocal: string;
  titulo: string;
  modo: string;
  tipo: string;
  proyectoId: string;
  url: string;
}

export function listarReportesLocales(carpetaBase: string, proyectoId?: string): EntradaBandejaLocal[] {
  let fechas: string[] = [];
  try {
    fechas = readdirSync(carpetaBase).sort().reverse();
  } catch {
    return [];
  }

  const salida: EntradaBandejaLocal[] = [];
  for (const fecha of fechas) {
    const dirFecha = join(carpetaBase, fecha);
    let ids: string[] = [];
    try {
      ids = readdirSync(dirFecha).sort().reverse();
    } catch {
      continue;
    }
    for (const id of ids) {
      const carpetaLocal = join(dirFecha, id);
      try {
        const rep = JSON.parse(readFileSync(join(carpetaLocal, 'reporte.json'), 'utf8')) as ReporteDeQa;
        if (proyectoId && rep.proyectoId !== proyectoId) continue;
        salida.push({
          id: rep.id,
          fecha,
          carpetaLocal,
          titulo: rep.titulo,
          modo: rep.modo,
          tipo: rep.tipo,
          proyectoId: rep.proyectoId,
          url: rep.url,
        });
      } catch {
        // Ignorar carpetas incompletas.
      }
    }
  }
  return salida;
}

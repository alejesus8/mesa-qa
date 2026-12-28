import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { ModeloWhisperLocal } from '@mesa-qa/shared';
import { rutaFfmpeg } from './procesar-video.js';

const execFileAsync = promisify(execFile);

export interface SegmentoWhisper {
  inicioSeg: number;
  finSeg: number;
  texto: string;
}

export interface ResultadoAsrRaw {
  text?: string;
  chunks?: Array<{
    timestamp?: [number | null, number | null];
    text?: string;
  }>;
}

export type FuncionAsr = (
  pcm: Float32Array,
  opciones: {
    language: string;
    task: string;
    return_timestamps: boolean;
    chunk_length_s: number;
    stride_length_s: number;
  },
) => Promise<ResultadoAsrRaw>;

export const MODELOS_WHISPER: Record<
  ModeloWhisperLocal,
  { idRepo: string; tamanoAprox: string }
> = {
  tiny: { idRepo: 'onnx-community/whisper-tiny', tamanoAprox: '~40 MB' },
  base: { idRepo: 'onnx-community/whisper-base', tamanoAprox: '~75 MB' },
};

export function carpetaModelosWhisper(): string {
  return process.env.MESA_QA_MODELOS_DIR?.trim() || join(homedir(), '.mesa-qa', 'modelos');
}

function rutaMarcadorModelo(modelo: ModeloWhisperLocal, dir = carpetaModelosWhisper()): string {
  return join(dir, `modelo-listo-${modelo}.json`);
}

export function modeloWhisperDescargado(
  modelo: ModeloWhisperLocal = 'base',
  dir = carpetaModelosWhisper(),
): boolean {
  return existsSync(rutaMarcadorModelo(modelo, dir));
}

interface EstadoDescargaInterno {
  descargando: boolean;
  modelo?: ModeloWhisperLocal;
  progreso?: number;
  error?: string;
}

const estadoDescarga: EstadoDescargaInterno = { descargando: false };
const cachePipelines = new Map<string, FuncionAsr>();
let promesaDescargaActiva: Promise<void> | undefined;

export function estadoDescargaWhisper(): {
  descargando: boolean;
  modelo?: ModeloWhisperLocal;
  progreso?: number;
  error?: string;
} {
  return { ...estadoDescarga };
}

/**
 * Convierte cualquier archivo de audio/video (`audio.ogg`, `video.webm`, etc.)
 * a PCM Float32 mono 16 kHz usando `ffmpeg`, que es el formato que consume Whisper ONNX.
 */
export async function audioAPcmFloat32(rutaAudio: string): Promise<Float32Array> {
  const ffmpeg = rutaFfmpeg();
  const { stdout } = await execFileAsync(
    ffmpeg,
    ['-y', '-i', rutaAudio, '-ar', '16000', '-ac', '1', '-f', 'f32le', '-'],
    {
      encoding: 'buffer',
      timeout: 45_000,
      maxBuffer: 64 * 1024 * 1024,
    },
  );
  const buf = Buffer.isBuffer(stdout) ? stdout : Buffer.from(stdout);
  const copia = buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength);
  return new Float32Array(copia);
}

/**
 * Carga perezosa de `@huggingface/transformers` para no añadir peso ni latencia
 * al arranque del servidor, Vite ni las pruebas unitarias.
 */
async function obtenerPipelineWhisper(
  modelo: ModeloWhisperLocal,
  alProgreso?: (pct: number) => void,
): Promise<FuncionAsr> {
  const dir = carpetaModelosWhisper();
  const clave = `${dir}::${modelo}`;
  const enCache = cachePipelines.get(clave);
  if (enCache) return enCache;

  mkdirSync(dir, { recursive: true });
  const transformers = await import('@huggingface/transformers');
  transformers.env.cacheDir = dir;
  transformers.env.allowLocalModels = true;

  const infoModelo = MODELOS_WHISPER[modelo];
  const crearPipeline = transformers.pipeline as unknown as (
    task: string,
    model: string,
    opts: Record<string, unknown>,
  ) => Promise<FuncionAsr>;

  const transcriber = await crearPipeline('automatic-speech-recognition', infoModelo.idRepo, {
    dtype: 'q8',
    device: 'cpu',
    progress_callback: (ev: { status?: string; progress?: number }) => {
      if (typeof ev.progress === 'number' && Number.isFinite(ev.progress)) {
        const pct = Math.max(0, Math.min(100, Math.round(ev.progress)));
        estadoDescarga.progreso = pct;
        alProgreso?.(pct);
      }
    },
  });

  cachePipelines.set(clave, transcriber);
  writeFileSync(
    rutaMarcadorModelo(modelo, dir),
    `${JSON.stringify({ modelo, idRepo: infoModelo.idRepo, listoEn: new Date().toISOString() }, null, 2)}\n`,
    'utf8',
  );
  return transcriber;
}

/**
 * Descarga (o valida en caché) el modelo Whisper seleccionado fuera de Git,
 * en `~/.mesa-qa/modelos` (o `MESA_QA_MODELOS_DIR`).
 */
export async function descargarModeloWhisper(
  modelo: ModeloWhisperLocal = 'base',
  alProgreso?: (pct: number) => void,
): Promise<void> {
  if (promesaDescargaActiva && estadoDescarga.modelo === modelo) {
    return promesaDescargaActiva;
  }

  estadoDescarga.descargando = true;
  estadoDescarga.modelo = modelo;
  estadoDescarga.progreso = 0;
  estadoDescarga.error = undefined;

  promesaDescargaActiva = obtenerPipelineWhisper(modelo, alProgreso)
    .then(() => {
      estadoDescarga.progreso = 100;
    })
    .catch((err) => {
      estadoDescarga.error = err instanceof Error ? err.message : String(err);
      throw err;
    })
    .finally(() => {
      estadoDescarga.descargando = false;
      promesaDescargaActiva = undefined;
    });

  return promesaDescargaActiva;
}

function convertirChunksASegmentos(
  salida: ResultadoAsrRaw,
  duracionSeg: number,
): SegmentoWhisper[] {
  if (Array.isArray(salida.chunks) && salida.chunks.length > 0) {
    return salida.chunks
      .map((c) => {
        const inicio = typeof c.timestamp?.[0] === 'number' ? c.timestamp[0] : 0;
        const finCrudo = typeof c.timestamp?.[1] === 'number' ? c.timestamp[1] : undefined;
        const fin = finCrudo !== undefined && finCrudo >= inicio ? finCrudo : Math.max(inicio + 2, duracionSeg);
        return {
          inicioSeg: Number(inicio.toFixed(2)),
          finSeg: Number(fin.toFixed(2)),
          texto: String(c.text ?? '').trim(),
        };
      })
      .filter((s) => s.texto.length > 0);
  }

  const texto = String(salida.text ?? '').trim();
  if (!texto) return [];
  return [{ inicioSeg: 0, finSeg: Number(Math.max(1, duracionSeg).toFixed(2)), texto }];
}

/**
 * Transcribe un archivo de audio localmente en español usando Whisper ONNX
 * (`@huggingface/transformers`), sin Python ni envío de audio fuera del PC.
 */
export async function transcribirConWhisperEmbebido(
  rutaAudio: string,
  opciones: {
    modelo?: ModeloWhisperLocal;
    ejecutarAsr?: FuncionAsr;
    alProgreso?: (pct: number) => void;
  } = {},
): Promise<SegmentoWhisper[]> {
  const modelo = opciones.modelo ?? 'base';
  const pcm = await audioAPcmFloat32(rutaAudio);
  if (pcm.length === 0) return [];
  const duracionSeg = pcm.length / 16_000;

  const asr = opciones.ejecutarAsr ?? (await obtenerPipelineWhisper(modelo, opciones.alProgreso));
  const salida = await asr(pcm, {
    language: 'spanish',
    task: 'transcribe',
    return_timestamps: true,
    chunk_length_s: 30,
    stride_length_s: 5,
  });

  return convertirChunksASegmentos(salida, duracionSeg);
}

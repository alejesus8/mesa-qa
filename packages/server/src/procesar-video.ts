import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import type { EventoTelemetria } from '@mesa-qa/shared';

const execFileAsync = promisify(execFile);

export function rutaFfmpeg(): string {
  if (process.env.MESA_QA_FFMPEG) return process.env.MESA_QA_FFMPEG;
  if (existsSync('/usr/bin/ffmpeg')) return '/usr/bin/ffmpeg';
  return 'ffmpeg';
}

export async function ffmpegDisponible(): Promise<boolean> {
  try {
    await execFileAsync(rutaFfmpeg(), ['-version'], { timeout: 5000 });
    return true;
  } catch {
    return false;
  }
}

export interface OpcionesConcatenacion {
  inicioSeg?: number;
  finSeg?: number;
}

/**
 * Concatena segmentos WebM (cada uno con cabecera EBML propia) usando el demuxer
 * `concat` de ffmpeg y re-encoda a VP8/Opus limpio si hace falta asegurar seek exacto
 * y duración correcta en el `<video>` del navegador.
 */
export async function concatenarSegmentosWebm(
  segmentosPaths: readonly string[],
  salidaWebm: string,
  opciones: OpcionesConcatenacion = {},
): Promise<string> {
  if (segmentosPaths.length === 0) {
    throw new Error('No llegaron segmentos de video para concatenar.');
  }

  const ffmpeg = rutaFfmpeg();
  const tempDir = mkdtempSync(join(tmpdir(), 'mesa-qa-concat-'));
  try {
    const listaPath = join(tempDir, 'lista.txt');
    const contenidoLista = segmentosPaths
      .map((p) => `file '${p.replaceAll("'", "'\\''")}'`)
      .join('\n');
    writeFileSync(listaPath, contenidoLista, 'utf8');

    const args: string[] = ['-y', '-f', 'concat', '-safe', '0', '-i', listaPath];
    if (opciones.inicioSeg !== undefined && opciones.inicioSeg > 0) {
      args.push('-ss', opciones.inicioSeg.toFixed(3));
    }
    if (opciones.finSeg !== undefined && opciones.finSeg > (opciones.inicioSeg ?? 0)) {
      args.push('-to', opciones.finSeg.toFixed(3));
    }
    args.push(
      '-c:v',
      'libvpx',
      '-deadline',
      'realtime',
      '-cpu-used',
      '8',
      '-crf',
      '30',
      '-b:v',
      '1200k',
      '-an',
      salidaWebm,
    );

    try {
      await execFileAsync(ffmpeg, args, { timeout: 90_000, maxBuffer: 16 * 1024 * 1024 });
    } catch {
      // Fallback: re-encodar con copy de stream si los segmentos comparten exactos params y falló VP8
      const fallbackArgs = [
        '-y',
        '-f',
        'concat',
        '-safe',
        '0',
        '-i',
        listaPath,
        ...(opciones.inicioSeg !== undefined && opciones.inicioSeg > 0
          ? ['-ss', opciones.inicioSeg.toFixed(3)]
          : []),
        ...(opciones.finSeg !== undefined && opciones.finSeg > (opciones.inicioSeg ?? 0)
          ? ['-to', opciones.finSeg.toFixed(3)]
          : []),
        '-c',
        'copy',
        salidaWebm,
      ];
      await execFileAsync(ffmpeg, fallbackArgs, { timeout: 60_000, maxBuffer: 16 * 1024 * 1024 });
    }
    return salidaWebm;
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function obtenerDuracionSeg(videoWebm: string): Promise<number> {
  const ffprobe = process.env.MESA_QA_FFPROBE ?? (existsSync('/usr/bin/ffprobe') ? '/usr/bin/ffprobe' : 'ffprobe');
  try {
    const { stdout } = await execFileAsync(
      ffprobe,
      ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=noprint_wrappers=1:nokey=1', videoWebm],
      { timeout: 10_000 },
    );
    const num = Number.parseFloat(stdout.trim());
    return Number.isFinite(num) && num > 0 ? num : 0;
  } catch {
    return 0;
  }
}

/**
 * Calcula hasta 8 marcas temporales relevantes (F5, errores de red/consola, clics)
 * complementadas con muestreo uniforme para cubrir toda la transición.
 */
export function calcularMarcasDeFotogramas(
  duracionSeg: number,
  telemetria: readonly EventoTelemetria[],
  inicioVideoMs?: number,
  maxFrames = 8,
): number[] {
  const dur = Math.max(0.2, duracionSeg);
  const marcas = new Set<number>();

  if (inicioVideoMs !== undefined) {
    for (const ev of telemetria) {
      const relevante =
        ev.tipo === 'recarga' ||
        ev.tipo === 'clic' ||
        (ev.tipo === 'consola' && ev.nivel === 'error') ||
        (ev.tipo === 'red' && (ev.estado === undefined || ev.estado >= 400));
      if (!relevante) continue;
      const offsetSeg = (ev.tMs - inicioVideoMs) / 1000;
      if (offsetSeg >= 0 && offsetSeg <= dur) {
        marcas.add(Math.round(offsetSeg * 10) / 10);
      }
      if (marcas.size >= maxFrames - 2) break;
    }
  }

  const faltan = Math.max(0, Math.min(maxFrames, Math.max(3, Math.ceil(dur))) - marcas.size);
  if (faltan > 0) {
    for (let i = 0; i < faltan; i++) {
      const frac = faltan === 1 ? 0.5 : i / (faltan - 1);
      const t = Math.min(Math.max(0, dur - 0.05), frac * dur);
      marcas.add(Math.round(t * 10) / 10);
    }
  }

  return [...marcas].sort((a, b) => a - b).slice(0, maxFrames);
}

/**
 * Extrae una tira de fotogramas PNG en los segundos indicados para que cualquier
 * agente de IA (aunque no soporte video nativo) pueda inspeccionar la transición.
 */
export async function extraerFotogramasClave(
  videoWebm: string,
  carpetaFrames: string,
  marcasSegundos?: readonly number[],
  telemetria: readonly EventoTelemetria[] = [],
  inicioVideoMs?: number,
): Promise<string[]> {
  mkdirSync(carpetaFrames, { recursive: true });
  const ffmpeg = rutaFfmpeg();
  const duracion = await obtenerDuracionSeg(videoWebm);
  const marcas =
    marcasSegundos && marcasSegundos.length > 0
      ? marcasSegundos.slice(0, 8)
      : calcularMarcasDeFotogramas(duracion || 3, telemetria, inicioVideoMs, 8);

  const archivos: string[] = [];
  for (let i = 0; i < marcas.length; i++) {
    const t = marcas[i] ?? 0;
    const nombre = `frame-${String(i + 1).padStart(2, '0')}-${t.toFixed(1).replace('.', 's')}ms.png`;
    const salida = join(carpetaFrames, nombre);
    try {
      await execFileAsync(
        ffmpeg,
        ['-y', '-ss', t.toFixed(3), '-i', videoWebm, '-frames:v', '1', '-q:v', '2', salida],
        { timeout: 15_000 },
      );
      if (existsSync(salida)) archivos.push(salida);
    } catch {
      // Si un timestamp cae justo tras el último frame válido, lo omitimos sin abortar el reporte.
    }
  }

  if (archivos.length === 0) {
    // Último intento: primer frame del archivo.
    const fallback = join(carpetaFrames, 'frame-01-inicio.png');
    try {
      await execFileAsync(ffmpeg, ['-y', '-i', videoWebm, '-frames:v', '1', fallback], {
        timeout: 15_000,
      });
      if (existsSync(fallback)) archivos.push(fallback);
    } catch {
      // Sin frames extraíbles.
    }
  }

  return archivos.length > 0
    ? archivos
    : readdirSync(carpetaFrames)
        .filter((n) => n.endsWith('.png'))
        .sort()
        .map((n) => join(carpetaFrames, n));
}

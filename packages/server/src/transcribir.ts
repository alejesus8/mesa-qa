import { execFile } from 'node:child_process';
import { existsSync, readFileSync, statSync } from 'node:fs';
import { promisify } from 'node:util';
import type {
  ElementoSenalado,
  MarcaDeVoz,
  ModeloWhisperLocal,
  PoliticaTranscripcion,
} from '@mesa-qa/shared';
import { rutaFfmpeg } from './procesar-video.js';
import { modeloWhisperDescargado, transcribirConWhisperEmbebido } from './whisper-local.js';

const execFileAsync = promisify(execFile);

export type ProveedorTranscripcion =
  | 'groq-whisper'
  | 'gemini'
  | 'openai-whisper'
  | 'whisper-local'
  | 'whisper-embebido'
  | 'navegador'
  | 'solo-local'
  | 'ninguna'
  | 'web-speech+ia';

export interface SegmentoTranscrito {
  inicioSeg: number;
  finSeg: number;
  texto: string;
}

export interface ResultadoTranscripcion {
  proveedor: ProveedorTranscripcion;
  segmentos: SegmentoTranscrito[];
}

/**
 * Devuelve el proveedor efectivo respetando la política de privacidad del proyecto:
 * - `'ninguna'`: no transcribe.
 * - `'navegador'`: usa solo `Web Speech API` en Chrome/Edge (no en servidor).
 * - `'local'` (por defecto): Whisper local binario o Whisper ONNX embebido; ignora API keys externas.
 * - `'externa'`: habilita APIs externas si sus llaves están en el entorno.
 */
export function proveedorTranscripcionDisponible(
  politica: PoliticaTranscripcion = 'local',
  modeloWhisper: ModeloWhisperLocal = 'base',
): ProveedorTranscripcion {
  if (politica === 'ninguna') return 'ninguna';
  if (politica === 'navegador') return 'navegador';
  if (politica === 'local') {
    if (process.env.MESA_QA_WHISPER_BIN?.trim()) return 'whisper-local';
    if (modeloWhisperDescargado(modeloWhisper)) return 'whisper-embebido';
    return 'solo-local';
  }
  if (process.env.GROQ_API_KEY?.trim()) return 'groq-whisper';
  if (process.env.GEMINI_API_KEY?.trim()) return 'gemini';
  if (process.env.OPENAI_API_KEY?.trim()) return 'openai-whisper';
  if (process.env.MESA_QA_WHISPER_BIN?.trim()) return 'whisper-local';
  if (modeloWhisperDescargado(modeloWhisper)) return 'whisper-embebido';
  return 'web-speech+ia';
}

/**
 * Extrae la pista de audio de `videoWebm` a `audio.ogg` (Opus 48k) usando ffmpeg.
 * Devuelve `true` si se extrajo audio válido, `false` si el video no traía pista de audio.
 */
export async function extraerAudioOgg(videoWebm: string, salidaOgg: string): Promise<boolean> {
  const ffmpeg = rutaFfmpeg();
  try {
    await execFileAsync(
      ffmpeg,
      ['-y', '-i', videoWebm, '-vn', '-c:a', 'libopus', '-b:a', '48k', salidaOgg],
      { timeout: 30_000, maxBuffer: 8 * 1024 * 1024 },
    );
    return existsSync(salidaOgg) && statSync(salidaOgg).size > 0;
  } catch {
    try {
      await execFileAsync(
        ffmpeg,
        ['-y', '-i', videoWebm, '-vn', '-c:a', 'copy', salidaOgg],
        { timeout: 20_000, maxBuffer: 8 * 1024 * 1024 },
      );
      return existsSync(salidaOgg) && statSync(salidaOgg).size > 0;
    } catch {
      return false;
    }
  }
}

async function transcribirConGroq(rutaAudio: string, apiKey: string): Promise<SegmentoTranscrito[]> {
  const buffer = readFileSync(rutaAudio);
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'audio/ogg' }), 'audio.ogg');
  form.append('model', 'whisper-large-v3-turbo');
  form.append('language', 'es');
  form.append('response_format', 'verbose_json');

  const res = await fetch('https://api.groq.com/openai/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(`Groq respondió HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    text?: string;
    segments?: Array<{ start?: number; end?: number; text?: string }>;
  };
  if (Array.isArray(data.segments) && data.segments.length > 0) {
    return data.segments
      .map((s) => ({
        inicioSeg: Number(s.start ?? 0),
        finSeg: Number(s.end ?? s.start ?? 0),
        texto: String(s.text ?? '').trim(),
      }))
      .filter((s) => s.texto.length > 0);
  }
  if (data.text?.trim()) {
    return [{ inicioSeg: 0, finSeg: 0, texto: data.text.trim() }];
  }
  return [];
}

async function transcribirConGemini(rutaAudio: string, apiKey: string): Promise<SegmentoTranscrito[]> {
  const base64 = readFileSync(rutaAudio).toString('base64');
  const endpoint = `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(apiKey)}`;
  const prompt =
    'Transcribe este audio en español de Colombia. Responde SOLO un arreglo JSON con objetos {"inicioSeg":number,"finSeg":number,"texto":string}.';

  const res = await fetch(endpoint, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({
      contents: [
        {
          parts: [
            { text: prompt },
            { inline_data: { mime_type: 'audio/ogg', data: base64 } },
          ],
        },
      ],
      generationConfig: { responseMimeType: 'application/json' },
    }),
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(`Gemini respondió HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    candidates?: Array<{ content?: { parts?: Array<{ text?: string }> } }>;
  };
  const crudo = data.candidates?.[0]?.content?.parts?.[0]?.text ?? '[]';
  const parsed = JSON.parse(crudo) as Array<{ inicioSeg?: number; finSeg?: number; texto?: string }>;
  return parsed
    .map((s) => ({
      inicioSeg: Number(s.inicioSeg ?? 0),
      finSeg: Number(s.finSeg ?? s.inicioSeg ?? 0),
      texto: String(s.texto ?? '').trim(),
    }))
    .filter((s) => s.texto.length > 0);
}

async function transcribirConOpenai(rutaAudio: string, apiKey: string): Promise<SegmentoTranscrito[]> {
  const buffer = readFileSync(rutaAudio);
  const modelo = process.env.OPENAI_TRANSCRIBE_MODEL?.trim() || 'whisper-1';
  const form = new FormData();
  form.append('file', new Blob([buffer], { type: 'audio/ogg' }), 'audio.ogg');
  form.append('model', modelo);
  form.append('language', 'es');
  form.append('response_format', 'verbose_json');

  const res = await fetch('https://api.openai.com/v1/audio/transcriptions', {
    method: 'POST',
    headers: { authorization: `Bearer ${apiKey}` },
    body: form,
    signal: AbortSignal.timeout(45_000),
  });
  if (!res.ok) {
    throw new Error(`OpenAI respondió HTTP ${res.status}`);
  }
  const data = (await res.json()) as {
    text?: string;
    segments?: Array<{ start?: number; end?: number; text?: string }>;
  };
  if (Array.isArray(data.segments) && data.segments.length > 0) {
    return data.segments
      .map((s) => ({
        inicioSeg: Number(s.start ?? 0),
        finSeg: Number(s.end ?? s.start ?? 0),
        texto: String(s.text ?? '').trim(),
      }))
      .filter((s) => s.texto.length > 0);
  }
  if (data.text?.trim()) {
    return [{ inicioSeg: 0, finSeg: 0, texto: data.text.trim() }];
  }
  return [];
}

/**
 * Indica si existe alguna llave de API externa configurada en el entorno.
 */
export function hayLlaveTranscripcionExterna(): boolean {
  return Boolean(
    process.env.GROQ_API_KEY?.trim() ||
      process.env.GEMINI_API_KEY?.trim() ||
      process.env.OPENAI_API_KEY?.trim(),
  );
}

/**
 * Transcribe un audio respetando explícitamente `politica`:
 * - `'ninguna'`: omite toda transcripción.
 * - `'navegador'`: no transcribe en servidor (ya lo hizo el navegador en vivo).
 * - `'local'` (por defecto): solo ejecuta Whisper local binario o Whisper ONNX embebido;
 *   NUNCA envía el audio a Groq, Gemini ni OpenAI aunque haya llaves en el entorno.
 * - `'externa'`: habilita Groq → Gemini → OpenAI → Whisper local → Whisper embebido → `web-speech+ia`.
 */
export async function transcribirAudioGratuito(
  rutaAudio: string,
  politica: PoliticaTranscripcion = 'local',
  opciones: {
    modeloWhisper?: ModeloWhisperLocal;
    autoDescargarWhisper?: boolean;
    soloProveedoresExternos?: boolean;
  } = {},
): Promise<ResultadoTranscripcion> {
  if (politica === 'ninguna') {
    return { proveedor: 'ninguna', segmentos: [] };
  }
  if (politica === 'navegador') {
    return { proveedor: 'navegador', segmentos: [] };
  }

  const modeloWhisper = opciones.modeloWhisper ?? 'base';

  if (politica === 'externa') {
    const groqKey = process.env.GROQ_API_KEY?.trim();
    if (groqKey) {
      try {
        const segmentos = await transcribirConGroq(rutaAudio, groqKey);
        if (segmentos.length > 0) return { proveedor: 'groq-whisper', segmentos };
      } catch {
        // Continuar al siguiente proveedor.
      }
    }

    const geminiKey = process.env.GEMINI_API_KEY?.trim();
    if (geminiKey) {
      try {
        const segmentos = await transcribirConGemini(rutaAudio, geminiKey);
        if (segmentos.length > 0) return { proveedor: 'gemini', segmentos };
      } catch {
        // Continuar al siguiente proveedor.
      }
    }

    const openaiKey = process.env.OPENAI_API_KEY?.trim();
    if (openaiKey) {
      try {
        const segmentos = await transcribirConOpenai(rutaAudio, openaiKey);
        if (segmentos.length > 0) return { proveedor: 'openai-whisper', segmentos };
      } catch {
        // Continuar al siguiente proveedor.
      }
    }

    if (opciones.soloProveedoresExternos) {
      return { proveedor: 'web-speech+ia', segmentos: [] };
    }
  }

  const whisperBin = process.env.MESA_QA_WHISPER_BIN?.trim();
  if (whisperBin && existsSync(whisperBin)) {
    try {
      const { stdout } = await execFileAsync(
        whisperBin,
        [rutaAudio, '--language', 'es', '--output_format', 'json'],
        { timeout: 120_000, maxBuffer: 16 * 1024 * 1024 },
      );
      const parsed = JSON.parse(stdout) as {
        segments?: Array<{ start?: number; end?: number; text?: string }>;
      };
      const segmentos = (parsed.segments ?? [])
        .map((s) => ({
          inicioSeg: Number(s.start ?? 0),
          finSeg: Number(s.end ?? s.start ?? 0),
          texto: String(s.text ?? '').trim(),
        }))
        .filter((s) => s.texto.length > 0);
      if (segmentos.length > 0) return { proveedor: 'whisper-local', segmentos };
    } catch {
      // Continuar al Whisper embebido.
    }
  }

  const puedeUsarEmbebido =
    modeloWhisperDescargado(modeloWhisper) ||
    (politica === 'local' && opciones.autoDescargarWhisper === true);
  if (puedeUsarEmbebido) {
    try {
      const segmentos = await transcribirConWhisperEmbebido(rutaAudio, { modelo: modeloWhisper });
      if (segmentos.length > 0) return { proveedor: 'whisper-embebido', segmentos };
    } catch {
      // Continuar al fallback manual/IA.
    }
  }

  return {
    proveedor: politica === 'externa' ? 'web-speech+ia' : 'solo-local',
    segmentos: [],
  };
}

/**
 * Cruza cada segmento transcrito con los puntos (① ② ③), áreas (▭) y trazos
 * realizados en una ventana de ±800 ms alrededor de la frase hablada.
 * Además, si un clic o área ocurrió en una pausa breve (hasta 2500 ms) sin caer
 * en ninguna frase, se asigna al segmento más cercano para no dejar señales huérfanas.
 */
export function alinearMarcasConSenales(
  segmentos: readonly SegmentoTranscrito[],
  senales: readonly ElementoSenalado[],
  inicioGrabacionMs: number,
  margenMs = 800,
  margenPausaMs = 2500,
): MarcaDeVoz[] {
  const marcas: MarcaDeVoz[] = segmentos.map((seg) => {
    const tInicioMs = inicioGrabacionMs + Math.round(seg.inicioSeg * 1000);
    const tFinMs = inicioGrabacionMs + Math.round(Math.max(seg.finSeg, seg.inicioSeg) * 1000);
    return {
      tInicioMs,
      tFinMs,
      texto: seg.texto,
      origen: 'servidor',
      elementosSenalados: [],
    };
  });

  if (marcas.length === 0) return [];

  for (const senal of senales) {
    let asignada = false;
    for (const marca of marcas) {
      if (senal.tMs >= marca.tInicioMs - margenMs && senal.tMs <= marca.tFinMs + margenMs) {
        marca.elementosSenalados.push(senal);
        asignada = true;
      }
    }
    if (!asignada && (senal.gesto === 'clic' || senal.gesto === 'area')) {
      let mejorMarca: MarcaDeVoz | undefined;
      let mejorDist = Infinity;
      for (const marca of marcas) {
        const dist =
          senal.tMs < marca.tInicioMs
            ? marca.tInicioMs - senal.tMs
            : senal.tMs > marca.tFinMs
              ? senal.tMs - marca.tFinMs
              : 0;
        if (dist < mejorDist) {
          mejorDist = dist;
          mejorMarca = marca;
        }
      }
      if (mejorMarca && mejorDist <= margenPausaMs) {
        mejorMarca.elementosSenalados.push(senal);
      }
    }
  }

  return marcas;
}

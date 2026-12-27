import type { MensajeHaciaOffscreen, SegmentoReplay } from '@mesa-qa/shared';

interface SegmentoEnMemoria {
  indice: number;
  inicioMs: number;
  finMs: number;
  blob: Blob;
}

const DURACION_SEG_MS = 6000;
const SOLAPE_MS = 5000;
const MAX_SEGMENTOS = 6;

let streamBuffer: MediaStream | null = null;
let bufferActivo = false;
let contadorIndice = 0;
let timerSiguiente: number | undefined;
const segmentos: SegmentoEnMemoria[] = [];
const grabadoresActivos = new Set<MediaRecorder>();

// Grabación para "Señalar y Hablar" (video + micrófono)
let recorderVoz: MediaRecorder | null = null;
let streamVozVideo: MediaStream | null = null;
let streamVozAudio: MediaStream | null = null;
let chunksVoz: Blob[] = [];
let inicioVozMs = 0;

function elegirMime(conAudio: boolean): string {
  const candidatos = conAudio
    ? ['video/webm;codecs=vp8,opus', 'video/webm;codecs=vp9,opus', 'video/webm']
    : ['video/webm;codecs=vp8', 'video/webm;codecs=vp9', 'video/webm'];
  return candidatos.find((c) => MediaRecorder.isTypeSupported(c)) ?? 'video/webm';
}

function blobABase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onloadend = () => resolve(String(reader.result ?? ''));
    reader.onerror = () => reject(reader.error ?? new Error('Error leyendo blob'));
    reader.readAsDataURL(blob);
  });
}

function lanzarSegmento(): void {
  if (!bufferActivo || !streamBuffer) return;

  const indice = contadorIndice++;
  const inicioMs = Date.now();
  const partes: Blob[] = [];
  const recorder = new MediaRecorder(streamBuffer, {
    mimeType: elegirMime(false),
    videoBitsPerSecond: 1_500_000,
  });
  grabadoresActivos.add(recorder);

  recorder.ondataavailable = (ev) => {
    if (ev.data.size > 0) partes.push(ev.data);
  };

  recorder.onstop = () => {
    grabadoresActivos.delete(recorder);
    if (partes.length > 0) {
      segmentos.push({
        indice,
        inicioMs,
        finMs: Date.now(),
        blob: new Blob(partes, { type: 'video/webm' }),
      });
      while (segmentos.length > MAX_SEGMENTOS) segmentos.shift();
    }
  };

  recorder.start();

  // Arranca el siguiente con 1 s de solape para no perder ni un frame entre cortes.
  timerSiguiente = window.setTimeout(() => {
    if (bufferActivo) lanzarSegmento();
  }, SOLAPE_MS);

  window.setTimeout(() => {
    if (recorder.state === 'recording') recorder.stop();
  }, DURACION_SEG_MS);
}

async function iniciarBuffer(streamId: string): Promise<{ ok: boolean; error?: string }> {
  detenerBuffer();
  try {
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
          maxWidth: 1920,
          maxHeight: 1080,
          maxFrameRate: 30,
        },
      } as unknown as MediaTrackConstraints,
    });
    streamBuffer = stream;
    bufferActivo = true;
    segmentos.length = 0;

    stream.getVideoTracks()[0]?.addEventListener('ended', () => {
      detenerBuffer();
    });

    lanzarSegmento();
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

function detenerBuffer(): void {
  bufferActivo = false;
  if (timerSiguiente !== undefined) {
    clearTimeout(timerSiguiente);
    timerSiguiente = undefined;
  }
  for (const r of [...grabadoresActivos]) {
    if (r.state === 'recording') r.stop();
  }
  grabadoresActivos.clear();
  if (streamBuffer) {
    for (const t of streamBuffer.getTracks()) t.stop();
    streamBuffer = null;
  }
}

async function rescatarSegmentos(): Promise<{
  ok: boolean;
  segmentos: SegmentoReplay[];
  error?: string;
}> {
  if (!bufferActivo && segmentos.length === 0) {
    return { ok: false, segmentos: [], error: 'El Testigo de 30 s no está activo.' };
  }

  // Cerrar el grabador activo para incluir hasta el instante exacto del atajo Alt+R.
  const activos = [...grabadoresActivos];
  if (activos.length > 0) {
    await Promise.all(
      activos.map(
        (r) =>
          new Promise<void>((resolve) => {
            if (r.state !== 'recording') {
              resolve();
              return;
            }
            r.addEventListener('stop', () => resolve(), { once: true });
            r.stop();
          }),
      ),
    );
    if (bufferActivo) lanzarSegmento();
  }

  const ordenados = [...segmentos].sort((a, b) => a.inicioMs - b.inicioMs || a.indice - b.indice);
  const convertidos: SegmentoReplay[] = [];
  for (const s of ordenados) {
    convertidos.push({
      indice: s.indice,
      inicioMs: s.inicioMs,
      finMs: s.finMs,
      base64: await blobABase64(s.blob),
    });
  }
  return { ok: true, segmentos: convertidos };
}

async function iniciarVoz(streamId: string): Promise<{ ok: boolean; faltaMicrofono?: boolean; error?: string }> {
  detenerVozTracks();
  try {
    streamVozVideo = await navigator.mediaDevices.getUserMedia({
      audio: false,
      video: {
        mandatory: {
          chromeMediaSource: 'tab',
          chromeMediaSourceId: streamId,
          maxWidth: 1920,
          maxHeight: 1080,
          maxFrameRate: 24,
        },
      } as unknown as MediaTrackConstraints,
    });
  } catch (err) {
    return { ok: false, error: `No se pudo capturar la pestaña: ${err instanceof Error ? err.message : String(err)}` };
  }

  try {
    streamVozAudio = await navigator.mediaDevices.getUserMedia({ audio: true });
  } catch (err) {
    detenerVozTracks();
    return {
      ok: false,
      faltaMicrofono: true,
      error: `Falta permiso de micrófono: ${err instanceof Error ? err.message : String(err)}`,
    };
  }

  const combinado = new MediaStream([
    ...streamVozVideo.getVideoTracks(),
    ...streamVozAudio.getAudioTracks(),
  ]);
  chunksVoz = [];
  inicioVozMs = Date.now();
  recorderVoz = new MediaRecorder(combinado, {
    mimeType: elegirMime(true),
    videoBitsPerSecond: 1_500_000,
  });
  recorderVoz.ondataavailable = (ev) => {
    if (ev.data.size > 0) chunksVoz.push(ev.data);
  };
  recorderVoz.start(500);
  return { ok: true };
}

function detenerVozTracks(): void {
  if (streamVozVideo) {
    for (const t of streamVozVideo.getTracks()) t.stop();
    streamVozVideo = null;
  }
  if (streamVozAudio) {
    for (const t of streamVozAudio.getTracks()) t.stop();
    streamVozAudio = null;
  }
}

async function detenerVoz(): Promise<{ ok: boolean; videoBase64?: string; inicioMs?: number; error?: string }> {
  const rec = recorderVoz;
  if (!rec) return { ok: false, error: 'No había grabación de voz activa.' };
  recorderVoz = null;

  await new Promise<void>((resolve) => {
    if (rec.state !== 'recording') {
      resolve();
      return;
    }
    rec.addEventListener('stop', () => resolve(), { once: true });
    rec.stop();
  });

  detenerVozTracks();
  if (chunksVoz.length === 0) return { ok: false, error: 'La grabación salió vacía.' };
  const blob = new Blob(chunksVoz, { type: 'video/webm' });
  chunksVoz = [];
  return { ok: true, videoBase64: await blobABase64(blob), inicioMs: inicioVozMs };
}

chrome.runtime.onMessage.addListener((msg: MensajeHaciaOffscreen, _sender, sendResponse) => {
  if (msg?.destino !== 'offscreen') return false;

  if (msg.tipo === 'INICIAR_BUFFER') {
    iniciarBuffer(msg.streamId).then(sendResponse);
    return true;
  }
  if (msg.tipo === 'DETENER_BUFFER') {
    detenerBuffer();
    sendResponse({ ok: true });
    return false;
  }
  if (msg.tipo === 'ESTADO_BUFFER') {
    sendResponse({ ok: true, activo: bufferActivo, segmentos: segmentos.length });
    return false;
  }
  if (msg.tipo === 'RESCATAR_SEGMENTOS') {
    rescatarSegmentos().then(sendResponse);
    return true;
  }
  if (msg.tipo === 'INICIAR_VOZ') {
    iniciarVoz(msg.streamId).then(sendResponse);
    return true;
  }
  if (msg.tipo === 'DETENER_VOZ') {
    detenerVoz().then(sendResponse);
    return true;
  }
  return false;
});

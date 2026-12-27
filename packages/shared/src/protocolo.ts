import type { EventoTelemetria, ModoDeQa } from './esquema-reporte.js';

export const PUERTO_POR_DEFECTO = 4747;
export const URL_SERVIDOR_POR_DEFECTO = `http://127.0.0.1:${PUERTO_POR_DEFECTO}`;

export interface SegmentoReplay {
  indice: number;
  inicioMs: number;
  finMs: number;
  base64: string;
}

export interface InfoProyecto {
  id: string;
  nombre: string;
  origenPermitido: boolean;
  cabecerasContexto: string[];
  destinoTipo: 'github' | 'local';
  repo?: string;
  columna?: string;
}

export interface ManifiestoProyectoDev {
  version: string;
  proyecto: InfoProyecto;
  endpointBase: string;
  fuente: 'paquete-dev' | 'servidor-global';
  framework?: string;
  ghAutenticado?: boolean;
  transcripcionDisponible?: string;
}

export interface EstadoServidor {
  ok: boolean;
  version: string;
  ffmpeg: boolean;
  gh?: boolean;
  proyectos: Array<{ id: string; nombre: string; origenes: string[] }>;
}

/**
 * Etiqueta legible para el estado de autenticación de `gh` en el popup.
 * Mientras no termina la primera revisión (`undefined`), muestra «Revisando…».
 */
export function textoEstadoGh(ghAutenticado: boolean | undefined, servidorOk: boolean): string {
  if (!servidorOk) return '—';
  if (ghAutenticado === true) return 'Autenticado ✓';
  if (ghAutenticado === false) return 'No autenticado';
  return 'Revisando…';
}

export interface RespuestaReportar {
  ok: boolean;
  reporteId: string;
  carpetaLocal: string;
  issueUrl?: string;
  issueNumero?: number;
  assetsSubidos?: string[];
  advertencia?: string;
}

export type MensajeExtension =
  | { tipo: 'PING_ESTADO'; url: string }
  | { tipo: 'TELEMETRIA'; evento: EventoTelemetria }
  | { tipo: 'OBTENER_TELEMETRIA'; desdeMs?: number }
  | { tipo: 'ACTIVAR_TESTIGO' }
  | { tipo: 'DETENER_TESTIGO' }
  | { tipo: 'ESTADO_TESTIGO' }
  | { tipo: 'CAPTURA_FRIA' }
  | { tipo: 'RESCATAR_REPLAY' }
  | { tipo: 'CONCATENAR_REPLAY'; segmentos: SegmentoReplay[]; inicioSeg?: number; finSeg?: number }
  | { tipo: 'INICIAR_GRABACION_VOZ' }
  | { tipo: 'DETENER_GRABACION_VOZ' }
  | { tipo: 'ENVIAR_REPORTE'; payload: unknown }
  | { tipo: 'COMANDO_QA'; modo: ModoDeQa }
  | { tipo: 'OBTENER_ESTADO_POPUP' }
  | { tipo: 'ACTIVAR_TESTIGO_TAB'; tabId: number }
  | { tipo: 'DETENER_TESTIGO_TAB' }
  | { tipo: 'DISPARAR_MODO_TAB'; tabId: number; modo: ModoDeQa };

export type MensajeHaciaOffscreen =
  | { destino: 'offscreen'; tipo: 'INICIAR_BUFFER'; streamId: string }
  | { destino: 'offscreen'; tipo: 'DETENER_BUFFER' }
  | { destino: 'offscreen'; tipo: 'ESTADO_BUFFER' }
  | { destino: 'offscreen'; tipo: 'RESCATAR_SEGMENTOS' }
  | { destino: 'offscreen'; tipo: 'INICIAR_VOZ'; streamId: string }
  | { destino: 'offscreen'; tipo: 'DETENER_VOZ' };

import {
  redactarCabeceras,
  type EventoTelemetria,
  type InfoProyecto,
  type RespuestaReportar,
  type SolicitudReportar,
} from '@mesa-qa/shared';

export function generarIdReporte(): string {
  const ahora = new Date();
  const y = ahora.getUTCFullYear();
  const m = String(ahora.getUTCMonth() + 1).padStart(2, '0');
  const d = String(ahora.getUTCDate()).padStart(2, '0');
  const rand = Math.random().toString(36).slice(2, 8);
  return `qa-${y}${m}${d}-${rand}`;
}

export function mostrarToast(
  shadow: ShadowRoot,
  mensaje: string,
  opciones: { error?: boolean; enlace?: { texto: string; href: string }; duracionMs?: number } = {},
): void {
  const previo = shadow.querySelector('.toast');
  previo?.remove();

  const el = document.createElement('div');
  el.className = `toast${opciones.error ? ' error' : ''}`;
  const span = document.createElement('span');
  span.textContent = mensaje;
  el.appendChild(span);

  if (opciones.enlace) {
    el.appendChild(document.createTextNode(' '));
    const a = document.createElement('a');
    a.href = opciones.enlace.href;
    a.target = '_blank';
    a.rel = 'noreferrer';
    a.textContent = opciones.enlace.texto;
    el.appendChild(a);
  }

  shadow.appendChild(el);
  window.setTimeout(() => {
    el.remove();
  }, opciones.duracionMs ?? 6000);
}

export function extraerContextoDeTelemetria(
  telemetria: readonly EventoTelemetria[],
  proyecto?: InfoProyecto,
): Record<string, string> {
  const permitidas = proyecto?.cabecerasContexto ?? [];
  const salida: Record<string, string> = {};
  for (let i = telemetria.length - 1; i >= 0; i--) {
    const ev = telemetria[i];
    if (ev?.tipo === 'red') {
      const lim = redactarCabeceras(ev.cabecerasContexto, permitidas);
      for (const [k, v] of Object.entries(lim)) {
        if (!(k in salida) && v !== '[REDACTADO]') salida[k] = v;
      }
    }
  }
  return salida;
}

export async function enviarReporteAlServidor(
  payload: SolicitudReportar,
): Promise<RespuestaReportar & { error?: string }> {
  return (await chrome.runtime.sendMessage({
    tipo: 'ENVIAR_REPORTE',
    payload,
  })) as RespuestaReportar & { error?: string };
}

export function crearElemento<K extends keyof HTMLElementTagNameMap>(
  tag: K,
  clase?: string,
  texto?: string,
): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  if (clase) el.className = clase;
  if (texto !== undefined) el.textContent = texto;
  return el;
}

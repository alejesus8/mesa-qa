import {
  URL_SERVIDOR_POR_DEFECTO,
  type EventoTelemetria,
  type InfoProyecto,
  type ManifiestoProyectoDev,
  type MensajeExtension,
  type ModoDeQa,
  type RespuestaReportar,
  type SegmentoReplay,
} from '@mesa-qa/shared';

const VENTANA_TELEMETRIA_MS = 60_000;
const telemetriaPorTab = new Map<number, EventoTelemetria[]>();
let tabTestigoId: number | null = null;
let testigoActivo = false;

interface BackendResuelto {
  servidorOk: boolean;
  endpointBase: string;
  fuente: 'paquete-dev' | 'servidor-global' | 'desconectado';
  proyecto?: InfoProyecto;
  ghAutenticado?: boolean;
  transcripcionDisponible?: string;
}

function agregarTelemetria(tabId: number, evento: EventoTelemetria): void {
  const ahora = Date.now();
  const lista = telemetriaPorTab.get(tabId) ?? [];
  lista.push(evento);
  const filtrada = lista.filter((e) => ahora - e.tMs <= VENTANA_TELEMETRIA_MS);
  if (filtrada.length > 250) filtrada.splice(0, filtrada.length - 250);
  telemetriaPorTab.set(tabId, filtrada);
}

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (changeInfo.status === 'loading' && tab.url) {
    agregarTelemetria(tabId, { tipo: 'recarga', tMs: Date.now(), url: tab.url });
  } else if (changeInfo.url) {
    agregarTelemetria(tabId, { tipo: 'navegacion', tMs: Date.now(), url: changeInfo.url });
  }
});

chrome.tabs.onRemoved.addListener((tabId) => {
  telemetriaPorTab.delete(tabId);
  if (tabTestigoId === tabId) {
    testigoActivo = false;
    tabTestigoId = null;
    void chrome.runtime.sendMessage({ destino: 'offscreen', tipo: 'DETENER_BUFFER' }).catch(() => undefined);
  }
});

async function asegurarOffscreen(): Promise<void> {
  const contextos = await chrome.runtime.getContexts({
    contextTypes: [chrome.runtime.ContextType.OFFSCREEN_DOCUMENT],
  });
  if (contextos.length > 0) return;
  await chrome.offscreen.createDocument({
    url: 'offscreen.html',
    reasons: [chrome.offscreen.Reason.USER_MEDIA],
    justification: 'Buffer circular de 30 s y grabación de voz+pantalla para QA local.',
  });
}

async function obtenerStreamId(tabId: number): Promise<string> {
  return new Promise((resolve, reject) => {
    chrome.tabCapture.getMediaStreamId({ targetTabId: tabId }, (streamId) => {
      if (chrome.runtime.lastError || !streamId) {
        reject(new Error(chrome.runtime.lastError?.message ?? 'No se pudo obtener streamId de la pestaña.'));
        return;
      }
      resolve(streamId);
    });
  });
}

async function headersExtension(extra: Record<string, string> = {}): Promise<Record<string, string>> {
  const headers: Record<string, string> = {
    'x-mesa-qa-cliente': 'extension',
    ...extra,
  };
  try {
    const stored = (await chrome.storage.local.get('mesaQaToken')) as { mesaQaToken?: string };
    const token = stored.mesaQaToken?.trim();
    if (token) headers['x-mesa-qa-token'] = token;
  } catch {
    // Sin token configurado en storage.local.
  }
  return headers;
}

/**
 * 1) Intenta autodescubrir el paquete dev en `<origin>/.well-known/mesa-qa.json`.
 * 2) Si no existe, cae automáticamente al servidor global `http://127.0.0.1:4747`.
 */
async function resolverBackend(urlCruda: string): Promise<BackendResuelto> {
  let origen: string | undefined;
  try {
    const u = new URL(urlCruda);
    if (u.protocol === 'http:' || u.protocol === 'https:') origen = u.origin;
  } catch {
    origen = undefined;
  }

  const headers = await headersExtension();

  if (origen) {
    try {
      const resp = await fetch(`${origen}/.well-known/mesa-qa.json`, {
        headers,
        signal: AbortSignal.timeout(700),
      });
      if (resp.ok) {
        const man = (await resp.json()) as ManifiestoProyectoDev;
        if (man?.endpointBase && man?.proyecto?.id) {
          return {
            servidorOk: true,
            endpointBase: `${origen}${man.endpointBase}`,
            fuente: 'paquete-dev',
            proyecto: man.proyecto,
            ghAutenticado: man.ghAutenticado,
            transcripcionDisponible: man.transcripcionDisponible,
          };
        }
      }
    } catch {
      // Sin paquete dev instalado: usar servidor global.
    }
  }

  try {
    const [respProy, respSalud] = await Promise.all([
      fetch(`${URL_SERVIDOR_POR_DEFECTO}/proyecto?url=${encodeURIComponent(urlCruda)}`, {
        headers,
        signal: AbortSignal.timeout(2000),
      }),
      fetch(`${URL_SERVIDOR_POR_DEFECTO}/salud`, {
        headers,
        signal: AbortSignal.timeout(2000),
      }),
    ]);
    if (!respProy.ok) {
      return { servidorOk: false, endpointBase: URL_SERVIDOR_POR_DEFECTO, fuente: 'desconectado' };
    }
    const proyecto = (await respProy.json()) as InfoProyecto;
    const salud = respSalud.ok
      ? ((await respSalud.json()) as { gh?: boolean; transcripcion?: string })
      : {};
    return {
      servidorOk: true,
      endpointBase: URL_SERVIDOR_POR_DEFECTO,
      fuente: 'servidor-global',
      proyecto,
      ghAutenticado: salud.gh,
      transcripcionDisponible: salud.transcripcion,
    };
  } catch {
    return { servidorOk: false, endpointBase: URL_SERVIDOR_POR_DEFECTO, fuente: 'desconectado' };
  }
}

async function activarTestigo(tabId: number): Promise<{ ok: boolean; error?: string }> {
  try {
    await asegurarOffscreen();
    const streamId = await obtenerStreamId(tabId);
    const res = (await chrome.runtime.sendMessage({
      destino: 'offscreen',
      tipo: 'INICIAR_BUFFER',
      streamId,
    })) as { ok: boolean; error?: string };
    if (res?.ok) {
      testigoActivo = true;
      tabTestigoId = tabId;
      await chrome.storage.session.set({ testigoActivo: true, tabTestigoId: tabId });
      await chrome.tabs.sendMessage(tabId, { tipo: 'TESTIGO_ACTUALIZADO', activo: true }).catch(() => undefined);
    }
    return res;
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function detenerTestigo(): Promise<{ ok: boolean }> {
  const prev = tabTestigoId;
  testigoActivo = false;
  tabTestigoId = null;
  await chrome.storage.session.set({ testigoActivo: false, tabTestigoId: null });
  await chrome.runtime.sendMessage({ destino: 'offscreen', tipo: 'DETENER_BUFFER' }).catch(() => undefined);
  if (prev !== null) {
    await chrome.tabs.sendMessage(prev, { tipo: 'TESTIGO_ACTUALIZADO', activo: false }).catch(() => undefined);
  }
  return { ok: true };
}

async function capturarVisible(windowId: number): Promise<{ ok: boolean; dataUrl?: string; error?: string }> {
  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, { format: 'png' });
    return { ok: true, dataUrl };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

async function rescatarReplay(tabId: number, tabUrl: string): Promise<{
  ok: boolean;
  videoBase64?: string;
  inicioMs?: number;
  finMs?: number;
  telemetria?: EventoTelemetria[];
  error?: string;
}> {
  try {
    const resOff = (await chrome.runtime.sendMessage({
      destino: 'offscreen',
      tipo: 'RESCATAR_SEGMENTOS',
    })) as { ok: boolean; segmentos: SegmentoReplay[]; error?: string };
    if (!resOff?.ok || resOff.segmentos.length === 0) {
      return { ok: false, error: resOff?.error ?? 'Activa primero el botón Testigo 30 s en el ícono de MesaDeQa.' };
    }
    const backend = await resolverBackend(tabUrl);
    if (!backend.servidorOk) {
      return { ok: false, error: 'Ni el paquete dev ni el servidor global :4747 responden.' };
    }
    const headers = await headersExtension({ 'content-type': 'application/json' });
    const resp = await fetch(`${backend.endpointBase}/concatenar-replay`, {
      method: 'POST',
      headers,
      body: JSON.stringify({ segmentos: resOff.segmentos }),
    });
    const json = (await resp.json()) as { ok: boolean; videoBase64?: string; error?: string };
    if (!resp.ok || !json.ok || !json.videoBase64) {
      return { ok: false, error: json.error ?? 'Error concatenando replay.' };
    }
    const inicioMs = resOff.segmentos[0]?.inicioMs ?? Date.now() - 30_000;
    const finMs = resOff.segmentos[resOff.segmentos.length - 1]?.finMs ?? Date.now();
    const telemetria = (telemetriaPorTab.get(tabId) ?? []).filter((e) => e.tMs >= inicioMs - 1500);
    return { ok: true, videoBase64: json.videoBase64, inicioMs, finMs, telemetria };
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) };
  }
}

const MAPA_COMANDOS: Record<string, ModoDeQa> = {
  'disparo-en-frio': 'frio',
  'rescatar-replay': 'replay',
  'maqueta-en-vivo': 'maqueta',
  'senalar-y-hablar': 'voz',
};

chrome.commands.onCommand.addListener(async (comando) => {
  const modo = MAPA_COMANDOS[comando];
  if (!modo) return;
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  await chrome.tabs.sendMessage(tab.id, { tipo: 'COMANDO_QA', modo }).catch(() => undefined);
});

chrome.runtime.onMessage.addListener((msg: MensajeExtension, sender, sendResponse) => {
  const tabId = sender.tab?.id;
  const windowId = sender.tab?.windowId;

  if (msg.tipo === 'TELEMETRIA' && tabId !== undefined) {
    agregarTelemetria(tabId, msg.evento);
    sendResponse({ ok: true });
    return false;
  }

  if (msg.tipo === 'OBTENER_TELEMETRIA' && tabId !== undefined) {
    const lista = telemetriaPorTab.get(tabId) ?? [];
    const filtrada = msg.desdeMs ? lista.filter((e) => e.tMs >= (msg.desdeMs ?? 0)) : lista;
    sendResponse({ ok: true, eventos: filtrada });
    return false;
  }

  if (msg.tipo === 'PING_ESTADO') {
    resolverBackend(msg.url).then((backend) => {
      sendResponse({ ...backend, testigoActivo: testigoActivo && tabTestigoId === tabId });
    });
    return true;
  }

  if (msg.tipo === 'OBTENER_ESTADO_POPUP') {
    chrome.tabs.query({ active: true, currentWindow: true }).then(async ([tab]) => {
      const url = tab?.url ?? '';
      const backend = await resolverBackend(url);
      sendResponse({
        ...backend,
        tabId: tab?.id,
        url,
        testigoActivo: testigoActivo && tab?.id !== undefined && tabTestigoId === tab.id,
      });
    });
    return true;
  }

  if (msg.tipo === 'ACTIVAR_TESTIGO_TAB') {
    activarTestigo(msg.tabId).then(sendResponse);
    return true;
  }

  if (msg.tipo === 'DETENER_TESTIGO_TAB') {
    detenerTestigo().then(sendResponse);
    return true;
  }

  if (msg.tipo === 'DISPARAR_MODO_TAB') {
    chrome.tabs
      .sendMessage(msg.tabId, { tipo: 'COMANDO_QA', modo: msg.modo })
      .then(() => sendResponse({ ok: true }))
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.tipo === 'ESTADO_TESTIGO') {
    sendResponse({ ok: true, activo: testigoActivo && tabTestigoId === tabId });
    return false;
  }

  if (msg.tipo === 'ACTIVAR_TESTIGO' && tabId !== undefined) {
    activarTestigo(tabId).then(sendResponse);
    return true;
  }

  if (msg.tipo === 'DETENER_TESTIGO') {
    detenerTestigo().then(sendResponse);
    return true;
  }

  if (msg.tipo === 'CAPTURA_FRIA' && tabId !== undefined && windowId !== undefined) {
    capturarVisible(windowId).then((cap) => {
      sendResponse({
        ...cap,
        telemetria: telemetriaPorTab.get(tabId) ?? [],
      });
    });
    return true;
  }

  if (msg.tipo === 'RESCATAR_REPLAY' && tabId !== undefined) {
    rescatarReplay(tabId, sender.tab?.url ?? '').then(sendResponse);
    return true;
  }

  if (msg.tipo === 'INICIAR_GRABACION_VOZ' && tabId !== undefined) {
    (async () => {
      try {
        await asegurarOffscreen();
        const streamId = await obtenerStreamId(tabId);
        const res = (await chrome.runtime.sendMessage({
          destino: 'offscreen',
          tipo: 'INICIAR_VOZ',
          streamId,
        })) as { ok: boolean; faltaMicrofono?: boolean; error?: string };
        if (res?.faltaMicrofono) {
          await chrome.tabs.create({ url: chrome.runtime.getURL('permisos.html') });
        }
        sendResponse(res);
      } catch (err) {
        sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) });
      }
    })();
    return true;
  }

  if (msg.tipo === 'DETENER_GRABACION_VOZ') {
    chrome.runtime
      .sendMessage({ destino: 'offscreen', tipo: 'DETENER_VOZ' })
      .then(sendResponse)
      .catch((err) => sendResponse({ ok: false, error: String(err) }));
    return true;
  }

  if (msg.tipo === 'OBTENER_ESTADO_TRANSCRIPCION') {
    resolverBackend(msg.url)
      .then(async (backend) => {
        if (!backend.servidorOk) {
          sendResponse({ ok: false, error: 'Servidor desconectado.' });
          return;
        }
        const headers = await headersExtension();
        const resp = await fetch(
          `${backend.endpointBase}/transcripcion/estado?url=${encodeURIComponent(msg.url)}`,
          { headers, signal: AbortSignal.timeout(3000) },
        );
        const data = await resp.json();
        sendResponse(resp.ok ? { ok: true, ...data } : { ok: false, error: data.error ?? `HTTP ${resp.status}` });
      })
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (msg.tipo === 'ACTUALIZAR_TRANSCRIPCION_PROYECTO') {
    resolverBackend(msg.url)
      .then(async (backend) => {
        if (!backend.servidorOk) {
          sendResponse({ ok: false, error: 'Servidor desconectado.' });
          return;
        }
        const headers = await headersExtension({ 'content-type': 'application/json' });
        const resp = await fetch(`${backend.endpointBase}/proyecto/transcripcion`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            proyectoId: msg.proyectoId,
            url: msg.url,
            transcripcion: msg.transcripcion,
            ...(msg.modeloWhisper ? { modeloWhisper: msg.modeloWhisper } : {}),
          }),
        });
        const data = await resp.json();
        sendResponse(resp.ok ? data : { ok: false, error: data.error ?? `HTTP ${resp.status}` });
      })
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (msg.tipo === 'DESCARGAR_WHISPER') {
    resolverBackend(msg.url)
      .then(async (backend) => {
        if (!backend.servidorOk) {
          sendResponse({ ok: false, error: 'Servidor desconectado.' });
          return;
        }
        const headers = await headersExtension({ 'content-type': 'application/json' });
        const resp = await fetch(`${backend.endpointBase}/transcripcion/descargar`, {
          method: 'POST',
          headers,
          body: JSON.stringify({ modelo: msg.modelo }),
        });
        const data = await resp.json();
        sendResponse(resp.ok ? data : { ok: false, error: data.error ?? `HTTP ${resp.status}` });
      })
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (msg.tipo === 'TRANSCRIBIR_VOZ') {
    const tabUrl = msg.url || sender.tab?.url || '';
    resolverBackend(tabUrl)
      .then(async (backend) => {
        if (!backend.servidorOk) {
          sendResponse({ ok: false, error: 'Servidor desconectado.' });
          return;
        }
        const headers = await headersExtension({ 'content-type': 'application/json' });
        const resp = await fetch(`${backend.endpointBase}/transcribir`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            videoBase64: msg.videoBase64,
            url: tabUrl,
            senalesDeVoz: msg.senalesDeVoz ?? [],
            inicioGrabacionMs: msg.inicioGrabacionMs,
          }),
          signal: AbortSignal.timeout(120_000),
        });
        const data = await resp.json();
        sendResponse(resp.ok ? data : { ok: false, error: data.error ?? `HTTP ${resp.status}` });
      })
      .catch((err) => sendResponse({ ok: false, error: err instanceof Error ? err.message : String(err) }));
    return true;
  }

  if (msg.tipo === 'ENVIAR_REPORTE') {
    const tabUrl = sender.tab?.url ?? '';
    resolverBackend(tabUrl)
      .then(async (backend) => {
        if (!backend.servidorOk) {
          sendResponse({
            ok: false,
            error: `No responde ni el paquete dev ni el servidor global en ${URL_SERVIDOR_POR_DEFECTO}.`,
          });
          return;
        }
        const headers = await headersExtension({ 'content-type': 'application/json' });
        const resp = await fetch(`${backend.endpointBase}/reportar`, {
          method: 'POST',
          headers,
          body: JSON.stringify(msg.payload),
        });
        const data = (await resp.json()) as RespuestaReportar & { error?: string };
        sendResponse(resp.ok ? data : { ok: false, error: data.error ?? `HTTP ${resp.status}` });
      })
      .catch((err) => {
        sendResponse({
          ok: false,
          error: `Error enviando reporte: ${err instanceof Error ? err.message : String(err)}`,
        });
      });
    return true;
  }

  return false;
});

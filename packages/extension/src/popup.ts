import {
  textoEstadoGh,
  type EstadoTranscripcionServidor,
  type InfoProyecto,
  type ModeloWhisperLocal,
  type ModoDeQa,
  type PoliticaTranscripcion,
} from '@mesa-qa/shared';

interface EstadoPopup {
  servidorOk: boolean;
  fuente: 'paquete-dev' | 'servidor-global' | 'desconectado';
  endpointBase: string;
  proyecto?: InfoProyecto;
  ghAutenticado?: boolean;
  transcripcionDisponible?: string;
  tabId?: number;
  url?: string;
  testigoActivo?: boolean;
}

const badge = document.getElementById('badge') as HTMLElement;
const elProyecto = document.getElementById('proyecto') as HTMLElement;
const elFuente = document.getElementById('fuente') as HTMLElement;
const elDestino = document.getElementById('destino') as HTMLElement;
const elGh = document.getElementById('gh') as HTMLElement;
const selTrans = document.getElementById('sel-trans') as HTMLSelectElement;
const wrapModelo = document.getElementById('wrap-modelo') as HTMLElement;
const selModelo = document.getElementById('sel-modelo') as HTMLSelectElement;
const elEstadoTrans = document.getElementById('estado-trans') as HTMLElement;
const btnDescargarWhisper = document.getElementById('btn-descargar-whisper') as HTMLButtonElement;
const btnTestigo = document.getElementById('btn-testigo') as HTMLButtonElement;
const aviso = document.getElementById('aviso') as HTMLElement;

let estadoActual: EstadoPopup | null = null;
let estadoTransActual: EstadoTranscripcionServidor | null = null;
let timerPoll: number | null = null;

function detenerPoll(): void {
  if (timerPoll !== null) {
    window.clearTimeout(timerPoll);
    timerPoll = null;
  }
}

function renderEstadoTranscripcion(est: EstadoTranscripcionServidor | null): void {
  estadoTransActual = est;
  const politica: PoliticaTranscripcion = estadoActual?.proyecto?.transcripcion ?? 'local';
  selTrans.value = politica;
  selTrans.disabled = !estadoActual?.servidorOk || !estadoActual?.proyecto?.id || estadoActual.proyecto.id === 'sin-proyecto';

  if (!estadoActual?.servidorOk || !est) {
    wrapModelo.style.display = 'none';
    btnDescargarWhisper.style.display = 'none';
    elEstadoTrans.className = '';
    elEstadoTrans.textContent = '—';
    return;
  }

  selModelo.value = est.modelo;
  wrapModelo.style.display = politica === 'local' ? 'flex' : 'none';
  btnDescargarWhisper.style.display = 'none';

  if (politica === 'local') {
    if (est.llavesDetectadas.whisperBin) {
      elEstadoTrans.className = 'ok';
      elEstadoTrans.textContent = 'Whisper externo local activo ✓ (MESA_QA_WHISPER_BIN)';
    } else if (est.descargando) {
      elEstadoTrans.className = '';
      elEstadoTrans.textContent = `Descargando Whisper "${est.modelo}"… ${est.progreso ?? 0}%`;
      btnDescargarWhisper.style.display = 'block';
      btnDescargarWhisper.disabled = true;
      btnDescargarWhisper.textContent = `Descargando… ${est.progreso ?? 0}%`;
      detenerPoll();
      timerPoll = window.setTimeout(() => void refrescarEstadoTrans(), 800);
    } else if (est.whisperListo) {
      elEstadoTrans.className = 'ok';
      elEstadoTrans.textContent = `Whisper "${est.modelo}" listo en tu PC ✓ (100 % privado)`;
    } else {
      elEstadoTrans.className = 'aviso';
      elEstadoTrans.textContent = est.errorDescarga
        ? `Error descargando Whisper: ${est.errorDescarga}`
        : `Falta descargar Whisper "${est.modelo}" (una sola vez).`;
      btnDescargarWhisper.style.display = 'block';
      btnDescargarWhisper.disabled = false;
      btnDescargarWhisper.textContent = `Descargar Whisper ${est.modelo}`;
    }
    return;
  }

  if (politica === 'navegador') {
    elEstadoTrans.className = 'aviso';
    elEstadoTrans.textContent = 'Aviso: Chrome envía tu voz a Google para subtítulos en vivo.';
    return;
  }

  if (politica === 'externa') {
    const llaves = [
      est.llavesDetectadas.groq ? 'Groq' : '',
      est.llavesDetectadas.gemini ? 'Gemini' : '',
      est.llavesDetectadas.openai ? 'OpenAI' : '',
    ].filter(Boolean);
    elEstadoTrans.className = 'aviso';
    elEstadoTrans.textContent =
      llaves.length > 0
        ? `API activas: ${llaves.join(', ')} (+ Chrome/Google).`
        : 'Sin API keys en el entorno (usará Chrome/Google en vivo).';
    return;
  }

  elEstadoTrans.className = '';
  elEstadoTrans.textContent = 'No se transcribirá la voz (solo video y señales).';
}

function render(estado: EstadoPopup): void {
  estadoActual = estado;
  if (estado.servidorOk) {
    badge.className = 'estado ok';
    badge.textContent = estado.fuente === 'paquete-dev' ? 'Paquete dev' : 'Servidor :4747';
  } else {
    badge.className = 'estado err';
    badge.textContent = 'Desconectado';
  }

  elProyecto.textContent = estado.proyecto?.nombre ?? 'Sin proyecto';
  elFuente.textContent =
    estado.fuente === 'paquete-dev'
      ? '/.well-known/mesa-qa.json'
      : estado.fuente === 'servidor-global'
        ? 'Global (127.0.0.1:4747)'
        : 'Corre: pnpm dev o mesa-qa serve';

  if (estado.proyecto?.destinoTipo === 'github' && estado.proyecto.repo) {
    elDestino.textContent = `${estado.proyecto.repo}${estado.proyecto.columna ? ` › ${estado.proyecto.columna}` : ''}`;
  } else if (estado.servidorOk) {
    elDestino.textContent = 'Solo carpeta local';
  } else {
    elDestino.textContent = '—';
  }

  elGh.textContent = textoEstadoGh(estado.ghAutenticado, estado.servidorOk);
  renderEstadoTranscripcion(estadoTransActual);

  btnTestigo.disabled = estado.tabId === undefined;
  if (estado.testigoActivo) {
    btnTestigo.className = 'btn peligro';
    btnTestigo.textContent = '⏹ Detener Testigo 30 s';
  } else {
    btnTestigo.className = 'btn primario';
    btnTestigo.textContent = 'Activar Testigo 30 s (inmune a F5)';
  }
}

async function refrescarEstadoTrans(): Promise<void> {
  if (!estadoActual?.servidorOk || !estadoActual.url) return;
  const est = (await chrome.runtime.sendMessage({
    tipo: 'OBTENER_ESTADO_TRANSCRIPCION',
    url: estadoActual.url,
  })) as { ok?: boolean } & Partial<EstadoTranscripcionServidor>;
  if (est && est.modelo) {
    renderEstadoTranscripcion(est as EstadoTranscripcionServidor);
  }
}

async function cargar(): Promise<void> {
  const res = (await chrome.runtime.sendMessage({ tipo: 'OBTENER_ESTADO_POPUP' })) as EstadoPopup;
  render(res);
  if (res.servidorOk) {
    await refrescarEstadoTrans();
  }
}

async function guardarPolitica(
  transcripcion: PoliticaTranscripcion,
  modeloWhisper?: ModeloWhisperLocal,
): Promise<void> {
  if (!estadoActual?.url || !estadoActual.proyecto?.id) return;
  aviso.textContent = '';
  const res = (await chrome.runtime.sendMessage({
    tipo: 'ACTUALIZAR_TRANSCRIPCION_PROYECTO',
    url: estadoActual.url,
    proyectoId: estadoActual.proyecto.id,
    transcripcion,
    ...(modeloWhisper ? { modeloWhisper } : {}),
  })) as {
    ok: boolean;
    proyecto?: InfoProyecto;
    estadoTranscripcion?: EstadoTranscripcionServidor;
    error?: string;
  };
  if (!res?.ok) {
    aviso.textContent = res?.error ?? 'No se pudo guardar la política de transcripción.';
    return;
  }
  if (res.proyecto) {
    estadoActual.proyecto = res.proyecto;
  }
  renderEstadoTranscripcion(res.estadoTranscripcion ?? estadoTransActual);
}

selTrans.addEventListener('change', () => {
  void guardarPolitica(selTrans.value as PoliticaTranscripcion);
});

selModelo.addEventListener('change', () => {
  void guardarPolitica('local', selModelo.value as ModeloWhisperLocal);
});

btnDescargarWhisper.addEventListener('click', async () => {
  if (!estadoActual?.url) return;
  aviso.textContent = '';
  btnDescargarWhisper.disabled = true;
  btnDescargarWhisper.textContent = 'Iniciando descarga…';
  const modelo = selModelo.value as ModeloWhisperLocal;
  const res = (await chrome.runtime.sendMessage({
    tipo: 'DESCARGAR_WHISPER',
    url: estadoActual.url,
    modelo,
  })) as { ok: boolean; estado?: EstadoTranscripcionServidor; error?: string };
  if (!res?.ok) {
    aviso.textContent = res?.error ?? 'No se pudo iniciar la descarga de Whisper.';
    btnDescargarWhisper.disabled = false;
    return;
  }
  if (res.estado) {
    renderEstadoTranscripcion({ ...res.estado, descargando: true, progreso: res.estado.progreso ?? 0 });
  }
  detenerPoll();
  timerPoll = window.setTimeout(() => void refrescarEstadoTrans(), 800);
});

btnTestigo.addEventListener('click', async () => {
  if (!estadoActual?.tabId) return;
  aviso.textContent = '';
  if (estadoActual.testigoActivo) {
    await chrome.runtime.sendMessage({ tipo: 'DETENER_TESTIGO_TAB' });
  } else {
    const res = (await chrome.runtime.sendMessage({
      tipo: 'ACTIVAR_TESTIGO_TAB',
      tabId: estadoActual.tabId,
    })) as { ok: boolean; error?: string };
    if (!res?.ok) {
      aviso.textContent = res?.error ?? 'No se pudo activar el Testigo 30 s.';
      return;
    }
  }
  await cargar();
});

for (const [id, modo] of [
  ['btn-frio', 'frio'],
  ['btn-replay', 'replay'],
  ['btn-maqueta', 'maqueta'],
  ['btn-voz', 'voz'],
] as Array<[string, ModoDeQa]>) {
  document.getElementById(id)?.addEventListener('click', async () => {
    if (!estadoActual?.tabId) return;
    await chrome.runtime.sendMessage({ tipo: 'DISPARAR_MODO_TAB', tabId: estadoActual.tabId, modo });
    window.close();
  });
}

document.getElementById('link-mic')?.addEventListener('click', (ev) => {
  ev.preventDefault();
  void chrome.tabs.create({ url: chrome.runtime.getURL('permisos.html') });
});

window.addEventListener('unload', detenerPoll);
void cargar();

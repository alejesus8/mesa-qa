import type { InfoProyecto, ModoDeQa } from '@mesa-qa/shared';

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
const elTrans = document.getElementById('trans') as HTMLElement;
const btnTestigo = document.getElementById('btn-testigo') as HTMLButtonElement;
const aviso = document.getElementById('aviso') as HTMLElement;

let estadoActual: EstadoPopup | null = null;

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
        : 'Corre: pnpm servir';

  if (estado.proyecto?.destinoTipo === 'github' && estado.proyecto.repo) {
    elDestino.textContent = `${estado.proyecto.repo}${estado.proyecto.columna ? ` › ${estado.proyecto.columna}` : ''}`;
  } else if (estado.servidorOk) {
    elDestino.textContent = 'Solo carpeta local';
  } else {
    elDestino.textContent = '—';
  }

  elGh.textContent = estado.ghAutenticado ? 'Autenticado ✓' : estado.servidorOk ? 'No autenticado' : '—';
  elTrans.textContent = estado.transcripcionDisponible ?? '—';

  btnTestigo.disabled = estado.tabId === undefined;
  if (estado.testigoActivo) {
    btnTestigo.className = 'btn peligro';
    btnTestigo.textContent = '⏹ Detener Testigo 30 s';
  } else {
    btnTestigo.className = 'btn primario';
    btnTestigo.textContent = 'Activar Testigo 30 s (inmune a F5)';
  }
}

async function cargar(): Promise<void> {
  const res = (await chrome.runtime.sendMessage({ tipo: 'OBTENER_ESTADO_POPUP' })) as EstadoPopup;
  render(res);
}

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

void cargar();

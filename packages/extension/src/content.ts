import type { EventoTelemetria, InfoProyecto, ModoDeQa } from '@mesa-qa/shared';
import { elementoBajoPunto, extraerRadiografia, ID_HOST_MESA_QA, pilaBajoPunto } from './inspector-dom.js';
import { abrirEditorReplay } from './ui/editor-replay.js';
import { ESTILOS_SHADOW } from './ui/estilos.js';
import { abrirLienzoAnotacion } from './ui/lienzo-anotacion.js';
import { abrirMaquetaEnVivo } from './ui/maqueta-en-vivo.js';
import { iniciarSenalarYHablar, type SesionVozActiva } from './ui/senalar-y-hablar.js';
import { crearElemento, mostrarToast } from './ui/utilidades.js';

(() => {
  if (document.getElementById(ID_HOST_MESA_QA)) return;

  const host = document.createElement('div');
  host.id = ID_HOST_MESA_QA;
  const shadow = host.attachShadow({ mode: 'open' });
  const style = document.createElement('style');
  style.textContent = ESTILOS_SHADOW;
  shadow.appendChild(style);
  document.documentElement.appendChild(host);

  let ultimoMouseX = window.innerWidth / 2;
  let ultimoMouseY = window.innerHeight / 2;
  let proyectoActual: InfoProyecto | undefined;
  let fuenteActual: 'paquete-dev' | 'servidor-global' | 'desconectado' = 'desconectado';
  let servidorOk = false;
  let testigoActivo = false;
  let modalAbierto = false;
  let sesionVoz: SesionVozActiva | null = null;

  document.addEventListener(
    'pointermove',
    (ev) => {
      ultimoMouseX = ev.clientX;
      ultimoMouseY = ev.clientY;
    },
    { passive: true, capture: true },
  );

  // Registrar clics del usuario para el timeline del Replay 30 s.
  document.addEventListener(
    'click',
    (ev) => {
      if (modalAbierto) return;
      const target = ev.target instanceof Element ? ev.target : null;
      if (!target || target.id === ID_HOST_MESA_QA || target.closest(`#${ID_HOST_MESA_QA}`)) return;
      void chrome.runtime
        .sendMessage({
          tipo: 'TELEMETRIA',
          evento: {
            tipo: 'clic',
            tMs: Date.now(),
            x: ev.clientX,
            y: ev.clientY,
            elemento: extraerRadiografia(target),
          } satisfies EventoTelemetria,
        })
        .catch(() => undefined);
    },
    true,
  );

  // Reenviar telemetría de `injector-red.js` (MAIN world) al Service Worker.
  window.addEventListener('message', (ev) => {
    if (ev.source !== window) return;
    const data = ev.data as { canal?: string; evento?: EventoTelemetria } | null;
    if (data?.canal !== 'mesa-qa-telemetria' || !data.evento) return;
    void chrome.runtime.sendMessage({ tipo: 'TELEMETRIA', evento: data.evento }).catch(() => undefined);
  });

  // Píldora flotante discreta
  const pildora = crearElemento('div', 'pildora');
  const punto = crearElemento('span', 'punto');
  const etiqueta = crearElemento('span', 'etiqueta-proyecto', 'QA');
  etiqueta.title = 'Arrastra para mover la barra de MesaDeQa';

  const btnFrio = crearElemento('button', 'btn-pildora', '📷 Frío');
  btnFrio.title = 'Disparo en Frío (Alt+C): captura :hover y menús sin mover el mouse';

  const btnReplay = crearElemento('button', 'btn-pildora', '⏪ 30s');
  btnReplay.title = 'Rescatar últimos 30 s (Alt+R). Primero activa el ícono de MesaDeQa en la barra del navegador.';

  const btnMaqueta = crearElemento('button', 'btn-pildora', '🧩 Maqueta');
  btnMaqueta.title = 'Maqueta en Vivo (Alt+M): arrastrar y reordenar elementos sobre clon congelado';

  const btnVoz = crearElemento('button', 'btn-pildora', '🎙 Voz');
  btnVoz.title = 'Señalar y Hablar (Alt+V): video + micrófono + trazos láser';

  pildora.append(punto, etiqueta, btnFrio, btnReplay, btnMaqueta, btnVoz);
  shadow.appendChild(pildora);

  function actualizarUiEstado(): void {
    punto.className = `punto${testigoActivo ? ' rec' : servidorOk ? ' ok' : ''}`;
    etiqueta.textContent = proyectoActual?.nombre && servidorOk ? proyectoActual.nombre : 'QA off';
    const dest =
      proyectoActual?.destinoTipo === 'github' && proyectoActual.repo
        ? `${proyectoActual.repo}${proyectoActual.columna ? ` › ${proyectoActual.columna}` : ''}`
        : 'local';
    etiqueta.title = servidorOk
      ? `${proyectoActual?.nombre ?? 'QA'} · ${fuenteActual} → ${dest} (arrastra para mover)`
      : 'Sin conexión a paquete dev ni servidor :4747 (arrastra para mover)';
    btnVoz.classList.toggle('activo', sesionVoz !== null);
    btnVoz.textContent = sesionVoz ? '⏹ Parar' : '🎙 Voz';
    btnReplay.title = testigoActivo
      ? 'Testigo activo (grabando últimos 30 s). Clic o Alt+R para rescatar.'
      : 'Abre el ícono de MesaDeQa en Chrome para activar el Testigo 30 s.';
  }

  async function refrescarEstado(): Promise<void> {
    try {
      const res = (await chrome.runtime.sendMessage({
        tipo: 'PING_ESTADO',
        url: window.location.href,
      })) as {
        servidorOk: boolean;
        fuente?: 'paquete-dev' | 'servidor-global' | 'desconectado';
        proyecto?: InfoProyecto;
        testigoActivo?: boolean;
      };
      servidorOk = Boolean(res?.servidorOk);
      fuenteActual = res?.fuente ?? 'desconectado';
      proyectoActual = res?.proyecto;
      testigoActivo = Boolean(res?.testigoActivo);
      actualizarUiEstado();
    } catch {
      servidorOk = false;
      fuenteActual = 'desconectado';
      proyectoActual = undefined;
      actualizarUiEstado();
    }
  }

  // Arrastre de la píldora
  let moviendoPildora = false;
  let dx = 0;
  let dy = 0;
  etiqueta.addEventListener('pointerdown', (ev) => {
    moviendoPildora = true;
    const r = pildora.getBoundingClientRect();
    dx = ev.clientX - r.left;
    dy = ev.clientY - r.top;
    etiqueta.setPointerCapture(ev.pointerId);
  });
  etiqueta.addEventListener('pointermove', (ev) => {
    if (!moviendoPildora) return;
    pildora.style.right = 'auto';
    pildora.style.bottom = 'auto';
    pildora.style.left = `${Math.max(8, Math.min(window.innerWidth - 100, ev.clientX - dx))}px`;
    pildora.style.top = `${Math.max(8, Math.min(window.innerHeight - 40, ev.clientY - dy))}px`;
  });
  etiqueta.addEventListener('pointerup', () => {
    moviendoPildora = false;
  });

  async function ejecutarModo(modo: ModoDeQa): Promise<void> {
    if (modo === 'voz') {
      if (sesionVoz) {
        const s = sesionVoz;
        sesionVoz = null;
        actualizarUiEstado();
        await s.detener();
        return;
      }
      if (modalAbierto) return;
      modalAbierto = true;
      // La política pudo cambiar en el popup hace menos de un ciclo de refresco.
      await refrescarEstado();
      const resTel = (await chrome.runtime.sendMessage({ tipo: 'OBTENER_TELEMETRIA' })) as {
        eventos?: EventoTelemetria[];
      };
      pildora.style.visibility = 'hidden';
      const iniciada = await iniciarSenalarYHablar({
        shadow,
        telemetria: resTel?.eventos ?? [],
        proyecto: proyectoActual,
        alTerminar: () => {
          modalAbierto = false;
          sesionVoz = null;
          pildora.style.visibility = '';
          actualizarUiEstado();
        },
      });
      if (iniciada) {
        sesionVoz = iniciada;
        pildora.style.visibility = '';
        actualizarUiEstado();
      } else {
        modalAbierto = false;
        pildora.style.visibility = '';
      }
      return;
    }

    if (modalAbierto || sesionVoz) return;

    if (modo === 'frio') {
      // SÍNCRONO en 0 ms antes de tocar foco o visibilidad:
      const px = ultimoMouseX;
      const py = ultimoMouseY;
      const elBajo = elementoBajoPunto(px, py);
      const elemento = elBajo ? extraerRadiografia(elBajo) : undefined;
      const pila = pilaBajoPunto(px, py);

      pildora.style.visibility = 'hidden';
      const cap = (await chrome.runtime.sendMessage({ tipo: 'CAPTURA_FRIA' })) as {
        ok: boolean;
        dataUrl?: string;
        telemetria?: EventoTelemetria[];
        error?: string;
      };
      pildora.style.visibility = '';
      if (!cap?.ok || !cap.dataUrl) {
        mostrarToast(shadow, cap?.error ?? 'No se pudo capturar la pestaña.', { error: true });
        return;
      }
      modalAbierto = true;
      abrirLienzoAnotacion({
        shadow,
        imagenDataUrl: cap.dataUrl,
        telemetria: cap.telemetria ?? [],
        proyecto: proyectoActual,
        modo: 'frio',
        pinInicial: { x: px, y: py, elemento, pila },
        alCerrar: () => {
          modalAbierto = false;
        },
      });
      return;
    }

    if (modo === 'replay') {
      mostrarToast(shadow, 'Rescatando los últimos 30 s...', { duracionMs: 2500 });
      const res = (await chrome.runtime.sendMessage({ tipo: 'RESCATAR_REPLAY' })) as {
        ok: boolean;
        videoBase64?: string;
        inicioMs?: number;
        finMs?: number;
        telemetria?: EventoTelemetria[];
        error?: string;
      };
      if (!res?.ok || !res.videoBase64) {
        mostrarToast(
          shadow,
          res?.error ?? 'Primero haz clic en el ícono de MesaDeQa en Chrome para activar el Testigo 30 s.',
          { error: true },
        );
        return;
      }
      modalAbierto = true;
      pildora.style.visibility = 'hidden';
      abrirEditorReplay({
        shadow,
        videoBase64: res.videoBase64,
        inicioMs: res.inicioMs ?? Date.now() - 30_000,
        finMs: res.finMs ?? Date.now(),
        telemetria: res.telemetria ?? [],
        proyecto: proyectoActual,
        alCerrar: () => {
          modalAbierto = false;
          pildora.style.visibility = '';
        },
      });
      return;
    }

    if (modo === 'maqueta') {
      pildora.style.visibility = 'hidden';
      const cap = (await chrome.runtime.sendMessage({ tipo: 'CAPTURA_FRIA' })) as {
        ok: boolean;
        dataUrl?: string;
        telemetria?: EventoTelemetria[];
        error?: string;
      };
      pildora.style.visibility = '';
      if (!cap?.ok || !cap.dataUrl) {
        mostrarToast(shadow, cap?.error ?? 'No se pudo tomar la foto Antes.', { error: true });
        return;
      }
      modalAbierto = true;
      abrirMaquetaEnVivo({
        shadow,
        antesPng: cap.dataUrl,
        telemetria: cap.telemetria ?? [],
        proyecto: proyectoActual,
        alCerrar: () => {
          modalAbierto = false;
        },
      });
    }
  }

  btnFrio.addEventListener('click', () => void ejecutarModo('frio'));
  btnReplay.addEventListener('click', () => void ejecutarModo('replay'));
  btnMaqueta.addEventListener('click', () => void ejecutarModo('maqueta'));
  btnVoz.addEventListener('click', () => void ejecutarModo('voz'));

  chrome.runtime.onMessage.addListener((msg: { tipo?: string; modo?: ModoDeQa; activo?: boolean; texto?: string }) => {
    if (msg?.tipo === 'COMANDO_QA' && msg.modo) {
      void ejecutarModo(msg.modo);
    } else if (msg?.tipo === 'TESTIGO_ACTUALIZADO') {
      testigoActivo = Boolean(msg.activo);
      actualizarUiEstado();
      mostrarToast(
        shadow,
        testigoActivo
          ? 'Testigo 30 s activado. Puedes recargar con F5 sin cortar el buffer.'
          : 'Testigo 30 s detenido.',
      );
    } else if (msg?.tipo === 'AVISO_QA' && msg.texto) {
      mostrarToast(shadow, msg.texto, { error: true });
    }
  });

  // Fallback local de atajos (si algún comando global de Chrome choca con otra extensión)
  document.addEventListener(
    'keydown',
    (ev) => {
      if (!ev.altKey || ev.ctrlKey || ev.metaKey || ev.shiftKey) return;
      const k = ev.key.toLowerCase();
      if (k === 'c') {
        ev.preventDefault();
        void ejecutarModo('frio');
      } else if (k === 'r') {
        ev.preventDefault();
        void ejecutarModo('replay');
      } else if (k === 'm') {
        ev.preventDefault();
        void ejecutarModo('maqueta');
      } else if (k === 'v') {
        ev.preventDefault();
        void ejecutarModo('voz');
      }
    },
    true,
  );

  void refrescarEstado();
  window.setInterval(() => void refrescarEstado(), 10_000);
})();

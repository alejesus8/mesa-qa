import {
  AVISO_BORRADO_VOZ_VISTA_PREVIA,
  debeUsarReconocimientoNavegador,
  mensajeAvisoPrivacidadVoz,
  type ElementoSenalado,
  type EventoTelemetria,
  type InfoProyecto,
  type MarcaDeVoz,
  type RectElemento,
} from '@mesa-qa/shared';
import {
  elementoBajoPunto,
  elementosEnArea,
  esElementoDeMesaQa,
  extraerRadiografia,
} from '../inspector-dom.js';
import {
  crearElemento,
  enviarReporteAlServidor,
  extraerContextoDeTelemetria,
  generarIdReporte,
  mostrarToast,
} from './utilidades.js';

type HerramientaVoz = 'punto' | 'area' | 'laser';

interface SpeechRecognitionLike {
  lang: string;
  continuous: boolean;
  interimResults: boolean;
  onresult: ((ev: { resultIndex: number; results: ArrayLike<{ isFinal: boolean; 0: { transcript: string } }> }) => void) | null;
  onend: (() => void) | null;
  start(): void;
  stop(): void;
}

export interface SesionVozActiva {
  detener: () => Promise<void>;
}

interface MarcaVisual {
  numero: number;
  tipo: 'punto' | 'area';
  x: number;
  y: number;
  area?: RectElemento;
}

export async function iniciarSenalarYHablar(opciones: {
  shadow: ShadowRoot;
  telemetria: EventoTelemetria[];
  proyecto?: InfoProyecto;
  alTerminar: () => void;
}): Promise<SesionVozActiva | null> {
  const { shadow, telemetria, proyecto } = opciones;
  const politicaTranscripcion = proyecto?.transcripcion ?? 'local';

  // Aviso explícito de privacidad antes de capturar micrófono o enviar audio fuera del PC.
  const confirmado = await confirmarPrivacidadVoz(shadow, politicaTranscripcion);
  if (!confirmado) {
    opciones.alTerminar();
    return null;
  }

  const inicio = (await chrome.runtime.sendMessage({ tipo: 'INICIAR_GRABACION_VOZ' })) as {
    ok: boolean;
    error?: string;
  };
  if (!inicio?.ok) {
    mostrarToast(shadow, inicio?.error ?? 'No se pudo iniciar Señalar y Hablar.', { error: true });
    return null;
  }

  let activo = true;
  let herramienta: HerramientaVoz = 'punto';
  let contadorPines = 0;
  const inicioMs = Date.now();
  const marcas: MarcaDeVoz[] = [];
  const todasLasSenales: ElementoSenalado[] = [];
  const marcasVisuales: MarcaVisual[] = [];
  let fraseActual: { tInicioMs: number; elementos: ElementoSenalado[] } | null = null;
  let ultimoX = window.innerWidth / 2;
  let ultimoY = window.innerHeight / 2;
  const puntosLaser: Array<{ x: number; y: number; t: number; esTrazo: boolean }> = [];
  let arrastrandoArea: { x1: number; y1: number; x2: number; y2: number } | null = null;

  const borde = crearElemento('div', 'borde-voz');
  const canvas = document.createElement('canvas');
  canvas.className = 'laser-canvas';
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  const subtitulo = crearElemento('div', 'subtitulo-vivo', 'Habla y señala (Punto ①②③, Área ▭ o Láser) — Alt+V para terminar');

  // Barra superior compacta de control de voz + herramientas
  const barra = crearElemento('div', 'barra');
  barra.style.cssText =
    'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483646;border-radius:999px;border:1px solid #f43f5e;box-shadow:0 12px 30px rgba(0,0,0,0.45);padding:6px 12px;';
  const reloj = crearElemento('span', 'codigo', '● 00:00');
  reloj.style.color = '#fb7185';
  reloj.style.fontWeight = '700';

  const btnPunto = crearElemento('button', 'btn activo', '📍 Punto');
  btnPunto.title = 'Clic simple o múltiples clics numerados ①②③ (Shift+arrastrar dibuja Área)';
  const btnArea = crearElemento('button', 'btn', '▭ Área');
  btnArea.title = 'Arrastra un recuadro para señalar varios elementos a la vez';
  const btnLaser = crearElemento('button', 'btn', '🔴 Láser');
  btnLaser.title = 'Trazo libre temporal que se desvanece';
  const btnLimpiar = crearElemento('button', 'btn', 'Limpiar');
  const btnParar = crearElemento('button', 'btn peligro', '⏹ Terminar');

  function seleccionarHerramienta(h: HerramientaVoz): void {
    herramienta = h;
    btnPunto.classList.toggle('activo', h === 'punto');
    btnArea.classList.toggle('activo', h === 'area');
    btnLaser.classList.toggle('activo', h === 'laser');
    canvas.style.pointerEvents = h === 'area' ? 'auto' : 'none';
    canvas.style.cursor = h === 'area' ? 'crosshair' : '';
  }

  btnPunto.addEventListener('click', () => seleccionarHerramienta('punto'));
  btnArea.addEventListener('click', () => seleccionarHerramienta('area'));
  btnLaser.addEventListener('click', () => seleccionarHerramienta('laser'));
  btnLimpiar.addEventListener('click', () => {
    marcasVisuales.length = 0;
  });

  const gBarra = crearElemento('div', 'grupo');
  gBarra.append(reloj, btnPunto, btnArea, btnLaser, btnLimpiar, btnParar);
  barra.appendChild(gBarra);
  shadow.append(borde, canvas, barra, subtitulo);

  const c = canvas.getContext('2d');
  let rafId = 0;

  function animarCanvas(): void {
    if (!activo || !c) return;
    c.clearRect(0, 0, canvas.width, canvas.height);
    const ahora = Date.now();

    // Actualizar reloj
    const segs = Math.floor((ahora - inicioMs) / 1000);
    reloj.textContent = `● ${String(Math.floor(segs / 60)).padStart(2, '0')}:${String(segs % 60).padStart(2, '0')}`;

    // Dibujar áreas y pines fijados (quedan capturados dentro del propio video!)
    for (const mv of marcasVisuales) {
      if (mv.tipo === 'area' && mv.area) {
        c.fillStyle = 'rgba(245, 158, 11, 0.14)';
        c.strokeStyle = '#f59e0b';
        c.lineWidth = 3;
        c.setLineDash([8, 5]);
        c.fillRect(mv.area.x, mv.area.y, mv.area.width, mv.area.height);
        c.strokeRect(mv.area.x, mv.area.y, mv.area.width, mv.area.height);
        c.setLineDash([]);
        c.beginPath();
        c.arc(mv.area.x, mv.area.y, 13, 0, Math.PI * 2);
        c.fillStyle = '#f59e0b';
        c.fill();
        c.fillStyle = '#111827';
        c.font = 'bold 13px system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(String(mv.numero), mv.area.x, mv.area.y + 1);
      } else {
        c.beginPath();
        c.arc(mv.x, mv.y, 14, 0, Math.PI * 2);
        c.fillStyle = '#e11d48';
        c.fill();
        c.lineWidth = 2.5;
        c.strokeStyle = '#ffffff';
        c.stroke();
        c.fillStyle = '#ffffff';
        c.font = 'bold 13px system-ui, sans-serif';
        c.textAlign = 'center';
        c.textBaseline = 'middle';
        c.fillText(String(mv.numero), mv.x, mv.y + 1);
      }
    }
    c.textAlign = 'start';
    c.textBaseline = 'alphabetic';

    // Recuadro en arrastre
    if (arrastrandoArea) {
      const rx = Math.min(arrastrandoArea.x1, arrastrandoArea.x2);
      const ry = Math.min(arrastrandoArea.y1, arrastrandoArea.y2);
      const rw = Math.abs(arrastrandoArea.x2 - arrastrandoArea.x1);
      const rh = Math.abs(arrastrandoArea.y2 - arrastrandoArea.y1);
      c.fillStyle = 'rgba(245, 158, 11, 0.2)';
      c.strokeStyle = '#fbbf24';
      c.lineWidth = 2.5;
      c.fillRect(rx, ry, rw, rh);
      c.strokeRect(rx, ry, rw, rh);
    }

    // Halo del cursor
    c.beginPath();
    c.arc(ultimoX, ultimoY, 12, 0, Math.PI * 2);
    c.fillStyle = 'rgba(244, 63, 94, 0.2)';
    c.fill();
    c.lineWidth = 2;
    c.strokeStyle = '#f43f5e';
    c.stroke();

    // Trazos láser temporales (2 s)
    while (puntosLaser.length > 0 && ahora - (puntosLaser[0]?.t ?? ahora) > 2000) {
      puntosLaser.shift();
    }
    for (let i = 1; i < puntosLaser.length; i++) {
      const a = puntosLaser[i - 1];
      const b = puntosLaser[i];
      if (!a || !b || !a.esTrazo || !b.esTrazo || b.t - a.t > 200) continue;
      const alpha = Math.max(0, 1 - (ahora - b.t) / 2000);
      c.strokeStyle = `rgba(244, 63, 94, ${alpha.toFixed(2)})`;
      c.lineWidth = 4;
      c.lineCap = 'round';
      c.beginPath();
      c.moveTo(a.x, a.y);
      c.lineTo(b.x, b.y);
      c.stroke();
    }

    rafId = window.requestAnimationFrame(animarCanvas);
  }
  rafId = window.requestAnimationFrame(animarCanvas);

  function empujarSenal(senal: ElementoSenalado): void {
    todasLasSenales.push(senal);
    if (!fraseActual) fraseActual = { tInicioMs: senal.tMs, elementos: [] };
    fraseActual.elementos.push(senal);
    if (fraseActual.elementos.length > 24) fraseActual.elementos.shift();
  }

  function registrarPunto(gesto: 'cursor' | 'clic' | 'trazo', x: number, y: number): void {
    const el = elementoBajoPunto(x, y);
    if (!el) return;
    let pinNumero: number | undefined;
    if (gesto === 'clic') {
      pinNumero = ++contadorPines;
      marcasVisuales.push({ numero: pinNumero, tipo: 'punto', x, y });
    }
    empujarSenal({
      tMs: Date.now(),
      gesto,
      pinNumero,
      x,
      y,
      elemento: extraerRadiografia(el),
      elementosEnArea: [],
    });
  }

  function finalizarArea(rectRaw: { x1: number; y1: number; x2: number; y2: number }): void {
    const area: RectElemento = {
      x: Math.min(rectRaw.x1, rectRaw.x2),
      y: Math.min(rectRaw.y1, rectRaw.y2),
      width: Math.abs(rectRaw.x2 - rectRaw.x1),
      height: Math.abs(rectRaw.y2 - rectRaw.y1),
    };
    if (area.width < 12 || area.height < 12) return;
    const internos = elementosEnArea(area);
    const centro = elementoBajoPunto(area.x + area.width / 2, area.y + area.height / 2);
    const principal = internos[0] ?? (centro ? extraerRadiografia(centro) : undefined);
    if (!principal) return;
    const pinNumero = ++contadorPines;
    marcasVisuales.push({ numero: pinNumero, tipo: 'area', x: area.x, y: area.y, area });
    empujarSenal({
      tMs: Date.now(),
      gesto: 'area',
      pinNumero,
      x: area.x,
      y: area.y,
      area,
      elemento: principal,
      elementosEnArea: internos,
    });
  }

  const onDown = (ev: PointerEvent) => {
    const target = ev.target instanceof Element ? ev.target : null;
    if (target && esElementoDeMesaQa(target) && target !== canvas) return;
    ultimoX = ev.clientX;
    ultimoY = ev.clientY;
    if (herramienta === 'area' || (herramienta === 'punto' && ev.shiftKey)) {
      ev.preventDefault();
      ev.stopPropagation();
      arrastrandoArea = { x1: ev.clientX, y1: ev.clientY, x2: ev.clientX, y2: ev.clientY };
      return;
    }
    if (herramienta === 'punto') {
      registrarPunto('clic', ev.clientX, ev.clientY);
    } else if (herramienta === 'laser') {
      puntosLaser.push({ x: ev.clientX, y: ev.clientY, t: Date.now(), esTrazo: true });
      registrarPunto('trazo', ev.clientX, ev.clientY);
    }
  };

  const onMove = (ev: PointerEvent) => {
    ultimoX = ev.clientX;
    ultimoY = ev.clientY;
    if (arrastrandoArea) {
      arrastrandoArea.x2 = ev.clientX;
      arrastrandoArea.y2 = ev.clientY;
      return;
    }
    if (ev.buttons === 1 && herramienta === 'laser') {
      puntosLaser.push({ x: ev.clientX, y: ev.clientY, t: Date.now(), esTrazo: true });
      registrarPunto('trazo', ev.clientX, ev.clientY);
    }
  };

  const onUp = () => {
    if (!arrastrandoArea) return;
    const terminado = arrastrandoArea;
    arrastrandoArea = null;
    finalizarArea(terminado);
  };

  document.addEventListener('pointerdown', onDown, true);
  document.addEventListener('pointermove', onMove, true);
  document.addEventListener('pointerup', onUp, true);

  const timerMuestreo = window.setInterval(() => {
    if (!arrastrandoArea && herramienta === 'laser') {
      registrarPunto('cursor', ultimoX, ultimoY);
    }
  }, 450);

  // Subtítulos instantáneos en el navegador (`es-CO`) SOLO si el proyecto autorizó `transcripcion: "externa"`.
  // En Chrome, `webkitSpeechRecognition` envía el audio a Google.
  const usarReconocimientoNavegador = debeUsarReconocimientoNavegador(politicaTranscripcion);
  const SpeechCtor = usarReconocimientoNavegador
    ? ((window as unknown as Record<string, new () => SpeechRecognitionLike>).webkitSpeechRecognition
        ?? (window as unknown as Record<string, new () => SpeechRecognitionLike>).SpeechRecognition)
    : undefined;
  let recognition: SpeechRecognitionLike | null = null;
  if (!usarReconocimientoNavegador) {
    subtitulo.textContent =
      politicaTranscripcion === 'ninguna'
        ? 'Grabando video + audio local (transcripción desactivada por política del proyecto).'
        : 'Grabando video + audio local (Whisper lo transcribirá en tu PC al terminar).';
  } else if (SpeechCtor) {
    recognition = new SpeechCtor();
    recognition.lang = 'es-CO';
    recognition.continuous = true;
    recognition.interimResults = true;
    recognition.onresult = (ev) => {
      let parcial = '';
      for (let i = ev.resultIndex; i < ev.results.length; i++) {
        const res = ev.results[i];
        if (!res) continue;
        const texto = res[0]?.transcript.trim() ?? '';
        if (res.isFinal && texto) {
          marcas.push({
            tInicioMs: fraseActual?.tInicioMs ?? Date.now() - 2000,
            tFinMs: Date.now(),
            texto,
            origen: 'navegador',
            elementosSenalados: fraseActual?.elementos ?? [],
          });
          fraseActual = null;
          subtitulo.textContent = texto;
        } else {
          parcial += ` ${texto}`;
        }
      }
      if (parcial.trim()) subtitulo.textContent = parcial.trim();
    };
    recognition.onend = () => {
      if (activo) {
        try {
          recognition?.start();
        } catch {
          // Ignorar si ya está reiniciando.
        }
      }
    };
    try {
      recognition.start();
    } catch {
      subtitulo.textContent = 'Grabando video + voz (el servidor/IA transcribirá el audio al enviar).';
    }
  } else {
    subtitulo.textContent = 'Grabando video + voz (el servidor/IA transcribirá el audio al enviar).';
  }

  async function detener(): Promise<void> {
    if (!activo) return;
    activo = false;
    window.cancelAnimationFrame(rafId);
    clearInterval(timerMuestreo);
    document.removeEventListener('pointerdown', onDown, true);
    document.removeEventListener('pointermove', onMove, true);
    document.removeEventListener('pointerup', onUp, true);
    try {
      recognition?.stop();
    } catch {
      // Ignorar.
    }
    borde.remove();
    canvas.remove();
    barra.remove();
    subtitulo.remove();

    const resVoz = (await chrome.runtime.sendMessage({ tipo: 'DETENER_GRABACION_VOZ' })) as {
      ok: boolean;
      videoBase64?: string;
      inicioMs?: number;
      error?: string;
    };

    if (!resVoz?.ok || !resVoz.videoBase64) {
      mostrarToast(shadow, resVoz?.error ?? 'No se pudo obtener el video con voz.', { error: true });
      opciones.alTerminar();
      return;
    }

    if (marcas.length === 0 && todasLasSenales.length > 0) {
      marcas.push({
        tInicioMs: resVoz.inicioMs ?? inicioMs,
        tFinMs: Date.now(),
        texto: '(Sin transcripción en vivo — el servidor extraerá audio.ogg para Groq/Gemini/Whisper o triaje con IA)',
        elementosSenalados: todasLasSenales.slice(0, 20),
      });
    }

    abrirRevisionVoz({
      shadow,
      videoBase64: resVoz.videoBase64,
      marcas,
      senalesDeVoz: todasLasSenales,
      inicioGrabacionMs: resVoz.inicioMs ?? inicioMs,
      telemetria,
      proyecto,
      alCerrar: opciones.alTerminar,
    });
  }

  btnParar.addEventListener('click', () => void detener());

  return { detener };
}

function confirmarPrivacidadVoz(
  shadow: ShadowRoot,
  politica: InfoProyecto['transcripcion'],
): Promise<boolean> {
  return new Promise((resolve) => {
    const overlay = crearElemento('div', 'overlay');
    overlay.style.cssText =
      'display:flex;align-items:center;justify-content:center;padding:24px;background:rgba(17,24,39,0.72);';
    const tarjeta = crearElemento('div', 'panel-lateral');
    tarjeta.style.cssText =
      'max-width:440px;width:100%;border-radius:14px;border:1px solid #374151;background:#111827;padding:20px;box-shadow:0 20px 50px rgba(0,0,0,0.55);';
    const titulo = crearElemento('h3', undefined, 'Aviso de privacidad antes de grabar voz');
    titulo.style.cssText = 'margin:0 0 10px;font-size:15px;color:#f9fafb;';
    const cuerpo = crearElemento('p', undefined, mensajeAvisoPrivacidadVoz(politica));
    cuerpo.style.cssText = 'margin:0 0 16px;font-size:13px;line-height:1.5;color:#d1d5db;';
    const botones = crearElemento('div', 'grupo');
    botones.style.cssText = 'justify-content:flex-end;';
    const btnCancelar = crearElemento('button', 'btn', 'Cancelar');
    const btnAceptar = crearElemento('button', 'btn primario', 'Entendido, iniciar grabación');
    botones.append(btnCancelar, btnAceptar);
    tarjeta.append(titulo, cuerpo, botones);
    overlay.appendChild(tarjeta);
    shadow.appendChild(overlay);

    const cerrar = (valor: boolean) => {
      overlay.remove();
      resolve(valor);
    };
    btnCancelar.addEventListener('click', () => cerrar(false));
    btnAceptar.addEventListener('click', () => cerrar(true));
  });
}

function abrirRevisionVoz(args: {
  shadow: ShadowRoot;
  videoBase64: string;
  marcas: MarcaDeVoz[];
  senalesDeVoz: ElementoSenalado[];
  inicioGrabacionMs: number;
  telemetria: EventoTelemetria[];
  proyecto?: InfoProyecto;
  alCerrar: () => void;
}): void {
  const { shadow, videoBase64, marcas, senalesDeVoz, inicioGrabacionMs, telemetria, proyecto } = args;
  const overlay = crearElemento('div', 'overlay');

  const barra = crearElemento('div', 'barra');
  barra.appendChild(
    crearElemento(
      'strong',
      undefined,
      `Señalar y Hablar — ${senalesDeVoz.filter((s) => s.gesto === 'clic' || s.gesto === 'area').length} señal(es)`,
    ),
  );
  const acc = crearElemento('div', 'grupo');
  const btnCancelar = crearElemento('button', 'btn', 'Descartar');
  const btnEnviar = crearElemento('button', 'btn primario', 'Enviar video + voz a Bandeja QA');
  acc.append(btnCancelar, btnEnviar);
  barra.appendChild(acc);

  const cuerpo = crearElemento('div', 'cuerpo-modal');
  const esc = crearElemento('div', 'escenario');
  const video = document.createElement('video');
  video.src = videoBase64;
  video.controls = true;
  video.style.maxWidth = '100%';
  video.style.maxHeight = '70vh';
  video.style.borderRadius = '8px';
  esc.appendChild(video);

  const panel = crearElemento('div', 'panel-lateral');
  const cTitulo = crearElemento('div', 'campo');
  cTitulo.appendChild(crearElemento('label', undefined, 'Título'));
  const inTitulo = crearElemento('input', 'entrada');
  inTitulo.placeholder = 'Ej: Reorganizar ficha de empleado';
  cTitulo.appendChild(inTitulo);

  const cDesc = crearElemento('div', 'campo');
  cDesc.appendChild(crearElemento('label', undefined, 'Resumen escrito (opcional)'));
  const txDesc = crearElemento('textarea', 'area');
  cDesc.appendChild(txDesc);

  const cMarcas = crearElemento('div', 'campo');
  cMarcas.appendChild(crearElemento('label', undefined, 'Voz + puntos/áreas señalados'));
  const avisoBorrado = crearElemento('div', 'codigo', AVISO_BORRADO_VOZ_VISTA_PREVIA);
  avisoBorrado.style.cssText =
    'padding:8px 10px;border-radius:6px;border:1px solid rgba(245,158,11,0.45);background:rgba(245,158,11,0.12);color:#fde68a;font-size:12px;line-height:1.4;margin:4px 0 8px;';
  cMarcas.appendChild(avisoBorrado);
  const listaMarcas = crearElemento('div');
  cMarcas.appendChild(listaMarcas);

  let editadoPorUsuario = false;

  function renderListaMarcas(lista: MarcaDeVoz[], mensajeVacio?: string): void {
    listaMarcas.replaceChildren();
    if (lista.length === 0) {
      if (mensajeVacio) {
        const aviso = crearElemento('div', 'codigo', mensajeVacio);
        listaMarcas.appendChild(aviso);
      }
      return;
    }
    for (const m of lista) {
      const item = crearElemento('div', 'item-pin');
      const ta = crearElemento('textarea', 'area');
      ta.style.minHeight = '44px';
      ta.value = m.texto;
      ta.addEventListener('input', () => {
        m.texto = ta.value;
        m.origen = 'usuario';
        editadoPorUsuario = true;
      });
      item.appendChild(ta);
      const resumen = [...new Set(
        m.elementosSenalados.map((s) =>
          s.gesto === 'area'
            ? `▭Área${s.pinNumero ?? ''}(${s.elementosEnArea.length} els)`
            : s.pinNumero
              ? `Pin${s.pinNumero}:${s.elemento.origen.componente || s.elemento.selector}`
              : s.elemento.origen.componente || s.elemento.selector,
        ),
      )].slice(0, 6);
      if (resumen.length > 0) {
        item.appendChild(crearElemento('div', 'codigo', `↳ ${resumen.join(' · ')}`));
      }
      listaMarcas.appendChild(item);
    }
  }

  let marcasActuales = marcas;
  const esPlaceholder =
    marcasActuales.length === 0 ||
    marcasActuales.every((m) => m.texto.startsWith('(Sin transcripción'));
  const politica = proyecto?.transcripcion ?? 'local';

  renderListaMarcas(
    esPlaceholder && (politica === 'local' || politica === 'externa') ? [] : marcasActuales,
    esPlaceholder && (politica === 'local' || politica === 'externa')
      ? politica === 'local'
        ? 'Transcribiendo tu voz en este computador…'
        : 'Transcribiendo tu voz con el servicio configurado…'
      : undefined,
  );

  // Vista previa editable antes de enviar: transcribe con Whisper local (o API si es "externa")
  if (esPlaceholder && (politica === 'local' || politica === 'externa')) {
    void chrome.runtime
      .sendMessage({
        tipo: 'TRANSCRIBIR_VOZ',
        url: window.location.href,
        videoBase64,
        senalesDeVoz,
        inicioGrabacionMs,
      })
      .then((res: { ok?: boolean; proveedor?: string; marcasDeVoz?: MarcaDeVoz[] } | undefined) => {
        if (editadoPorUsuario) return;
        if (res?.ok && Array.isArray(res.marcasDeVoz) && res.marcasDeVoz.length > 0) {
          marcasActuales = res.marcasDeVoz;
          renderListaMarcas(marcasActuales);
          return;
        }
        if (res?.proveedor === 'solo-local') {
          renderListaMarcas(
            marcasActuales,
            'Whisper local no está descargado todavía. Ábrelo desde el ícono de MesaDeQa → Descargar Whisper.',
          );
          return;
        }
        renderListaMarcas(marcasActuales);
      })
      .catch(() => renderListaMarcas(marcasActuales));
  }
  panel.append(cTitulo, cDesc, cMarcas);

  cuerpo.append(esc, panel);
  overlay.append(barra, cuerpo);
  shadow.appendChild(overlay);

  const cerrar = () => {
    overlay.remove();
    args.alCerrar();
  };
  btnCancelar.addEventListener('click', cerrar);

  btnEnviar.addEventListener('click', async () => {
    btnEnviar.disabled = true;
    btnEnviar.textContent = 'Enviando...';
    const res = await enviarReporteAlServidor({
      reporte: {
        id: generarIdReporte(),
        creadoEn: new Date().toISOString(),
        modo: 'voz',
        titulo:
          inTitulo.value.trim() ||
          marcasActuales[0]?.texto.slice(0, 80) ||
          `Explicación en voz (${window.location.pathname})`,
        descripcion: txDesc.value.trim(),
        tipo: 'mejora',
        url: window.location.href,
        viewport: { ancho: window.innerWidth, alto: window.innerHeight, escala: window.devicePixelRatio || 1 },
        userAgent: navigator.userAgent,
        proyectoId: proyecto?.id ?? 'sin-proyecto',
        cabecerasContexto: extraerContextoDeTelemetria(telemetria, proyecto),
        pines: [],
        operacionesMaqueta: [],
        marcasDeVoz: marcasActuales,
        senalesDeVoz,
        inicioGrabacionMs,
        telemetria: telemetria.slice(-60),
      },
      adjuntosBase64: { videoWebm: videoBase64 },
    });

    if (!res.ok) {
      btnEnviar.disabled = false;
      btnEnviar.textContent = 'Enviar video + voz a Bandeja QA';
      mostrarToast(shadow, res.error ?? 'Error al enviar grabación.', { error: true });
      return;
    }

    cerrar();
    if (res.issueUrl) {
      mostrarToast(shadow, `Video + voz enviado (#${res.issueNumero ?? '?'})`, {
        enlace: { texto: 'Abrir Issue', href: res.issueUrl },
      });
    } else {
      mostrarToast(shadow, res.advertencia ?? `Guardado en ${res.carpetaLocal}`, {
        error: Boolean(res.advertencia),
      });
    }
  });
}

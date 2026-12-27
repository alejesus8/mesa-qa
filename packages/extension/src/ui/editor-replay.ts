import type { EventoTelemetria, InfoProyecto } from '@mesa-qa/shared';
import { abrirLienzoAnotacion } from './lienzo-anotacion.js';
import {
  crearElemento,
  enviarReporteAlServidor,
  extraerContextoDeTelemetria,
  generarIdReporte,
  mostrarToast,
} from './utilidades.js';

export interface OpcionesReplay {
  shadow: ShadowRoot;
  videoBase64: string;
  inicioMs: number;
  finMs: number;
  telemetria: EventoTelemetria[];
  proyecto?: InfoProyecto;
  alCerrar: () => void;
}

export function abrirEditorReplay(opciones: OpcionesReplay): void {
  const { shadow, videoBase64, telemetria, proyecto } = opciones;
  const overlay = crearElemento('div', 'overlay');

  const barra = crearElemento('div', 'barra');
  barra.appendChild(crearElemento('strong', undefined, 'Replay 30 s — Busca el cuadro exacto'));
  const acciones = crearElemento('div', 'grupo');
  const btnCongelar = crearElemento('button', 'btn activo', 'Congelar este cuadro y rayar');
  const btnEnviarClip = crearElemento('button', 'btn primario', 'Enviar clip a Bandeja QA');
  const btnCerrar = crearElemento('button', 'btn', 'Cerrar');
  acciones.append(btnCongelar, btnEnviarClip, btnCerrar);
  barra.appendChild(acciones);

  const cuerpo = crearElemento('div', 'cuerpo-modal');
  const escenario = crearElemento('div', 'escenario');
  escenario.style.flexDirection = 'column';
  escenario.style.gap = '12px';

  const video = document.createElement('video');
  video.src = videoBase64;
  video.controls = true;
  video.style.maxWidth = '100%';
  video.style.maxHeight = '64vh';
  video.style.borderRadius = '8px';
  video.style.background = '#000';

  const controles = crearElemento('div', 'grupo');
  const btnAtras = crearElemento('button', 'btn', '◀ -1 cuadro');
  const btnAdelante = crearElemento('button', 'btn', '+1 cuadro ▶');
  const labelTiempo = crearElemento('span', 'codigo', '0.00 s');
  const selectVel = crearElemento('select', 'selector');
  selectVel.style.width = 'auto';
  for (const v of [0.25, 0.5, 1]) {
    const opt = document.createElement('option');
    opt.value = String(v);
    opt.textContent = `${v}x`;
    if (v === 1) opt.selected = true;
    selectVel.appendChild(opt);
  }
  controles.append(btnAtras, btnAdelante, labelTiempo, selectVel);

  const timeline = crearElemento('div', 'timeline');
  timeline.style.width = 'min(920px, 95%)';

  escenario.append(video, controles, timeline);

  const panel = crearElemento('div', 'panel-lateral');
  const campoTitulo = crearElemento('div', 'campo');
  campoTitulo.appendChild(crearElemento('label', undefined, 'Título'));
  const inputTitulo = crearElemento('input', 'entrada');
  inputTitulo.placeholder = 'Ej: Parpadeo al recargar F5';
  campoTitulo.appendChild(inputTitulo);

  const campoDesc = crearElemento('div', 'campo');
  campoDesc.appendChild(crearElemento('label', undefined, '¿Qué ocurre en la transición?'));
  const textDesc = crearElemento('textarea', 'area');
  campoDesc.appendChild(textDesc);

  const campoRango = crearElemento('div', 'campo');
  campoRango.appendChild(crearElemento('label', undefined, 'Recorte (segundos)'));
  const filaRango = crearElemento('div', 'grupo');
  const inInicio = crearElemento('input', 'entrada');
  inInicio.type = 'number';
  inInicio.step = '0.1';
  inInicio.value = '0';
  inInicio.style.width = '88px';
  const inFin = crearElemento('input', 'entrada');
  inFin.type = 'number';
  inFin.step = '0.1';
  inFin.value = '0';
  inFin.style.width = '88px';
  filaRango.append(inInicio, crearElemento('span', undefined, 'a'), inFin);
  campoRango.appendChild(filaRango);

  const listaMarcas = crearElemento('div', 'campo');
  listaMarcas.appendChild(crearElemento('label', undefined, 'Eventos capturados (clic para saltar)'));
  const marcasBox = crearElemento('div', 'campo');
  listaMarcas.appendChild(marcasBox);

  panel.append(campoTitulo, campoDesc, campoRango, listaMarcas);
  cuerpo.append(escenario, panel);
  overlay.append(barra, cuerpo);
  shadow.appendChild(overlay);

  video.addEventListener('loadedmetadata', () => {
    const dur = Number.isFinite(video.duration) && video.duration > 0 ? video.duration : 1;
    inFin.value = dur.toFixed(1);
    renderTimeline(dur);
  });

  video.addEventListener('timeupdate', () => {
    labelTiempo.textContent = `${video.currentTime.toFixed(2)} s`;
  });

  btnAtras.addEventListener('click', () => {
    video.pause();
    video.currentTime = Math.max(0, video.currentTime - 1 / 30);
  });
  btnAdelante.addEventListener('click', () => {
    video.pause();
    video.currentTime = Math.min(video.duration || 30, video.currentTime + 1 / 30);
  });
  selectVel.addEventListener('change', () => {
    video.playbackRate = Number(selectVel.value);
  });

  function renderTimeline(dur: number): void {
    timeline.innerHTML = '';
    marcasBox.innerHTML = '';
    const base = opciones.inicioMs;
    for (const ev of telemetria) {
      const seg = (ev.tMs - base) / 1000;
      if (seg < 0 || seg > dur) continue;
      let color = '#60a5fa';
      let etiqueta = '';
      if (ev.tipo === 'recarga') {
        color = '#f59e0b';
        etiqueta = `F5 (${seg.toFixed(1)}s)`;
      } else if (ev.tipo === 'consola') {
        color = ev.nivel === 'error' ? '#f43f5e' : '#fbbf24';
        etiqueta = `${ev.nivel}: ${ev.mensaje.slice(0, 42)}`;
      } else if (ev.tipo === 'red' && (ev.estado === undefined || ev.estado >= 400)) {
        color = '#ef4444';
        etiqueta = `${ev.metodo} ${ev.estado ?? 'ERR'} ${seg.toFixed(1)}s`;
      } else if (ev.tipo === 'clic') {
        color = '#10b981';
        etiqueta = `Clic (${seg.toFixed(1)}s)`;
      } else {
        continue;
      }

      const marca = crearElemento('button', 'marca-tl');
      marca.style.left = `${(seg / dur) * 100}%`;
      marca.style.background = color;
      marca.title = etiqueta;
      marca.addEventListener('click', () => {
        video.pause();
        video.currentTime = seg;
      });
      timeline.appendChild(marca);

      const chip = crearElemento('button', 'btn', etiqueta);
      chip.style.textAlign = 'left';
      chip.style.borderLeft = `3px solid ${color}`;
      chip.addEventListener('click', () => {
        video.pause();
        video.currentTime = seg;
      });
      marcasBox.appendChild(chip);
    }
  }

  function capturarFrameActual(): string {
    const c = document.createElement('canvas');
    c.width = video.videoWidth || 1280;
    c.height = video.videoHeight || 720;
    const cx = c.getContext('2d');
    cx?.drawImage(video, 0, 0, c.width, c.height);
    return c.toDataURL('image/png');
  }

  function cerrar(): void {
    overlay.remove();
    opciones.alCerrar();
  }

  btnCerrar.addEventListener('click', cerrar);

  btnCongelar.addEventListener('click', () => {
    video.pause();
    const framePng = capturarFrameActual();
    const inicioSeg = Number.parseFloat(inInicio.value) || 0;
    const finSeg = Number.parseFloat(inFin.value) || video.duration || 0;
    overlay.remove();
    abrirLienzoAnotacion({
      shadow,
      imagenDataUrl: framePng,
      telemetria,
      proyecto,
      modo: 'replay',
      videoAdjuntoBase64: videoBase64,
      recorteReplay: { inicioSeg, finSeg },
      alCerrar: opciones.alCerrar,
    });
  });

  btnEnviarClip.addEventListener('click', async () => {
    btnEnviarClip.disabled = true;
    btnEnviarClip.textContent = 'Enviando...';
    const framePng = capturarFrameActual();
    const res = await enviarReporteAlServidor({
      reporte: {
        id: generarIdReporte(),
        creadoEn: new Date().toISOString(),
        modo: 'replay',
        titulo: inputTitulo.value.trim() || `Replay de transición en ${window.location.pathname}`,
        descripcion: textDesc.value.trim(),
        tipo: 'transicion',
        url: window.location.href,
        viewport: {
          ancho: window.innerWidth,
          alto: window.innerHeight,
          escala: window.devicePixelRatio || 1,
        },
        userAgent: navigator.userAgent,
        proyectoId: proyecto?.id ?? 'sin-proyecto',
        cabecerasContexto: extraerContextoDeTelemetria(telemetria, proyecto),
        pines: [],
        operacionesMaqueta: [],
        marcasDeVoz: [],
        senalesDeVoz: [],
        telemetria,
        recorteReplay: {
          inicioSeg: Number.parseFloat(inInicio.value) || 0,
          finSeg: Number.parseFloat(inFin.value) || video.duration || 0,
        },
      },
      adjuntosBase64: {
        capturaPng: framePng,
        videoWebm: videoBase64,
      },
    });

    if (!res.ok) {
      btnEnviarClip.disabled = false;
      btnEnviarClip.textContent = 'Enviar clip a Bandeja QA';
      mostrarToast(shadow, res.error ?? 'Error al enviar replay.', { error: true });
      return;
    }

    cerrar();
    if (res.issueUrl) {
      mostrarToast(shadow, `Replay enviado (#${res.issueNumero ?? '?'})`, {
        enlace: { texto: 'Abrir Issue', href: res.issueUrl },
      });
    } else {
      mostrarToast(shadow, res.advertencia ?? `Replay guardado en ${res.carpetaLocal}`, {
        error: Boolean(res.advertencia),
      });
    }
  });
}

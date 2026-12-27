import type {
  EventoTelemetria,
  InfoProyecto,
  ModoDeQa,
  PinAnotado,
  RadiografiaElemento,
  TipoDeReporte,
} from '@mesa-qa/shared';
import {
  crearElemento,
  enviarReporteAlServidor,
  extraerContextoDeTelemetria,
  generarIdReporte,
  mostrarToast,
} from './utilidades.js';

type Herramienta = 'pin' | 'flecha' | 'caja' | 'lapiz' | 'texto';

type Trazo =
  | { tipo: 'flecha'; x1: number; y1: number; x2: number; y2: number; color: string }
  | { tipo: 'caja'; x1: number; y1: number; x2: number; y2: number; color: string }
  | { tipo: 'lapiz'; puntos: Array<{ x: number; y: number }>; color: string }
  | { tipo: 'texto'; x: number; y: number; texto: string; color: string };

export interface OpcionesLienzo {
  shadow: ShadowRoot;
  imagenDataUrl: string;
  telemetria: EventoTelemetria[];
  proyecto?: InfoProyecto;
  modo?: ModoDeQa;
  pinInicial?: { x: number; y: number; elemento?: RadiografiaElemento; pila?: RadiografiaElemento[] };
  videoAdjuntoBase64?: string;
  recorteReplay?: { inicioSeg: number; finSeg: number };
  alCerrar: () => void;
}

export function abrirLienzoAnotacion(opciones: OpcionesLienzo): void {
  const { shadow, imagenDataUrl, telemetria, proyecto } = opciones;
  const overlay = crearElemento('div', 'overlay');

  let herramienta: Herramienta = 'pin';
  let dibujando = false;
  let inicioX = 0;
  let inicioY = 0;
  let trazoActual: Trazo | null = null;
  const trazos: Trazo[] = [];
  const pines: PinAnotado[] = [];

  if (opciones.pinInicial) {
    pines.push({
      numero: 1,
      x: opciones.pinInicial.x,
      y: opciones.pinInicial.y,
      nota: '',
      elemento: opciones.pinInicial.elemento,
    });
  }

  // Barra superior
  const barra = crearElemento('div', 'barra');
  const grupoHerr = crearElemento('div', 'grupo');
  const botonesHerr = new Map<Herramienta, HTMLButtonElement>();
  const definiciones: Array<[Herramienta, string]> = [
    ['pin', 'Pin ①②③'],
    ['flecha', 'Flecha'],
    ['caja', 'Caja'],
    ['lapiz', 'Lápiz'],
    ['texto', 'Texto'],
  ];
  for (const [clave, label] of definiciones) {
    const b = crearElemento('button', `btn${clave === herramienta ? ' activo' : ''}`, label);
    b.addEventListener('click', () => {
      herramienta = clave;
      for (const [k, btn] of botonesHerr) btn.classList.toggle('activo', k === clave);
    });
    botonesHerr.set(clave, b);
    grupoHerr.appendChild(b);
  }

  const btnDeshacer = crearElemento('button', 'btn', 'Deshacer');
  grupoHerr.appendChild(btnDeshacer);

  const grupoAcciones = crearElemento('div', 'grupo');
  const btnCancelar = crearElemento('button', 'btn', 'Cancelar (Esc)');
  const btnEnviar = crearElemento('button', 'btn primario', 'Enviar a Bandeja QA');
  grupoAcciones.append(btnCancelar, btnEnviar);
  barra.append(grupoHerr, grupoAcciones);

  // Cuerpo
  const cuerpo = crearElemento('div', 'cuerpo-modal');
  const escenario = crearElemento('div', 'escenario');
  const canvas = document.createElement('canvas');
  canvas.style.maxWidth = '100%';
  canvas.style.maxHeight = '100%';
  canvas.style.borderRadius = '8px';
  canvas.style.boxShadow = '0 10px 40px rgba(0,0,0,0.5)';
  canvas.style.cursor = 'crosshair';
  escenario.appendChild(canvas);

  // Panel lateral
  const panel = crearElemento('div', 'panel-lateral');
  const campoTitulo = crearElemento('div', 'campo');
  campoTitulo.appendChild(crearElemento('label', undefined, 'Título corto'));
  const inputTitulo = crearElemento('input', 'entrada');
  inputTitulo.placeholder = 'Ej: El menú se corta en hover';
  campoTitulo.appendChild(inputTitulo);

  const campoTipo = crearElemento('div', 'campo');
  campoTipo.appendChild(crearElemento('label', undefined, 'Tipo'));
  const selectTipo = crearElemento('select', 'selector');
  const opcionesTipo: Array<[TipoDeReporte, string]> = [
    ['error', 'Error'],
    ['transicion', 'Transición / Parpadeo'],
    ['layout', 'Layout / Acomodo'],
    ['mejora', 'Mejora'],
  ];
  for (const [v, t] of opcionesTipo) {
    const opt = document.createElement('option');
    opt.value = v;
    opt.textContent = t;
    selectTipo.appendChild(opt);
  }
  if (opciones.modo === 'replay') selectTipo.value = 'transicion';
  campoTipo.appendChild(selectTipo);

  const campoDesc = crearElemento('div', 'campo');
  campoDesc.appendChild(crearElemento('label', undefined, 'Nota general (opcional)'));
  const textDesc = crearElemento('textarea', 'area');
  textDesc.placeholder = 'Qué ocurre o cómo debería verse...';
  campoDesc.appendChild(textDesc);

  const listaPines = crearElemento('div', 'campo');
  listaPines.appendChild(crearElemento('label', undefined, 'Pines anotados'));
  const contenedorPines = crearElemento('div', 'campo');
  listaPines.appendChild(contenedorPines);

  if (opciones.pinInicial?.pila && opciones.pinInicial.pila.length > 1) {
    const pilaBox = crearElemento('div', 'item-pin');
    pilaBox.appendChild(crearElemento('div', undefined, 'Capas bajo el mouse (en 0 ms):'));
    for (const capa of opciones.pinInicial.pila) {
      const ref = capa.origen.archivo
        ? `${capa.origen.archivo}${capa.origen.linea ? `:${capa.origen.linea}` : ''}`
        : capa.origen.componente || capa.selector;
      pilaBox.appendChild(crearElemento('div', 'codigo', `• <${capa.etiqueta}> ${ref}`));
    }
    panel.append(campoTitulo, campoTipo, campoDesc, listaPines, pilaBox);
  } else {
    panel.append(campoTitulo, campoTipo, campoDesc, listaPines);
  }

  cuerpo.append(escenario, panel);
  overlay.append(barra, cuerpo);
  shadow.appendChild(overlay);

  const ctx = canvas.getContext('2d');
  const img = new Image();
  let escalaX = 1;
  let escalaY = 1;

  function renderPines(): void {
    contenedorPines.innerHTML = '';
    if (pines.length === 0) {
      contenedorPines.appendChild(crearElemento('div', 'codigo', 'Haz clic en la imagen para añadir un pin ①.'));
      return;
    }
    for (const pin of pines) {
      const card = crearElemento('div', 'item-pin');
      const cab = crearElemento('div', 'grupo');
      cab.appendChild(crearElemento('span', 'badge-num', String(pin.numero)));
      const origenTexto = pin.elemento?.origen.archivo
        ? `${pin.elemento.origen.archivo}${pin.elemento.origen.linea ? `:${pin.elemento.origen.linea}` : ''}`
        : pin.elemento?.origen.componente
          ? `<${pin.elemento.origen.componente}>`
          : pin.elemento?.selector ?? `(${Math.round(pin.x)}, ${Math.round(pin.y)})`;
      cab.appendChild(crearElemento('span', 'codigo', origenTexto));
      const inp = crearElemento('textarea', 'area');
      inp.style.minHeight = '46px';
      inp.placeholder = `¿Qué ajustar en el punto ${pin.numero}?`;
      inp.value = pin.nota;
      inp.addEventListener('input', () => {
        pin.nota = inp.value;
      });
      card.append(cab, inp);
      contenedorPines.appendChild(card);
    }
  }

  function dibujarFlecha(c: CanvasRenderingContext2D, t: Extract<Trazo, { tipo: 'flecha' }>): void {
    const ang = Math.atan2(t.y2 - t.y1, t.x2 - t.x1);
    const len = 18;
    c.strokeStyle = t.color;
    c.fillStyle = t.color;
    c.lineWidth = 4;
    c.beginPath();
    c.moveTo(t.x1, t.y1);
    c.lineTo(t.x2, t.y2);
    c.stroke();

    c.beginPath();
    c.moveTo(t.x2, t.y2);
    c.lineTo(t.x2 - len * Math.cos(ang - Math.PI / 6), t.y2 - len * Math.sin(ang - Math.PI / 6));
    c.lineTo(t.x2 - len * Math.cos(ang + Math.PI / 6), t.y2 - len * Math.sin(ang + Math.PI / 6));
    c.closePath();
    c.fill();
  }

  function dibujarTrazo(c: CanvasRenderingContext2D, t: Trazo): void {
    if (t.tipo === 'flecha') {
      dibujarFlecha(c, t);
    } else if (t.tipo === 'caja') {
      c.strokeStyle = t.color;
      c.lineWidth = 4;
      c.strokeRect(t.x1, t.y1, t.x2 - t.x1, t.y2 - t.y1);
    } else if (t.tipo === 'lapiz' && t.puntos.length > 1) {
      c.strokeStyle = t.color;
      c.lineWidth = 4;
      c.lineJoin = 'round';
      c.lineCap = 'round';
      c.beginPath();
      const primero = t.puntos[0];
      if (primero) c.moveTo(primero.x, primero.y);
      for (const p of t.puntos.slice(1)) c.lineTo(p.x, p.y);
      c.stroke();
    } else if (t.tipo === 'texto') {
      c.font = 'bold 20px system-ui, sans-serif';
      const ancho = c.measureText(t.texto).width;
      c.fillStyle = 'rgba(17,24,39,0.88)';
      c.fillRect(t.x - 6, t.y - 22, ancho + 12, 30);
      c.fillStyle = t.color;
      c.fillText(t.texto, t.x, t.y);
    }
  }

  function redibujar(): void {
    if (!ctx || !img.complete) return;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
    for (const t of trazos) dibujarTrazo(ctx, t);
    if (trazoActual) dibujarTrazo(ctx, trazoActual);

    for (const pin of pines) {
      const px = pin.x * escalaX;
      const py = pin.y * escalaY;
      ctx.beginPath();
      ctx.arc(px, py, 16, 0, Math.PI * 2);
      ctx.fillStyle = '#e11d48';
      ctx.fill();
      ctx.lineWidth = 3;
      ctx.strokeStyle = '#ffffff';
      ctx.stroke();
      ctx.fillStyle = '#ffffff';
      ctx.font = 'bold 16px system-ui, sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(String(pin.numero), px, py + 1);
    }
    ctx.textAlign = 'start';
    ctx.textBaseline = 'alphabetic';
  }

  img.onload = () => {
    canvas.width = img.naturalWidth;
    canvas.height = img.naturalHeight;
    escalaX = img.naturalWidth / Math.max(1, window.innerWidth);
    escalaY = img.naturalHeight / Math.max(1, window.innerHeight);
    redibujar();
    renderPines();
    inputTitulo.focus();
  };
  img.src = imagenDataUrl;

  function coordsCanvas(ev: PointerEvent): { cx: number; cy: number; vx: number; vy: number } {
    const r = canvas.getBoundingClientRect();
    const cx = ((ev.clientX - r.left) / Math.max(1, r.width)) * canvas.width;
    const cy = ((ev.clientY - r.top) / Math.max(1, r.height)) * canvas.height;
    return { cx, cy, vx: cx / Math.max(0.01, escalaX), vy: cy / Math.max(0.01, escalaY) };
  }

  canvas.addEventListener('pointerdown', (ev) => {
    const { cx, cy, vx, vy } = coordsCanvas(ev);
    if (herramienta === 'pin') {
      pines.push({ numero: pines.length + 1, x: vx, y: vy, nota: '' });
      renderPines();
      redibujar();
      return;
    }
    if (herramienta === 'texto') {
      const txt = window.prompt('Texto a escribir sobre la captura:');
      if (txt?.trim()) {
        trazos.push({ tipo: 'texto', x: cx, y: cy, texto: txt.trim(), color: '#fbbf24' });
        redibujar();
      }
      return;
    }
    dibujando = true;
    inicioX = cx;
    inicioY = cy;
    if (herramienta === 'flecha') {
      trazoActual = { tipo: 'flecha', x1: cx, y1: cy, x2: cx, y2: cy, color: '#f43f5e' };
    } else if (herramienta === 'caja') {
      trazoActual = { tipo: 'caja', x1: cx, y1: cy, x2: cx, y2: cy, color: '#fbbf24' };
    } else {
      trazoActual = { tipo: 'lapiz', puntos: [{ x: cx, y: cy }], color: '#f43f5e' };
    }
  });

  canvas.addEventListener('pointermove', (ev) => {
    if (!dibujando || !trazoActual) return;
    const { cx, cy } = coordsCanvas(ev);
    if (trazoActual.tipo === 'flecha' || trazoActual.tipo === 'caja') {
      trazoActual.x2 = cx;
      trazoActual.y2 = cy;
    } else if (trazoActual.tipo === 'lapiz') {
      trazoActual.puntos.push({ x: cx, y: cy });
    }
    redibujar();
  });

  window.addEventListener('pointerup', () => {
    if (!dibujando || !trazoActual) return;
    dibujando = false;
    trazos.push(trazoActual);
    trazoActual = null;
    redibujar();
  });

  btnDeshacer.addEventListener('click', () => {
    if (trazos.length > 0) {
      trazos.pop();
    } else if (pines.length > 0) {
      pines.pop();
      renderPines();
    }
    redibujar();
  });

  function cerrar(): void {
    document.removeEventListener('keydown', onKey);
    overlay.remove();
    opciones.alCerrar();
  }

  function onKey(ev: KeyboardEvent): void {
    if (ev.key === 'Escape') cerrar();
  }
  document.addEventListener('keydown', onKey);
  btnCancelar.addEventListener('click', cerrar);

  btnEnviar.addEventListener('click', async () => {
    btnEnviar.disabled = true;
    btnEnviar.textContent = 'Enviando...';
    const titulo =
      inputTitulo.value.trim() ||
      pines.find((p) => p.nota.trim())?.nota.trim().slice(0, 80) ||
      `Revisión visual en ${window.location.pathname}`;

    const capturaAnotada = canvas.toDataURL('image/png');
    const res = await enviarReporteAlServidor({
      reporte: {
        id: generarIdReporte(),
        creadoEn: new Date().toISOString(),
        modo: opciones.modo ?? 'frio',
        titulo,
        descripcion: textDesc.value.trim(),
        tipo: selectTipo.value as TipoDeReporte,
        url: window.location.href,
        viewport: {
          ancho: window.innerWidth,
          alto: window.innerHeight,
          escala: window.devicePixelRatio || 1,
        },
        userAgent: navigator.userAgent,
        proyectoId: proyecto?.id ?? 'sin-proyecto',
        cabecerasContexto: extraerContextoDeTelemetria(telemetria, proyecto),
        pines,
        operacionesMaqueta: [],
        marcasDeVoz: [],
        senalesDeVoz: [],
        telemetria: telemetria.slice(-60),
        recorteReplay: opciones.recorteReplay,
      },
      adjuntosBase64: {
        capturaPng: capturaAnotada,
        capturaLimpiaPng: imagenDataUrl,
        ...(opciones.videoAdjuntoBase64 ? { videoWebm: opciones.videoAdjuntoBase64 } : {}),
      },
    });

    if (!res.ok) {
      btnEnviar.disabled = false;
      btnEnviar.textContent = 'Enviar a Bandeja QA';
      mostrarToast(shadow, res.error ?? 'Error al enviar reporte.', { error: true });
      return;
    }

    cerrar();
    if (res.issueUrl) {
      mostrarToast(shadow, `Enviado a Bandeja QA (#${res.issueNumero ?? '?'})`, {
        enlace: { texto: 'Abrir Issue', href: res.issueUrl },
      });
    } else {
      mostrarToast(
        shadow,
        res.advertencia ?? `Guardado localmente en ${res.carpetaLocal}`,
        { error: Boolean(res.advertencia) },
      );
    }
  });
}

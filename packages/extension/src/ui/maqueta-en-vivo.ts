import type {
  EventoTelemetria,
  InfoProyecto,
  OperacionMaqueta,
  RadiografiaElemento,
} from '@mesa-qa/shared';
import { extraerRadiografia, ID_HOST_MESA_QA } from '../inspector-dom.js';
import {
  crearElemento,
  enviarReporteAlServidor,
  extraerContextoDeTelemetria,
  generarIdReporte,
  mostrarToast,
} from './utilidades.js';

export interface OpcionesMaqueta {
  shadow: ShadowRoot;
  antesPng: string;
  telemetria: EventoTelemetria[];
  proyecto?: InfoProyecto;
  alCerrar: () => void;
}

/**
 * Clona el DOM visible a un contenedor aislado con estilos computados copiados
 * para poder arrastrar y reordenar sin mutar JAMÁS el árbol real de React/Vue.
 */
function clonarConEstilos(): HTMLElement {
  const copia = document.body.cloneNode(true) as HTMLElement;
  copia.querySelector(`#${ID_HOST_MESA_QA}`)?.remove();
  copia.querySelectorAll('script, noscript, iframe').forEach((n) => n.remove());

  const originales = [document.body, ...document.body.querySelectorAll('*')];
  const clonados = [copia, ...copia.querySelectorAll('*')];

  const copiarMapa = new WeakMap<Element, Element>();
  const len = Math.min(originales.length, clonados.length);
  for (let i = 0; i < len; i++) {
    const o = originales[i];
    const c = clonados[i];
    if (!(o instanceof HTMLElement) || !(c instanceof HTMLElement)) continue;
    if (o.id === ID_HOST_MESA_QA || o.closest(`#${ID_HOST_MESA_QA}`)) continue;
    copiarMapa.set(c, o);

    const cs = window.getComputedStyle(o);
    const props = [
      'display', 'position', 'top', 'right', 'bottom', 'left',
      'flexDirection', 'flexWrap', 'justifyContent', 'alignItems', 'gap',
      'gridTemplateColumns', 'gridTemplateRows',
      'width', 'height', 'minWidth', 'minHeight', 'maxWidth',
      'margin', 'padding', 'border', 'borderRadius',
      'backgroundColor', 'color', 'fontFamily', 'fontSize', 'fontWeight',
      'lineHeight', 'textAlign', 'boxShadow', 'overflow', 'opacity',
    ] as const;
    for (const p of props) {
      try {
        c.style[p] = cs[p];
      } catch {
        // Ignorar propiedades read-only.
      }
    }
    // Guardar radiografía original en el nodo clonado para no perder datos de React/Vue.
    c.dataset.qaRefIdx = String(i);
  }
  (copia as unknown as { __qaOriginales: Element[] }).__qaOriginales = originales;
  return copia;
}

export function abrirMaquetaEnVivo(opciones: OpcionesMaqueta): void {
  const { shadow, antesPng, telemetria, proyecto } = opciones;
  const operaciones: OperacionMaqueta[] = [];
  const historialUndo: Array<() => void> = [];

  // Contenedor en el documento real aislado (overlay visual con pointer-events)
  const capaClon = document.createElement('div');
  capaClon.id = 'mesa-qa-maqueta-capa';
  capaClon.style.cssText =
    'position:fixed;inset:0;z-index:2147483635;overflow:auto;background:#fff;outline:4px solid #f59e0b;';
  const clon = clonarConEstilos();
  clon.style.margin = '0';
  clon.style.minHeight = '100vh';
  const originales = (clon as unknown as { __qaOriginales: Element[] }).__qaOriginales;
  capaClon.appendChild(clon);
  document.documentElement.appendChild(capaClon);

  let seleccionado: HTMLElement | null = null;
  let arrastrado: HTMLElement | null = null;

  function radiografiaDe(clonEl: Element): RadiografiaElemento {
    const idxStr = (clonEl as HTMLElement).dataset.qaRefIdx;
    const orig = idxStr ? originales[Number.parseInt(idxStr, 10)] : undefined;
    return extraerRadiografia(orig ?? clonEl);
  }

  function resaltar(el: HTMLElement | null): void {
    clon.querySelectorAll('[data-qa-sel]').forEach((n) => {
      (n as HTMLElement).style.outline = '';
      delete (n as HTMLElement).dataset.qaSel;
    });
    seleccionado = el;
    if (el) {
      el.dataset.qaSel = '1';
      el.style.outline = '2px solid #f43f5e';
      el.style.outlineOffset = '2px';
    }
    actualizarControles();
  }

  // Barra flotante de Maqueta dentro del Shadow DOM
  const barra = crearElemento('div', 'barra');
  barra.style.cssText =
    'position:fixed;top:10px;left:50%;transform:translateX(-50%);z-index:2147483646;border-radius:12px;border:1px solid #f59e0b;box-shadow:0 12px 32px rgba(0,0,0,0.45);max-width:96vw;';
  const infoSel = crearElemento('span', 'codigo', 'Haz clic en un bloque o arrástralo');
  const btnAnchoAuto = crearElemento('button', 'btn', 'Auto');
  const btnAncho50 = crearElemento('button', 'btn', '50%');
  const btnAncho100 = crearElemento('button', 'btn', '100%');
  const btnFila = crearElemento('button', 'btn', 'Fila');
  const btnCol = crearElemento('button', 'btn', 'Columna');
  const btnAlinearDer = crearElemento('button', 'btn', 'Alinear der.');
  const btnTexto = crearElemento('button', 'btn', 'Texto');
  const btnOcultar = crearElemento('button', 'btn', 'Ocultar');
  const btnUndo = crearElemento('button', 'btn', 'Deshacer');
  const btnListo = crearElemento('button', 'btn primario', 'Listo → Comparar');
  const btnSalir = crearElemento('button', 'btn', 'Cancelar');

  const g1 = crearElemento('div', 'grupo');
  g1.append(infoSel, btnAnchoAuto, btnAncho50, btnAncho100, btnFila, btnCol, btnAlinearDer, btnTexto, btnOcultar, btnUndo);
  const g2 = crearElemento('div', 'grupo');
  g2.append(btnSalir, btnListo);
  barra.append(g1, g2);
  shadow.appendChild(barra);

  function actualizarControles(): void {
    const habilitado = seleccionado !== null;
    for (const b of [btnAnchoAuto, btnAncho50, btnAncho100, btnFila, btnCol, btnAlinearDer, btnTexto, btnOcultar]) {
      b.disabled = !habilitado;
    }
    btnUndo.disabled = historialUndo.length === 0;
    if (seleccionado) {
      const r = radiografiaDe(seleccionado);
      const nom = r.origen.componente || r.selector;
      infoSel.textContent = `Seleccionado: ${nom} (${operaciones.length} cambio(s))`;
    } else {
      infoSel.textContent = `Haz clic o arrastra un elemento (${operaciones.length} cambio(s))`;
    }
  }

  // Click y drag-and-drop en el clon (0 riesgo para React/Vue real)
  clon.addEventListener(
    'click',
    (ev) => {
      ev.preventDefault();
      ev.stopPropagation();
      const target = ev.target;
      if (target instanceof HTMLElement && target !== clon) {
        resaltar(target);
      }
    },
    true,
  );

  clon.addEventListener(
    'mousedown',
    (ev) => {
      const target = ev.target;
      if (!(target instanceof HTMLElement) || target === clon) return;
      target.draggable = true;
    },
    true,
  );

  clon.addEventListener('dragstart', (ev) => {
    const target = ev.target;
    if (!(target instanceof HTMLElement) || target === clon) return;
    arrastrado = target;
    target.style.opacity = '0.5';
    ev.dataTransfer?.setData('text/plain', 'mesa-qa-mover');
  });

  clon.addEventListener('dragover', (ev) => {
    ev.preventDefault();
    const target = ev.target;
    if (target instanceof HTMLElement && target !== arrastrado && target !== clon) {
      target.style.outline = '2px dashed #10b981';
    }
  });

  clon.addEventListener('dragleave', (ev) => {
    const target = ev.target;
    if (target instanceof HTMLElement && target !== seleccionado) {
      target.style.outline = '';
    }
  });

  clon.addEventListener('drop', (ev) => {
    ev.preventDefault();
    const destino = ev.target;
    if (!arrastrado || !(destino instanceof HTMLElement) || destino === arrastrado || arrastrado.contains(destino)) {
      if (arrastrado) arrastrado.style.opacity = '';
      arrastrado = null;
      return;
    }

    const origenPadre = arrastrado.parentElement;
    const refSiguiente = arrastrado.nextSibling;
    const rectAntes = arrastrado.getBoundingClientRect();
    const desde = origenPadre ? radiografiaDe(origenPadre).selector : 'root';
    const hacia = radiografiaDe(destino).selector;
    const elInfo = radiografiaDe(arrastrado);

    destino.style.outline = '';
    arrastrado.style.opacity = '';

    const rDest = destino.getBoundingClientRect();
    const posicion: 'antes' | 'despues' = ev.clientY < rDest.top + rDest.height / 2 ? 'antes' : 'despues';
    if (posicion === 'antes') {
      destino.parentElement?.insertBefore(arrastrado, destino);
    } else {
      destino.parentElement?.insertBefore(arrastrado, destino.nextSibling);
    }
    const rectDespues = arrastrado.getBoundingClientRect();

    operaciones.push({
      tipo: 'mover',
      elemento: elInfo,
      desde,
      hacia,
      posicion,
      rectAntes: { x: rectAntes.x, y: rectAntes.y, width: rectAntes.width, height: rectAntes.height },
      rectDespues: { x: rectDespues.x, y: rectDespues.y, width: rectDespues.width, height: rectDespues.height },
    });
    historialUndo.push(() => {
      if (origenPadre && arrastrado) origenPadre.insertBefore(arrastrado, refSiguiente);
      operaciones.pop();
    });

    resaltar(arrastrado);
    arrastrado = null;
  });

  function aplicarAncho(ancho: 'auto' | '50%' | '100%'): void {
    if (!seleccionado) return;
    const el = seleccionado;
    const previo = el.style.width;
    el.style.width = ancho;
    operaciones.push({ tipo: 'tamano', elemento: radiografiaDe(el), ancho });
    historialUndo.push(() => {
      el.style.width = previo;
      operaciones.pop();
    });
    actualizarControles();
  }

  btnAnchoAuto.addEventListener('click', () => aplicarAncho('auto'));
  btnAncho50.addEventListener('click', () => aplicarAncho('50%'));
  btnAncho100.addEventListener('click', () => aplicarAncho('100%'));

  btnFila.addEventListener('click', () => {
    if (!seleccionado) return;
    const el = seleccionado;
    const pd = el.style.display;
    const pf = el.style.flexDirection;
    el.style.display = 'flex';
    el.style.flexDirection = 'row';
    operaciones.push({ tipo: 'contenedor', elemento: radiografiaDe(el), direccion: 'row' });
    historialUndo.push(() => {
      el.style.display = pd;
      el.style.flexDirection = pf;
      operaciones.pop();
    });
    actualizarControles();
  });

  btnCol.addEventListener('click', () => {
    if (!seleccionado) return;
    const el = seleccionado;
    const pd = el.style.display;
    const pf = el.style.flexDirection;
    el.style.display = 'flex';
    el.style.flexDirection = 'column';
    operaciones.push({ tipo: 'contenedor', elemento: radiografiaDe(el), direccion: 'column' });
    historialUndo.push(() => {
      el.style.display = pd;
      el.style.flexDirection = pf;
      operaciones.pop();
    });
    actualizarControles();
  });

  btnAlinearDer.addEventListener('click', () => {
    if (!seleccionado) return;
    const el = seleccionado;
    const pj = el.style.justifyContent;
    const pm = el.style.marginLeft;
    el.style.justifyContent = 'flex-end';
    el.style.marginLeft = 'auto';
    operaciones.push({ tipo: 'contenedor', elemento: radiografiaDe(el), alineacion: 'flex-end' });
    historialUndo.push(() => {
      el.style.justifyContent = pj;
      el.style.marginLeft = pm;
      operaciones.pop();
    });
    actualizarControles();
  });

  btnTexto.addEventListener('click', () => {
    if (!seleccionado) return;
    const el = seleccionado;
    const antes = el.textContent ?? '';
    const nuevo = window.prompt('Nuevo texto propuesto:', antes);
    if (nuevo === null || nuevo === antes) return;
    el.textContent = nuevo;
    operaciones.push({ tipo: 'texto', elemento: radiografiaDe(el), antes, despues: nuevo });
    historialUndo.push(() => {
      el.textContent = antes;
      operaciones.pop();
    });
    actualizarControles();
  });

  btnOcultar.addEventListener('click', () => {
    if (!seleccionado) return;
    const el = seleccionado;
    const previo = el.style.display;
    el.style.display = 'none';
    operaciones.push({ tipo: 'ocultar', elemento: radiografiaDe(el) });
    historialUndo.push(() => {
      el.style.display = previo;
      operaciones.pop();
    });
    resaltar(null);
  });

  btnUndo.addEventListener('click', () => {
    historialUndo.pop()?.();
    actualizarControles();
  });

  function limpiarTodo(): void {
    barra.remove();
    capaClon.remove();
    opciones.alCerrar();
  }

  btnSalir.addEventListener('click', limpiarTodo);

  btnListo.addEventListener('click', async () => {
    resaltar(null);
    barra.style.visibility = 'hidden';
    await new Promise((r) => window.requestAnimationFrame(() => window.requestAnimationFrame(r)));
    const cap = (await chrome.runtime.sendMessage({ tipo: 'CAPTURA_FRIA' })) as {
      ok: boolean;
      dataUrl?: string;
    };
    barra.remove();
    capaClon.remove();
    const despuesPng = cap.dataUrl ?? antesPng;
    abrirResumenMaqueta({ shadow, antesPng, despuesPng, operaciones, telemetria, proyecto, alCerrar: opciones.alCerrar });
  });

  actualizarControles();
}

function abrirResumenMaqueta(args: {
  shadow: ShadowRoot;
  antesPng: string;
  despuesPng: string;
  operaciones: OperacionMaqueta[];
  telemetria: EventoTelemetria[];
  proyecto?: InfoProyecto;
  alCerrar: () => void;
}): void {
  const { shadow, antesPng, despuesPng, operaciones, telemetria, proyecto } = args;
  const overlay = crearElemento('div', 'overlay');

  const barra = crearElemento('div', 'barra');
  barra.appendChild(crearElemento('strong', undefined, `Maqueta en Vivo — ${operaciones.length} cambio(s)`));
  const acc = crearElemento('div', 'grupo');
  const btnCancelar = crearElemento('button', 'btn', 'Descartar');
  const btnEnviar = crearElemento('button', 'btn primario', 'Enviar Antes/Después a Bandeja QA');
  acc.append(btnCancelar, btnEnviar);
  barra.appendChild(acc);

  const cuerpo = crearElemento('div', 'cuerpo-modal');
  const esc = crearElemento('div', 'escenario');
  esc.style.gap = '12px';
  esc.style.alignItems = 'flex-start';

  const colA = crearElemento('div', 'campo');
  colA.style.flex = '1';
  colA.appendChild(crearElemento('label', undefined, 'ANTES'));
  const imgA = document.createElement('img');
  imgA.src = antesPng;
  imgA.style.width = '100%';
  imgA.style.borderRadius = '8px';
  imgA.style.border = '1px solid #374151';
  colA.appendChild(imgA);

  const colD = crearElemento('div', 'campo');
  colD.style.flex = '1';
  colD.appendChild(crearElemento('label', undefined, 'DESPUÉS (tu maqueta)'));
  const imgD = document.createElement('img');
  imgD.src = despuesPng;
  imgD.style.width = '100%';
  imgD.style.borderRadius = '8px';
  imgD.style.border = '2px solid #10b981';
  colD.appendChild(imgD);
  esc.append(colA, colD);

  const panel = crearElemento('div', 'panel-lateral');
  const cTitulo = crearElemento('div', 'campo');
  cTitulo.appendChild(crearElemento('label', undefined, 'Título'));
  const inTitulo = crearElemento('input', 'entrada');
  inTitulo.placeholder = 'Ej: Reordenar cabecera del registro';
  cTitulo.appendChild(inTitulo);

  const cNota = crearElemento('div', 'campo');
  cNota.appendChild(crearElemento('label', undefined, 'Explicación adicional'));
  const txNota = crearElemento('textarea', 'area');
  txNota.placeholder = 'Qué debe pasar con el resto de elementos o en móvil...';
  cNota.appendChild(txNota);

  const cDiff = crearElemento('div', 'campo');
  cDiff.appendChild(crearElemento('label', undefined, 'Diff estructural detectado'));
  for (const op of operaciones) {
    const item = crearElemento('div', 'item-pin');
    item.appendChild(crearElemento('span', 'codigo', `${op.tipo.toUpperCase()}: ${op.elemento.origen.componente || op.elemento.selector}`));
    cDiff.appendChild(item);
  }
  panel.append(cTitulo, cNota, cDiff);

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
        modo: 'maqueta',
        titulo: inTitulo.value.trim() || `Propuesta de layout en ${window.location.pathname}`,
        descripcion: txNota.value.trim(),
        tipo: 'layout',
        url: window.location.href,
        viewport: { ancho: window.innerWidth, alto: window.innerHeight, escala: window.devicePixelRatio || 1 },
        userAgent: navigator.userAgent,
        proyectoId: proyecto?.id ?? 'sin-proyecto',
        cabecerasContexto: extraerContextoDeTelemetria(telemetria, proyecto),
        pines: [],
        operacionesMaqueta: operaciones,
        marcasDeVoz: [],
        senalesDeVoz: [],
        telemetria: telemetria.slice(-40),
      },
      adjuntosBase64: { antesPng, despuesPng },
    });
    if (!res.ok) {
      btnEnviar.disabled = false;
      btnEnviar.textContent = 'Enviar Antes/Después a Bandeja QA';
      mostrarToast(shadow, res.error ?? 'Error enviando maqueta.', { error: true });
      return;
    }
    cerrar();
    if (res.issueUrl) {
      mostrarToast(shadow, `Maqueta enviada (#${res.issueNumero ?? '?'})`, {
        enlace: { texto: 'Abrir Issue', href: res.issueUrl },
      });
    } else {
      mostrarToast(shadow, res.advertencia ?? `Maqueta guardada en ${res.carpetaLocal}`, {
        error: Boolean(res.advertencia),
      });
    }
  });
}

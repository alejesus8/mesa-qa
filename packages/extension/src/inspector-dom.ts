import type { OrigenDeCodigo, RadiografiaElemento, RectElemento } from '@mesa-qa/shared';

export const ID_HOST_MESA_QA = 'mesa-qa-root';

export function esElementoDeMesaQa(el: Element | null): boolean {
  if (!el) return false;
  return el.id === ID_HOST_MESA_QA || el.closest(`#${ID_HOST_MESA_QA}`) !== null;
}

function selectorCorto(el: Element): string {
  if (el.id) return `#${CSS.escape(el.id)}`;
  const testId = el.getAttribute('data-testid');
  if (testId) return `[data-testid="${CSS.escape(testId)}"]`;

  const partes: string[] = [];
  let actual: Element | null = el;
  let nivel = 0;
  while (actual && actual.tagName.toLowerCase() !== 'body' && nivel < 5) {
    let parte = actual.tagName.toLowerCase();
    if (actual.id) {
      partes.unshift(`#${CSS.escape(actual.id)}`);
      break;
    }
    const nameAttr = actual.getAttribute('name');
    if (nameAttr) {
      partes.unshift(`${parte}[name="${CSS.escape(nameAttr)}"]`);
      break;
    }
    const padre: Element | null = actual.parentElement;
    if (padre) {
      const hermanos = [...padre.children].filter((h) => h.tagName === actual?.tagName);
      if (hermanos.length > 1) {
        parte += `:nth-of-type(${hermanos.indexOf(actual) + 1})`;
      }
    }
    partes.unshift(parte);
    actual = padre;
    nivel++;
  }
  return partes.join(' > ') || el.tagName.toLowerCase();
}

interface ReactFiberLike {
  type?: unknown;
  return?: ReactFiberLike | null;
  _debugSource?: { fileName?: string; lineNumber?: number };
  _debugOwner?: { type?: unknown };
}

function nombreComponenteFiber(type: unknown): string | undefined {
  if (typeof type === 'function') {
    const fn = type as { displayName?: string; name?: string };
    return fn.displayName || fn.name || undefined;
  }
  if (type && typeof type === 'object') {
    const obj = type as { displayName?: string; render?: { displayName?: string; name?: string } };
    return obj.displayName || obj.render?.displayName || obj.render?.name || undefined;
  }
  return undefined;
}

function detectarOrigen(el: Element): { origen: OrigenDeCodigo; arbol: string[] } {
  // Nivel 3: atributo exacto estampado por @mesa-qa/vite
  const conOrigen = el.closest('[data-qa-origen]');
  const attr = conOrigen?.getAttribute('data-qa-origen');
  if (attr) {
    const [archivo, lineaStr, componente] = attr.split(':');
    const lineaNum = lineaStr ? Number.parseInt(lineaStr, 10) : undefined;
    return {
      origen: {
        archivo: archivo || undefined,
        linea: Number.isFinite(lineaNum) ? lineaNum : undefined,
        componente: componente || undefined,
        fuente: 'data-qa-origen',
      },
      arbol: componente ? [componente] : [],
    };
  }

  // Nivel 2: React Fiber / Vue 3 / Svelte
  const rec = el as unknown as Record<string, unknown>;
  const claveReact = Object.keys(rec).find(
    (k) => k.startsWith('__reactFiber$') || k.startsWith('__reactInternalInstance$'),
  );
  if (claveReact) {
    let fiber = rec[claveReact] as ReactFiberLike | null | undefined;
    const arbol: string[] = [];
    let archivo: string | undefined;
    let linea: number | undefined;
    let pasos = 0;
    while (fiber && pasos < 25) {
      const nombre = nombreComponenteFiber(fiber.type);
      if (nombre && /^[A-Z]/.test(nombre) && !arbol.includes(nombre)) {
        arbol.push(nombre);
      }
      if (!archivo && fiber._debugSource?.fileName) {
        archivo = fiber._debugSource.fileName;
        linea = fiber._debugSource.lineNumber;
      }
      fiber = fiber.return;
      pasos++;
    }
    const arbolOrdenado = arbol.slice(0, 8).reverse();
    return {
      origen: {
        archivo,
        linea,
        componente: arbol[0],
        fuente: 'react-fiber',
      },
      arbol: arbolOrdenado,
    };
  }

  const vueComp = rec.__vueParentComponent as
    | { type?: { name?: string; __name?: string; __file?: string } }
    | undefined;
  if (vueComp?.type) {
    const comp = vueComp.type.__name || vueComp.type.name;
    return {
      origen: {
        archivo: vueComp.type.__file,
        componente: comp,
        fuente: 'vue',
      },
      arbol: comp ? [comp] : [],
    };
  }

  const svelteMeta = rec.__svelte_meta as
    | { loc?: { file?: string; line?: number } }
    | undefined;
  if (svelteMeta?.loc) {
    return {
      origen: {
        archivo: svelteMeta.loc.file,
        linea: svelteMeta.loc.line !== undefined ? svelteMeta.loc.line + 1 : undefined,
        fuente: 'svelte',
      },
      arbol: [],
    };
  }

  // Nivel 1: universal DOM
  return {
    origen: { fuente: 'dom' },
    arbol: [],
  };
}

export function extraerRadiografia(el: Element): RadiografiaElemento {
  const r = el.getBoundingClientRect();
  const cs = window.getComputedStyle(el);
  const { origen, arbol } = detectarOrigen(el);
  const texto = (el.textContent ?? '').replace(/\s+/g, ' ').trim().slice(0, 200);

  return {
    selector: selectorCorto(el),
    etiqueta: el.tagName.toLowerCase(),
    texto,
    rect: {
      x: Math.round(r.x),
      y: Math.round(r.y),
      width: Math.round(r.width),
      height: Math.round(r.height),
    },
    atributosClave: {
      id: el.id || undefined,
      role: el.getAttribute('role') || undefined,
      ariaLabel: el.getAttribute('aria-label') || undefined,
      dataTestId: el.getAttribute('data-testid') || undefined,
      dataState: el.getAttribute('data-state') || undefined,
      name: el.getAttribute('name') || undefined,
    },
    estilosComputados: {
      display: cs.display,
      position: cs.position,
      color: cs.color,
      backgroundColor: cs.backgroundColor,
      fontSize: cs.fontSize,
      padding: cs.padding,
      margin: cs.margin,
      gap: cs.gap,
      zIndex: cs.zIndex,
      flexDirection: cs.flexDirection,
      gridTemplateColumns: cs.gridTemplateColumns !== 'none' ? cs.gridTemplateColumns : undefined,
    },
    origen,
    arbolComponentes: arbol,
  };
}

/**
 * Obtiene el primer elemento real de la aplicación bajo `(x, y)` saltando
 * completamente `<mesa-qa-root>` y sus overlays.
 */
export function elementoBajoPunto(x: number, y: number): Element | null {
  const pila = document.elementsFromPoint(x, y);
  for (const el of pila) {
    if (esElementoDeMesaQa(el)) continue;
    return el;
  }
  return null;
}

/**
 * Obtiene toda la pila de elementos (útil en Disparo en Frío cuando hay
 * tooltips o menús de Radix en portales encima de botones).
 */
export function pilaBajoPunto(x: number, y: number): RadiografiaElemento[] {
  return document
    .elementsFromPoint(x, y)
    .filter((el) => !esElementoDeMesaQa(el) && el.tagName.toLowerCase() !== 'html' && el.tagName.toLowerCase() !== 'body')
    .slice(0, 4)
    .map(extraerRadiografia);
}

/**
 * Encuentra hasta 10 elementos visibles significativos que intersecten al menos
 * un 35 % con `area`, descartando contenedores de página completa y deduplicando
 * padres que solo envuelven a hijos ya seleccionados.
 */
export function elementosEnArea(area: RectElemento): RadiografiaElemento[] {
  const areaMinX = area.x;
  const areaMinY = area.y;
  const areaMaxX = area.x + area.width;
  const areaMaxY = area.y + area.height;
  const areaVp = Math.max(1, window.innerWidth * window.innerHeight);

  const candidatos: Array<{ el: Element; rect: DOMRect }> = [];
  const todos = document.body.querySelectorAll('*');
  for (const el of todos) {
    if (esElementoDeMesaQa(el)) continue;
    const tag = el.tagName.toLowerCase();
    if (tag === 'script' || tag === 'style' || tag === 'meta' || tag === 'link') continue;
    const r = el.getBoundingClientRect();
    if (r.width < 8 || r.height < 8) continue;
    if (r.width * r.height > areaVp * 0.9) continue;

    const ix = Math.max(0, Math.min(r.right, areaMaxX) - Math.max(r.left, areaMinX));
    const iy = Math.max(0, Math.min(r.bottom, areaMaxY) - Math.max(r.top, areaMinY));
    const inter = ix * iy;
    if (inter <= 0) continue;
    const ratio = inter / Math.max(1, r.width * r.height);
    if (ratio < 0.35) continue;

    const cs = window.getComputedStyle(el);
    if (cs.display === 'none' || cs.visibility === 'hidden' || cs.opacity === '0') continue;
    candidatos.push({ el, rect: r });
  }

  // Conservar hojas significativas dentro del área (evita repetir toda la cadena de <div> padres).
  const filtrados = candidatos.filter(
    (c) => !candidatos.some((otro) => otro.el !== c.el && c.el.contains(otro.el)),
  );
  filtrados.sort((a, b) => a.rect.top - b.rect.top || a.rect.left - b.rect.left);
  return filtrados.slice(0, 10).map((c) => extraerRadiografia(c.el));
}

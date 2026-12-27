import { relative } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { crearMiddlewareMesaQa, type ProyectoQa } from '@mesa-qa/server';

export interface OpcionesPluginMesaQa {
  /** Carpeta raíz del proyecto para acortar rutas en `data-qa-origen` y detectar `.mesa-qa.json`. */
  raiz?: string;
  /** Override opcional del proyecto (si no usas `.mesa-qa.json` ni `~/.mesa-qa/config.json`). */
  proyecto?: Partial<ProyectoQa>;
  /** Desactivar el middleware `/.well-known/mesa-qa.json` y `/__mesa-qa/*` si solo quieres `data-qa-origen`. */
  soloOrigen?: boolean;
}

/**
 * Transformación pura e idempotente (solo para `vite` en modo `serve`):
 * estampa `data-qa-origen="ruta:linea:Componente"` en etiquetas JSX de apertura
 * que no lo traigan ya, saltando Fragment (`<>`), `Fragment` y comentarios.
 */
export function estamparOrigenJsx(codigo: string, rutaRelativa: string): string {
  const ruta = rutaRelativa.split('\\').join('/');
  let componenteActual = '';
  const lineas = codigo.split('\n');
  const resultado: string[] = [];

  for (let idx = 0; idx < lineas.length; idx++) {
    const linea = lineas[idx] ?? '';
    const matchComp =
      /^(?:export\s+)?(?:default\s+)?function\s+([A-Z][A-Za-z0-9_]*)\b|^(?:export\s+)?const\s+([A-Z][A-Za-z0-9_]*)\s*=/.exec(
        linea.trim(),
      );
    if (matchComp) {
      componenteActual = matchComp[1] ?? matchComp[2] ?? componenteActual;
    }

    const transformada = linea.replace(
      /(^|[\s(>:,?=])<([A-Za-z][A-Za-z0-9_.]*)(?=[\s/>])/g,
      (completo, prefijo: string, etiqueta: string, offset: number) => {
        if (etiqueta === 'Fragment' || etiqueta.endsWith('.Fragment')) return completo;
        const antes = linea.slice(0, offset + prefijo.length);
        if (/[A-Za-z0-9_]$/.test(antes) || antes.includes('type ') || antes.includes('interface ')) {
          return completo;
        }
        const resto = linea.slice(offset + completo.length);
        if (/^[^>\n]*\bdata-qa-origen\b/.test(resto)) return completo;
        const etiquetaOrigen = componenteActual
          ? `${ruta}:${idx + 1}:${componenteActual}`
          : `${ruta}:${idx + 1}`;
        return `${prefijo}<${etiqueta} data-qa-origen="${etiquetaOrigen}"`;
      },
    );
    resultado.push(transformada);
  }

  return resultado.join('\n');
}

interface ViteServerMinimo {
  middlewares: {
    use(
      fn: (
        req: IncomingMessage,
        res: ServerResponse,
        next: (err?: unknown) => void,
      ) => void,
    ): void;
  };
}

/**
 * Plugin dev opcional de Vite (`apply: 'serve'`, 0 bytes en `vite build`):
 * 1. Estampa `data-qa-origen="archivo.tsx:línea:Componente"` (Nivel 3).
 * 2. Expone `GET /.well-known/mesa-qa.json` y `/__mesa-qa/*` para que la
 *    extensión obtenga contexto, reglas y subida a GitHub sin servidor aparte.
 */
export function mesaQaVitePlugin(opciones: OpcionesPluginMesaQa = {}) {
  const raiz = opciones.raiz ?? process.cwd();
  return {
    name: 'mesa-qa-dev',
    apply: 'serve' as const,
    enforce: 'pre' as const,
    transform(codigo: string, id: string) {
      const sinQuery = id.split('?')[0] ?? id;
      if (!/\.(tsx|jsx)$/.test(sinQuery) || sinQuery.includes('node_modules')) return null;
      const rutaRel = relative(raiz, sinQuery);
      const out = estamparOrigenJsx(codigo, rutaRel);
      if (out === codigo) return null;
      return { code: out, map: null };
    },
    configureServer(server: ViteServerMinimo) {
      if (opciones.soloOrigen) return;
      const middleware = crearMiddlewareMesaQa({
        rutaRepo: raiz,
        proyecto: opciones.proyecto,
        framework: 'vite',
      });
      server.middlewares.use(middleware);
    },
  };
}

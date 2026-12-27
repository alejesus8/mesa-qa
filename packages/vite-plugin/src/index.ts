import { relative } from 'node:path';
import type { IncomingMessage, ServerResponse } from 'node:http';
import { crearMiddlewareMesaQa, type ProyectoQa } from '@mesa-qa/server';
import ts from 'typescript';

export interface OpcionesPluginMesaQa {
  /** Carpeta raíz del proyecto para acortar rutas en `data-qa-origen` y detectar `.mesa-qa.json`. */
  raiz?: string;
  /** Override opcional del proyecto (si no usas `.mesa-qa.json` ni `~/.mesa-qa/config.json`). */
  proyecto?: Partial<ProyectoQa>;
  /** Desactivar el middleware `/.well-known/mesa-qa.json` y `/__mesa-qa/*` si solo quieres `data-qa-origen`. */
  soloOrigen?: boolean;
}

export interface SourceMapV3 {
  version: 3;
  file: string;
  sources: string[];
  sourcesContent: string[];
  names: string[];
  mappings: string;
}

interface InsercionTexto {
  pos: number;
  texto: string;
}

const B64 = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/';

function codificarVlq(valor: number): string {
  let vlq = valor < 0 ? ((-valor) << 1) + 1 : valor << 1;
  let salida = '';
  do {
    let digito = vlq & 31;
    vlq >>>= 5;
    if (vlq > 0) digito |= 32;
    salida += B64[digito] ?? 'A';
  } while (vlq > 0);
  return salida;
}

function construirSourceMap(
  codigoOriginal: string,
  ruta: string,
  inserciones: readonly InsercionTexto[],
): SourceMapV3 {
  const lineasOrig = codigoOriginal.split('\n');
  const iniciosLinea: number[] = [];
  let cursor = 0;
  for (const linea of lineasOrig) {
    iniciosLinea.push(cursor);
    cursor += linea.length + 1;
  }

  const porLinea = new Map<number, InsercionTexto[]>();
  for (const ins of inserciones) {
    // Búsqueda de línea a partir del offset de inicio.
    let lo = 0;
    let hi = iniciosLinea.length - 1;
    while (lo < hi) {
      const mid = (lo + hi + 1) >> 1;
      if ((iniciosLinea[mid] ?? 0) <= ins.pos) lo = mid;
      else hi = mid - 1;
    }
    const lista = porLinea.get(lo) ?? [];
    lista.push(ins);
    porLinea.set(lo, lista);
  }

  let prevOrigLine = 0;
  let prevOrigCol = 0;
  const mappingsPorLinea: string[] = [];

  for (let lineaIdx = 0; lineaIdx < lineasOrig.length; lineaIdx += 1) {
    const inicioLinea = iniciosLinea[lineaIdx] ?? 0;
    const eventos = (porLinea.get(lineaIdx) ?? []).sort((a, b) => a.pos - b.pos);
    let prevGenCol = 0;
    let desplazamiento = 0;
    const segmentos: string[] = [];

    const agregarSegmento = (genCol: number, origCol: number) => {
      segmentos.push(
        codificarVlq(genCol - prevGenCol) +
          codificarVlq(0) +
          codificarVlq(lineaIdx - prevOrigLine) +
          codificarVlq(origCol - prevOrigCol),
      );
      prevGenCol = genCol;
      prevOrigLine = lineaIdx;
      prevOrigCol = origCol;
    };

    agregarSegmento(0, 0);
    for (const ev of eventos) {
      const origCol = ev.pos - inicioLinea;
      const genColDespues = origCol + desplazamiento + ev.texto.length;
      desplazamiento += ev.texto.length;
      agregarSegmento(genColDespues, origCol);
    }

    mappingsPorLinea.push(segmentos.join(','));
  }

  return {
    version: 3,
    file: ruta,
    sources: [ruta],
    sourcesContent: [codigoOriginal],
    names: [],
    mappings: mappingsPorLinea.join(';'),
  };
}

function nombreComponenteDesdeExpresion(nodo: ts.Node): string | undefined {
  if (ts.isFunctionDeclaration(nodo) && nodo.name && /^[A-Z]/.test(nodo.name.text)) {
    return nodo.name.text;
  }
  if (ts.isClassDeclaration(nodo) && nodo.name && /^[A-Z]/.test(nodo.name.text)) {
    return nodo.name.text;
  }
  if (ts.isVariableDeclaration(nodo) && ts.isIdentifier(nodo.name) && /^[A-Z]/.test(nodo.name.text)) {
    return nodo.name.text;
  }
  return undefined;
}

function yaTieneOrigen(atributos: ts.JsxAttributes): boolean {
  return atributos.properties.some(
    (prop) =>
      ts.isJsxAttribute(prop) &&
      ts.isIdentifier(prop.name) &&
      prop.name.text === 'data-qa-origen',
  );
}

function esFragmentoJsx(tagName: ts.JsxTagNameExpression): boolean {
  if (ts.isIdentifier(tagName)) {
    return tagName.text === 'Fragment';
  }
  if (ts.isPropertyAccessExpression(tagName)) {
    return tagName.name.text === 'Fragment';
  }
  return false;
}

/**
 * Transformación basada en el AST real de TypeScript (solo dev/`serve`):
 * cubre etiquetas multilínea (`<Ventana\n  ...>`), pegadas a llave
 * (`acciones={<Boton />}`), genéricas (`<Combobox<Opcion> ...>`), y omite
 * Fragment (`<>`, `Fragment`, `React.Fragment`) y elementos ya marcados.
 * Devuelve además un Source Map v3 válido.
 */
export function estamparOrigenJsxConMapa(
  codigo: string,
  rutaRelativa: string,
): { code: string; map: SourceMapV3 | null } {
  const ruta = rutaRelativa.split('\\').join('/');
  const kind = /\.tsx$/i.test(ruta) ? ts.ScriptKind.TSX : ts.ScriptKind.JSX;
  const sourceFile = ts.createSourceFile(ruta, codigo, ts.ScriptTarget.Latest, true, kind);
  const inserciones: InsercionTexto[] = [];

  function visitar(nodo: ts.Node, componenteActual: string): void {
    const nuevoComp = nombreComponenteDesdeExpresion(nodo) ?? componenteActual;

    if (ts.isJsxOpeningElement(nodo) || ts.isJsxSelfClosingElement(nodo)) {
      if (!esFragmentoJsx(nodo.tagName) && !yaTieneOrigen(nodo.attributes)) {
        const { line } = sourceFile.getLineAndCharacterOfPosition(nodo.getStart(sourceFile));
        const lineaHumana = line + 1;
        const etiquetaOrigen = nuevoComp ? `${ruta}:${lineaHumana}:${nuevoComp}` : `${ruta}:${lineaHumana}`;
        // Si tiene genéricos `<Combobox<Opcion> ...>`, `typeArguments.end` queda antes del `>` de cierre.
        let pos = nodo.tagName.end;
        if (nodo.typeArguments) {
          const cierreGenerico = codigo.indexOf('>', nodo.typeArguments.end);
          if (cierreGenerico !== -1) pos = cierreGenerico + 1;
        }
        inserciones.push({ pos, texto: ` data-qa-origen="${etiquetaOrigen}"` });
      }
    }

    ts.forEachChild(nodo, (hijo) => visitar(hijo, nuevoComp));
  }

  visitar(sourceFile, '');

  if (inserciones.length === 0) {
    return { code: codigo, map: null };
  }

  inserciones.sort((a, b) => a.pos - b.pos);
  let salida = '';
  let ultimo = 0;
  for (const ins of inserciones) {
    salida += codigo.slice(ultimo, ins.pos) + ins.texto;
    ultimo = ins.pos;
  }
  salida += codigo.slice(ultimo);

  return {
    code: salida,
    map: construirSourceMap(codigo, ruta, inserciones),
  };
}

export function estamparOrigenJsx(codigo: string, rutaRelativa: string): string {
  return estamparOrigenJsxConMapa(codigo, rutaRelativa).code;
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
 * 1. Estampa `data-qa-origen="archivo.tsx:línea:Componente"` usando AST y Source Map v3.
 * 2. Expone `GET /.well-known/mesa-qa.json` y `/__mesa-qa/*`.
 * 3. Si algo falla al inicializar o transformar, avisa en consola y deja arrancar Vite.
 */
export function mesaQaVitePlugin(opciones: OpcionesPluginMesaQa = {}) {
  const raiz = opciones.raiz ?? process.cwd();
  return {
    name: 'mesa-qa-dev',
    apply: 'serve' as const,
    enforce: 'pre' as const,
    transform(codigo: string, id: string) {
      try {
        const sinQuery = id.split('?')[0] ?? id;
        if (!/\.(tsx|jsx)$/.test(sinQuery) || sinQuery.includes('node_modules')) return null;
        const rutaRel = relative(raiz, sinQuery);
        const res = estamparOrigenJsxConMapa(codigo, rutaRel);
        if (res.code === codigo) return null;
        return { code: res.code, map: res.map };
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[MesaDeQa] No se pudo marcar "${id}": ${msg}`);
        return null;
      }
    },
    configureServer(server: ViteServerMinimo) {
      if (opciones.soloOrigen) return;
      try {
        const middleware = crearMiddlewareMesaQa({
          rutaRepo: raiz,
          proyecto: opciones.proyecto,
          framework: 'vite',
        });
        server.middlewares.use(middleware);
      } catch (err) {
        const msg = err instanceof Error ? err.message : String(err);
        console.warn(`[MesaDeQa] No se pudo iniciar el middleware dev: ${msg}`);
      }
    },
  };
}

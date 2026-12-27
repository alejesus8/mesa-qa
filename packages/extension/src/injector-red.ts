/**
 * Corre en el mundo MAIN al inicio (`document_start`) para observar fetch, XHR,
 * console.error/warn y excepciones no controladas sin alterar el comportamiento
 * de la aplicación huésped.
 */
(() => {
  const MARCA = '__mesaQaInstalado';
  const win = window as unknown as Record<string, unknown>;
  if (win[MARCA]) return;
  win[MARCA] = true;

  const CANAL = 'mesa-qa-telemetria';

  function emitir(evento: Record<string, unknown>): void {
    try {
      window.postMessage({ canal: CANAL, evento }, '*');
    } catch {
      // No interrumpir nunca la aplicación huésped.
    }
  }

  function serializarError(valor: unknown): string {
    if (valor instanceof Error) return `${valor.name}: ${valor.message}`.slice(0, 600);
    if (typeof valor === 'string') return valor.slice(0, 600);
    try {
      return JSON.stringify(valor).slice(0, 600);
    } catch {
      return String(valor).slice(0, 600);
    }
  }

  function extraerCabeceras(headers: HeadersInit | undefined): Record<string, string> {
    const out: Record<string, string> = {};
    if (!headers) return out;
    try {
      if (headers instanceof Headers) {
        headers.forEach((v, k) => {
          out[k.toLowerCase()] = v;
        });
      } else if (Array.isArray(headers)) {
        for (const [k, v] of headers) out[k.toLowerCase()] = v;
      } else {
        for (const [k, v] of Object.entries(headers)) out[k.toLowerCase()] = String(v);
      }
    } catch {
      // Ignorar errores de iteración de cabeceras.
    }
    return out;
  }

  // fetch
  const fetchOriginal = window.fetch.bind(window);
  window.fetch = async (input: RequestInfo | URL, init?: RequestInit): Promise<Response> => {
    const tInicio = Date.now();
    const metodo = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase();
    const urlCruda =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;

    // Ignorar llamadas al propio servidor local de QA.
    if (urlCruda.includes('127.0.0.1:4747')) {
      return fetchOriginal(input, init);
    }

    const cabecerasContexto = extraerCabeceras(
      init?.headers ?? (input instanceof Request ? input.headers : undefined),
    );

    try {
      const resp = await fetchOriginal(input, init);
      emitir({
        tipo: 'red',
        tMs: tInicio,
        metodo,
        url: urlCruda,
        estado: resp.status,
        duracionMs: Date.now() - tInicio,
        cabecerasContexto,
      });
      return resp;
    } catch (error) {
      emitir({
        tipo: 'red',
        tMs: tInicio,
        metodo,
        url: urlCruda,
        duracionMs: Date.now() - tInicio,
        cabecerasContexto,
        error: serializarError(error),
      });
      throw error;
    }
  };

  // XMLHttpRequest
  const xhrOpen = XMLHttpRequest.prototype.open;
  const xhrSend = XMLHttpRequest.prototype.send;
  const xhrSetHeader = XMLHttpRequest.prototype.setRequestHeader;
  const metaXhr = new WeakMap<
    XMLHttpRequest,
    { metodo: string; url: string; cabeceras: Record<string, string>; tInicio: number }
  >();

  XMLHttpRequest.prototype.open = function (
    this: XMLHttpRequest,
    metodo: string,
    url: string | URL,
    ...resto: unknown[]
  ) {
    metaXhr.set(this, {
      metodo: metodo.toUpperCase(),
      url: String(url),
      cabeceras: {},
      tInicio: Date.now(),
    });
    return xhrOpen.apply(this, [metodo, url, ...resto] as Parameters<typeof xhrOpen>);
  };

  XMLHttpRequest.prototype.setRequestHeader = function (
    this: XMLHttpRequest,
    nombre: string,
    valor: string,
  ) {
    const m = metaXhr.get(this);
    if (m) m.cabeceras[nombre.toLowerCase()] = valor;
    return xhrSetHeader.call(this, nombre, valor);
  };

  XMLHttpRequest.prototype.send = function (this: XMLHttpRequest, ...args: Parameters<typeof xhrSend>) {
    const m = metaXhr.get(this);
    if (m && !m.url.includes('127.0.0.1:4747')) {
      m.tInicio = Date.now();
      this.addEventListener(
        'loadend',
        () => {
          emitir({
            tipo: 'red',
            tMs: m.tInicio,
            metodo: m.metodo,
            url: m.url,
            estado: this.status || undefined,
            duracionMs: Date.now() - m.tInicio,
            cabecerasContexto: m.cabeceras,
          });
        },
        { once: true },
      );
    }
    return xhrSend.apply(this, args);
  };

  // console.error y console.warn
  for (const nivel of ['error', 'warn'] as const) {
    const orig = console[nivel].bind(console);
    console[nivel] = (...args: unknown[]) => {
      emitir({
        tipo: 'consola',
        tMs: Date.now(),
        nivel,
        mensaje: args.map(serializarError).join(' ').slice(0, 600),
      });
      orig(...args);
    };
  }

  window.addEventListener('error', (ev) => {
    emitir({
      tipo: 'consola',
      tMs: Date.now(),
      nivel: 'error',
      mensaje: ev.message || serializarError(ev.error),
    });
  });

  window.addEventListener('unhandledrejection', (ev) => {
    emitir({
      tipo: 'consola',
      tMs: Date.now(),
      nivel: 'error',
      mensaje: `Promise rechazada: ${serializarError(ev.reason)}`,
    });
  });
})();

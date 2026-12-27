const CABECERAS_SIEMPRE_PROHIBIDAS = new Set([
  'authorization',
  'cookie',
  'set-cookie',
  'x-api-key',
  'proxy-authorization',
  'x-csrf-token',
  'x-xsrf-token',
]);

const CLAVE_SENSIBLE =
  /(password|passwd|clave|contrasena|contraseña|secret|secreto|token|bearer|jwt|session|sesion|sesión|hash|api[-_]?key|private[-_]?key|credential)/i;

const PATRON_BEARER = /\bBearer\s+[A-Za-z0-9._~+/-]+=*/gi;
const PATRON_JWT = /\beyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{6,}\b/g;
const PATRON_ASIGNACION_SECRETA =
  /((?:password|passwd|clave|secret|token|api[-_]?key|authorization|cookie)\s*["']?\s*[:=]\s*["']?)([^\s"'&,;}{]+)/gi;

export const MARCA_REDACTADO = '[REDACTADO]';

/**
 * Conserva solo cabeceras explícitamente permitidas como contexto del proyecto
 * (por ejemplo `ceiba-empresa` o `x-tenant-id`) y redacta o descarta siempre
 * cualquier cabecera de autenticación o sesión.
 */
export function redactarCabeceras(
  cabeceras: Record<string, string | undefined>,
  permitidas: readonly string[] = [],
): Record<string, string> {
  const conjuntoPermitidas = new Set(permitidas.map((c) => c.trim().toLowerCase()).filter(Boolean));
  const resultado: Record<string, string> = {};

  for (const [nombre, valor] of Object.entries(cabeceras)) {
    if (valor === undefined) continue;
    const clave = nombre.trim().toLowerCase();
    if (CABECERAS_SIEMPRE_PROHIBIDAS.has(clave)) {
      resultado[clave] = MARCA_REDACTADO;
      continue;
    }
    if (conjuntoPermitidas.has(clave)) {
      resultado[clave] = redactarTexto(valor);
    }
  }

  return resultado;
}

/**
 * Ofusca tokens Bearer, JWT y asignaciones explícitas de claves sensibles en
 * texto plano (logs de consola, mensajes de error o descripciones de red).
 */
export function redactarTexto(texto: string): string {
  return texto
    .replace(PATRON_BEARER, `Bearer ${MARCA_REDACTADO}`)
    .replace(PATRON_JWT, MARCA_REDACTADO)
    .replace(PATRON_ASIGNACION_SECRETA, `$1${MARCA_REDACTADO}`);
}

/**
 * Copia recursivamente un valor ofuscando propiedades cuyos nombres parezcan
 * secretos y evitando ciclos infinitos.
 */
export function redactarObjeto<T>(valor: T, vistos = new WeakSet<object>()): T {
  if (typeof valor === 'string') {
    return redactarTexto(valor) as T;
  }
  if (valor === null || typeof valor !== 'object') {
    return valor;
  }
  if (vistos.has(valor)) {
    return '[CIRCULAR]' as T;
  }
  vistos.add(valor);

  if (Array.isArray(valor)) {
    return valor.map((item) => redactarObjeto(item, vistos)) as T;
  }

  const salida: Record<string, unknown> = {};
  for (const [clave, subvalor] of Object.entries(valor)) {
    if (CABECERAS_SIEMPRE_PROHIBIDAS.has(clave.toLowerCase()) || CLAVE_SENSIBLE.test(clave)) {
      salida[clave] = MARCA_REDACTADO;
    } else {
      salida[clave] = redactarObjeto(subvalor, vistos);
    }
  }
  return salida as T;
}

import { z } from 'zod';

export const esquemaModoDeQa = z.enum(['frio', 'replay', 'maqueta', 'voz']);
export type ModoDeQa = z.infer<typeof esquemaModoDeQa>;

export const esquemaTipoDeReporte = z.enum(['error', 'mejora', 'layout', 'transicion']);
export type TipoDeReporte = z.infer<typeof esquemaTipoDeReporte>;

export const esquemaRect = z.object({
  x: z.number(),
  y: z.number(),
  width: z.number(),
  height: z.number(),
});
export type RectElemento = z.infer<typeof esquemaRect>;

export const esquemaOrigenDeCodigo = z.object({
  archivo: z.string().optional(),
  linea: z.number().int().positive().optional(),
  componente: z.string().optional(),
  fuente: z.enum(['data-qa-origen', 'react-fiber', 'vue', 'svelte', 'dom']),
});
export type OrigenDeCodigo = z.infer<typeof esquemaOrigenDeCodigo>;

export const esquemaRadiografiaElemento = z.object({
  selector: z.string(),
  etiqueta: z.string(),
  texto: z.string().max(400),
  rect: esquemaRect,
  atributosClave: z
    .object({
      id: z.string().optional(),
      role: z.string().optional(),
      ariaLabel: z.string().optional(),
      dataTestId: z.string().optional(),
      dataState: z.string().optional(),
      name: z.string().optional(),
    })
    .default({}),
  estilosComputados: z
    .object({
      display: z.string().optional(),
      position: z.string().optional(),
      color: z.string().optional(),
      backgroundColor: z.string().optional(),
      fontSize: z.string().optional(),
      padding: z.string().optional(),
      margin: z.string().optional(),
      gap: z.string().optional(),
      zIndex: z.string().optional(),
      flexDirection: z.string().optional(),
      gridTemplateColumns: z.string().optional(),
    })
    .default({}),
  origen: esquemaOrigenDeCodigo,
  arbolComponentes: z.array(z.string()).default([]),
});
export type RadiografiaElemento = z.infer<typeof esquemaRadiografiaElemento>;

export const esquemaPinAnotado = z.object({
  numero: z.number().int().positive(),
  x: z.number(),
  y: z.number(),
  nota: z.string(),
  elemento: esquemaRadiografiaElemento.optional(),
});
export type PinAnotado = z.infer<typeof esquemaPinAnotado>;

export const esquemaOperacionMaqueta = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('mover'),
    elemento: esquemaRadiografiaElemento,
    desde: z.string(),
    hacia: z.string(),
    posicion: z.enum(['antes', 'despues', 'dentro']),
    rectAntes: esquemaRect,
    rectDespues: esquemaRect,
  }),
  z.object({
    tipo: z.literal('tamano'),
    elemento: esquemaRadiografiaElemento,
    ancho: z.enum(['auto', '50%', '100%']),
    columnas: z.string().optional(),
  }),
  z.object({
    tipo: z.literal('contenedor'),
    elemento: esquemaRadiografiaElemento,
    direccion: z.enum(['row', 'column']).optional(),
    alineacion: z.enum(['flex-start', 'center', 'flex-end', 'space-between']).optional(),
    gap: z.string().optional(),
  }),
  z.object({
    tipo: z.literal('ocultar'),
    elemento: esquemaRadiografiaElemento,
  }),
  z.object({
    tipo: z.literal('texto'),
    elemento: esquemaRadiografiaElemento,
    antes: z.string(),
    despues: z.string(),
  }),
]);
export type OperacionMaqueta = z.infer<typeof esquemaOperacionMaqueta>;

export const esquemaElementoSenalado = z.object({
  tMs: z.number(),
  gesto: z.enum(['cursor', 'clic', 'trazo', 'area']),
  pinNumero: z.number().int().positive().optional(),
  x: z.number(),
  y: z.number(),
  area: esquemaRect.optional(),
  elemento: esquemaRadiografiaElemento,
  elementosEnArea: z.array(esquemaRadiografiaElemento).default([]),
});
export type ElementoSenalado = z.infer<typeof esquemaElementoSenalado>;

export const esquemaOrigenMarcaDeVoz = z.enum(['navegador', 'servidor', 'usuario']);
export type OrigenMarcaDeVoz = z.infer<typeof esquemaOrigenMarcaDeVoz>;

export const esquemaMarcaDeVoz = z.object({
  tInicioMs: z.number(),
  tFinMs: z.number(),
  texto: z.string(),
  origen: esquemaOrigenMarcaDeVoz.optional(),
  elementosSenalados: z.array(esquemaElementoSenalado).default([]),
});
export type MarcaDeVoz = z.infer<typeof esquemaMarcaDeVoz>;

export const esquemaEventoTelemetria = z.discriminatedUnion('tipo', [
  z.object({
    tipo: z.literal('red'),
    tMs: z.number(),
    metodo: z.string(),
    url: z.string(),
    estado: z.number().int().optional(),
    duracionMs: z.number().optional(),
    cabecerasContexto: z.record(z.string(), z.string()).default({}),
    error: z.string().optional(),
  }),
  z.object({
    tipo: z.literal('consola'),
    tMs: z.number(),
    nivel: z.enum(['error', 'warn']),
    mensaje: z.string(),
  }),
  z.object({
    tipo: z.literal('recarga'),
    tMs: z.number(),
    url: z.string(),
  }),
  z.object({
    tipo: z.literal('navegacion'),
    tMs: z.number(),
    url: z.string(),
  }),
  z.object({
    tipo: z.literal('clic'),
    tMs: z.number(),
    x: z.number(),
    y: z.number(),
    elemento: esquemaRadiografiaElemento.optional(),
  }),
]);
export type EventoTelemetria = z.infer<typeof esquemaEventoTelemetria>;

export const esquemaAdjuntosDeReporte = z.object({
  capturaPng: z.string().optional(),
  capturaLimpiaPng: z.string().optional(),
  antesPng: z.string().optional(),
  despuesPng: z.string().optional(),
  videoWebm: z.string().optional(),
  audioWebm: z.string().optional(),
  audioOgg: z.string().optional(),
  fotogramasPng: z.array(z.string()).default([]),
});
export type AdjuntosDeReporte = z.infer<typeof esquemaAdjuntosDeReporte>;

export const esquemaViewport = z.object({
  ancho: z.number().int().positive(),
  alto: z.number().int().positive(),
  escala: z.number().positive().default(1),
});
export type Viewport = z.infer<typeof esquemaViewport>;

export const esquemaReporteDeQa = z.object({
  id: z.string().min(4).max(120),
  creadoEn: z.string(),
  modo: esquemaModoDeQa,
  titulo: z.string().min(1).max(200),
  descripcion: z.string().max(10_000).default(''),
  tipo: esquemaTipoDeReporte.default('error'),
  url: z.string(),
  viewport: esquemaViewport,
  userAgent: z.string().default(''),
  proyectoId: z.string().default('sin-proyecto'),
  cabecerasContexto: z.record(z.string(), z.string()).default({}),
  pines: z.array(esquemaPinAnotado).default([]),
  operacionesMaqueta: z.array(esquemaOperacionMaqueta).default([]),
  marcasDeVoz: z.array(esquemaMarcaDeVoz).default([]),
  senalesDeVoz: z.array(esquemaElementoSenalado).default([]),
  inicioGrabacionMs: z.number().optional(),
  telemetria: z.array(esquemaEventoTelemetria).default([]),
  adjuntos: esquemaAdjuntosDeReporte.default({ fotogramasPng: [] }),
  recorteReplay: z
    .object({
      inicioSeg: z.number().min(0),
      finSeg: z.number().min(0),
    })
    .optional(),
});
export type ReporteDeQa = z.infer<typeof esquemaReporteDeQa>;

export const esquemaSolicitudReportar = z.object({
  reporte: esquemaReporteDeQa.omit({ adjuntos: true }),
  adjuntosBase64: z
    .object({
      capturaPng: z.string().optional(),
      capturaLimpiaPng: z.string().optional(),
      antesPng: z.string().optional(),
      despuesPng: z.string().optional(),
      videoWebm: z.string().optional(),
      audioWebm: z.string().optional(),
    })
    .default({}),
});
export type SolicitudReportar = z.infer<typeof esquemaSolicitudReportar>;

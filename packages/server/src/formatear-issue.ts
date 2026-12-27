import type { OperacionMaqueta, RadiografiaElemento, ReporteDeQa } from '@mesa-qa/shared';

function formatearOrigen(el?: RadiografiaElemento): string {
  if (!el) return '_sin elemento_';
  const partes: string[] = [];
  if (el.origen.archivo) {
    partes.push(
      el.origen.linea ? `\`${el.origen.archivo}:${el.origen.linea}\`` : `\`${el.origen.archivo}\``,
    );
  }
  if (el.origen.componente) partes.push(`\`<${el.origen.componente}>\``);
  if (partes.length === 0) partes.push(`\`${el.selector}\``);
  return `${partes.join(' · ')} (${el.origen.fuente})`;
}

function formatearOperacion(op: OperacionMaqueta): string {
  const ref = formatearOrigen(op.elemento);
  switch (op.tipo) {
    case 'mover':
      return `- **MOVER** ${ref} — desde \`${op.desde}\` hacia **${op.posicion}** de \`${op.hacia}\` (de \`${Math.round(op.rectAntes.x)},${Math.round(op.rectAntes.y)}\` → \`${Math.round(op.rectDespues.x)},${Math.round(op.rectDespues.y)}\`)`;
    case 'tamano':
      return `- **TAMAÑO** ${ref} — ancho: \`${op.ancho}\`${op.columnas ? `, columnas: \`${op.columnas}\`` : ''}`;
    case 'contenedor': {
      const cambios = [
        op.direccion ? `dirección: \`${op.direccion}\`` : '',
        op.alineacion ? `alineación: \`${op.alineacion}\`` : '',
        op.gap ? `gap: \`${op.gap}\`` : '',
      ].filter(Boolean);
      return `- **CONTENEDOR** ${ref} — ${cambios.join(', ')}`;
    }
    case 'ocultar':
      return `- **OCULTAR** ${ref} (texto: "${op.elemento.texto.slice(0, 60)}")`;
    case 'texto':
      return `- **TEXTO** ${ref} — de \`"${op.antes}"\` a \`"${op.despues}"\``;
  }
}

function formatearTiempoRelativo(ms: number, baseMs: number): string {
  const seg = Math.max(0, (ms - baseMs) / 1000);
  const mins = Math.floor(seg / 60);
  const rest = (seg % 60).toFixed(1).padStart(4, '0');
  return `${String(mins).padStart(2, '0')}:${rest}`;
}

const ETIQUETA_MODO: Record<ReporteDeQa['modo'], string> = {
  frio: 'Disparo en Frío (`Alt+C`)',
  replay: 'Replay 30 s (`Alt+R`)',
  maqueta: 'Maqueta en Vivo (`Alt+M`)',
  voz: 'Señalar y Hablar (`Alt+V`)',
};

export interface ContextoFormateo {
  carpetaLocal: string;
  repo?: string;
  mediaRelease?: string;
  assetsSubidos?: string[];
}

export function formatearIssueMarkdown(
  reporte: ReporteDeQa,
  ctx: ContextoFormateo,
): string {
  const lineas: string[] = [];
  lineas.push(`## Reporte MesaDeQa — ${ETIQUETA_MODO[reporte.modo]}`);
  lineas.push('');
  lineas.push('| Campo | Valor |');
  lineas.push('|---|---|');
  lineas.push(`| **ID** | \`${reporte.id}\` |`);
  lineas.push(`| **Proyecto** | \`${reporte.proyectoId}\` |`);
  lineas.push(`| **Tipo** | \`${reporte.tipo}\` |`);
  lineas.push(`| **URL** | \`${reporte.url}\` |`);
  lineas.push(
    `| **Viewport** | \`${reporte.viewport.ancho}x${reporte.viewport.alto} @${reporte.viewport.escala}x\` |`,
  );
  lineas.push(`| **Fecha** | \`${reporte.creadoEn}\` |`);
  for (const [clave, valor] of Object.entries(reporte.cabecerasContexto)) {
    lineas.push(`| **Contexto \`${clave}\`** | \`${valor}\` |`);
  }
  if (reporte.recorteReplay) {
    lineas.push(
      `| **Recorte replay** | \`${reporte.recorteReplay.inicioSeg.toFixed(1)}s → ${reporte.recorteReplay.finSeg.toFixed(1)}s\` |`,
    );
  }
  lineas.push('');

  if (reporte.descripcion.trim()) {
    lineas.push('### Descripción');
    lineas.push(reporte.descripcion.trim());
    lineas.push('');
  }

  if (reporte.pines.length > 0) {
    lineas.push('### Pines anotados');
    lineas.push('| # | Posición | Origen / Componente | Selector | Nota |');
    lineas.push('|---|---|---|---|---|');
    for (const pin of reporte.pines) {
      const sel = pin.elemento ? `\`${pin.elemento.selector.slice(0, 80)}\`` : '—';
      const nota = pin.nota.replaceAll('|', '\\|').replaceAll('\n', ' ');
      lineas.push(
        `| **${pin.numero}** | \`${Math.round(pin.x)}, ${Math.round(pin.y)}\` | ${formatearOrigen(pin.elemento)} | ${sel} | ${nota || '—'} |`,
      );
    }
    lineas.push('');

    const conEstilos = reporte.pines.filter((p) => p.elemento && Object.keys(p.elemento.estilosComputados).length > 0);
    if (conEstilos.length > 0) {
      lineas.push('<details><summary>Radiografía CSS y árbol de componentes</summary>');
      lineas.push('');
      for (const pin of conEstilos) {
        const el = pin.elemento;
        if (!el) continue;
        lineas.push(`- **Pin ${pin.numero}** (\`${el.etiqueta}\`): árbol \`${el.arbolComponentes.join(' > ') || '—'}\``);
        if (el.texto) lineas.push(`  - Texto: \`${el.texto.slice(0, 120)}\``);
        lineas.push(`  - Estilos: \`${JSON.stringify(el.estilosComputados)}\``);
      }
      lineas.push('');
      lineas.push('</details>');
      lineas.push('');
    }
  }

  if (reporte.operacionesMaqueta.length > 0) {
    lineas.push('### Diff estructural de Maqueta en Vivo');
    for (const op of reporte.operacionesMaqueta) {
      lineas.push(formatearOperacion(op));
    }
    lineas.push('');
  }

  if (reporte.marcasDeVoz.length > 0) {
    const baseMs = Math.min(...reporte.marcasDeVoz.map((m) => m.tInicioMs));
    lineas.push('### Transcripción sincronizada con componentes señalados');
    for (const marca of reporte.marcasDeVoz) {
      lineas.push(
        `- **\`[${formatearTiempoRelativo(marca.tInicioMs, baseMs)} - ${formatearTiempoRelativo(marca.tFinMs, baseMs)}]\`** "${marca.texto}"`,
      );
      const unicos = new Set<string>();
      for (const sen of marca.elementosSenalados) {
        const prefijo =
          sen.gesto === 'area'
            ? `Área${sen.pinNumero ? ` ${sen.pinNumero}` : ''} ▭ [${Math.round(sen.area?.width ?? 0)}×${Math.round(sen.area?.height ?? 0)}]`
            : sen.gesto === 'clic' && sen.pinNumero
              ? `Pin ${sen.pinNumero}`
              : sen.gesto;
        if (sen.gesto === 'area' && sen.elementosEnArea.length > 0) {
          const claveArea = `${prefijo}:${sen.elementosEnArea.map((e) => e.selector).join(',')}`;
          if (unicos.has(claveArea)) continue;
          unicos.add(claveArea);
          const resumen = sen.elementosEnArea.map((e) => formatearOrigen(e)).join(', ');
          lineas.push(`  - ↳ *(${prefijo})* ${resumen}`);
        } else {
          const clave = `${prefijo}:${formatearOrigen(sen.elemento)}`;
          if (unicos.has(clave)) continue;
          unicos.add(clave);
          lineas.push(`  - ↳ *(${prefijo})* ${formatearOrigen(sen.elemento)}`);
        }
      }
    }
    if (reporte.adjuntos.audioOgg) {
      lineas.push('');
      lineas.push('> Audio separado disponible (`audio.ogg`): si algún tramo no se transcribió, el agente en `triaje-qa` puede escucharlo y cruzarlo con `senalesDeVoz` en `reporte.json`.');
    }
    lineas.push('');
  } else if (reporte.senalesDeVoz.length > 0) {
    lineas.push('### Señales capturadas durante la explicación de voz');
    for (const sen of reporte.senalesDeVoz) {
      const etiqueta =
        sen.gesto === 'area'
          ? `Área${sen.pinNumero ? ` ${sen.pinNumero}` : ''} ▭`
          : sen.pinNumero
            ? `Pin ${sen.pinNumero}`
            : sen.gesto;
      if (sen.gesto === 'area' && sen.elementosEnArea.length > 0) {
        lineas.push(`- **${etiqueta}:** ${sen.elementosEnArea.map((e) => formatearOrigen(e)).join(', ')}`);
      } else {
        lineas.push(`- **${etiqueta}:** ${formatearOrigen(sen.elemento)}`);
      }
    }
    lineas.push('');
  }

  const erroresConsola = reporte.telemetria.filter((e) => e.tipo === 'consola');
  const peticiones = reporte.telemetria.filter((e) => e.tipo === 'red');
  const recargas = reporte.telemetria.filter((e) => e.tipo === 'recarga');

  if (peticiones.length > 0 || erroresConsola.length > 0 || recargas.length > 0) {
    lineas.push('### Telemetría reciente (redactada)');
    if (recargas.length > 0) {
      lineas.push(`- **Recargas (` + '`F5`' + `):** ${recargas.length}`);
    }
    const fallidas = peticiones.filter((p) => p.estado === undefined || p.estado >= 400);
    if (fallidas.length > 0) {
      lineas.push(`- **Peticiones con error (${fallidas.length}):**`);
      for (const p of fallidas.slice(-10)) {
        lineas.push(
          `  - \`${p.metodo} ${p.url}\` → **${p.estado ?? p.error ?? 'sin respuesta'}** (${Math.round(p.duracionMs ?? 0)} ms)`,
        );
      }
    } else if (peticiones.length > 0) {
      lineas.push(`- **Últimas peticiones (${Math.min(peticiones.length, 6)}/${peticiones.length}):**`);
      for (const p of peticiones.slice(-6)) {
        lineas.push(`  - \`${p.metodo} ${p.url}\` → \`${p.estado ?? '?'}\` (${Math.round(p.duracionMs ?? 0)} ms)`);
      }
    }
    if (erroresConsola.length > 0) {
      lineas.push(`- **Consola (${erroresConsola.length}):**`);
      for (const c of erroresConsola.slice(-10)) {
        lineas.push(`  - [${c.nivel}] \`${c.mensaje.slice(0, 260).replaceAll('\n', ' ')}\``);
      }
    }
    lineas.push('');
  }

  lineas.push('### Evidencias');
  lineas.push(`- **Copia local:** \`${ctx.carpetaLocal}\``);
  if (ctx.assetsSubidos && ctx.assetsSubidos.length > 0 && ctx.repo && ctx.mediaRelease) {
    lineas.push(`- **Release privado:** \`${ctx.repo}\` › \`${ctx.mediaRelease}\``);
    for (const nombre of ctx.assetsSubidos) {
      lineas.push(`  - \`${nombre}\``);
    }
    lineas.push('');
    lineas.push('```bash');
    lineas.push(
      `gh release download ${ctx.mediaRelease} -R ${ctx.repo} -p "${reporte.id}-*" -D .ai-workspace/scratch/triaje-qa/${reporte.id}`,
    );
    lineas.push('```');
  } else {
    lineas.push('- *(Sin adjuntos remotos; disponibles en la copia local)*');
  }

  return `${lineas.join('\n')}\n`;
}

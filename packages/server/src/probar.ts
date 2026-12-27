import { execFile } from 'node:child_process';
import { existsSync, rmSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { esquemaSolicitudReportar, redactarTexto } from '@mesa-qa/shared';
import { cargarConfig, carpetaRespaldoDelProyecto, rutaConfigGlobal } from './config.js';
import { consultarEstadoProjectV2, ghDisponible, publicarEnGithub } from './destinos/github.js';
import { guardarReporteLocal } from './destinos/local.js';
import { formatearIssueMarkdown } from './formatear-issue.js';
import { autodetectarProyectoDesdeRepo } from './resolver-repo.js';

const execFileAsync = promisify(execFile);

export interface OpcionesProbar {
  ruta?: string;
  rutaConfig?: string;
  real?: boolean;
  borrar?: boolean;
}

export interface ResultadoProbar {
  ok: boolean;
  modo: 'simular' | 'real';
  proyectoId: string;
  destino: string;
  redaccionOk: boolean;
  tableroOk?: boolean;
  markdownBytes: number;
  issueUrl?: string;
  issueNumero?: number;
  carpetaLocal?: string;
  repoGithub?: string;
  mediaRelease?: string;
  assetsSubidos?: string[];
  borrado?: boolean;
  comandosLimpieza?: string[];
  advertencia?: string;
}

export async function borrarPruebaReal(args: {
  repoGithub?: string;
  mediaRelease?: string;
  issueNumero?: number;
  assetsSubidos?: readonly string[];
  carpetaLocal?: string;
}): Promise<void> {
  if (args.repoGithub) {
    if (args.issueNumero) {
      await execFileAsync('gh', ['issue', 'delete', String(args.issueNumero), '-R', args.repoGithub, '--yes'], {
        timeout: 20_000,
      }).catch(() => undefined);
    }
    if (args.mediaRelease) {
      for (const asset of args.assetsSubidos ?? []) {
        await execFileAsync(
          'gh',
          ['release', 'delete-asset', args.mediaRelease, asset, '-R', args.repoGithub, '--yes'],
          { timeout: 20_000 },
        ).catch(() => undefined);
      }
    }
  }
  if (args.carpetaLocal && existsSync(args.carpetaLocal)) {
    rmSync(args.carpetaLocal, { recursive: true, force: true });
  }
}

export async function ejecutarPruebaQa(opciones: OpcionesProbar = {}): Promise<ResultadoProbar> {
  const ruta = resolve(opciones.ruta ?? process.cwd());
  const config = cargarConfig(opciones.rutaConfig ?? rutaConfigGlobal());
  const proyecto = await autodetectarProyectoDesdeRepo(ruta, undefined, { config });

  const idPrueba = `qa-prueba-${Date.now()}`;
  const solicitudCruda = {
    reporte: {
      id: idPrueba,
      creadoEn: new Date().toISOString(),
      modo: 'frio' as const,
      titulo: '[PRUEBA MesaDeQa] Verificación del recorrido completo',
      descripcion: 'Reporte de prueba con secreto Bearer TOKEN_FALSO_DE_PRUEBA que debe redactarse.',
      tipo: 'error' as const,
      url: proyecto.origenes[0] ?? 'http://localhost:5173',
      viewport: { ancho: 1280, alto: 720, escala: 1 },
      userAgent: 'MesaDeQa-CLI-Probar',
      proyectoId: proyecto.id,
      cabecerasContexto: {},
      pines: [],
      operacionesMaqueta: [],
      marcasDeVoz: [],
      senalesDeVoz: [],
      telemetria: [],
    },
    adjuntosBase64: {},
  };

  const validada = esquemaSolicitudReportar.parse(solicitudCruda);
  const descripcionSegura = redactarTexto(validada.reporte.descripcion);
  const redaccionOk = !descripcionSegura.includes('TOKEN_FALSO_DE_PRUEBA');
  const markdown = formatearIssueMarkdown(
    {
      ...validada.reporte,
      descripcion: descripcionSegura,
      adjuntos: { fotogramasPng: [] },
    },
    { carpetaLocal: join(carpetaRespaldoDelProyecto(config, proyecto), idPrueba) },
  );

  if (!opciones.real) {
    let tableroOk: boolean | undefined;
    let advertencia: string | undefined;
    if (proyecto.destino.tipo === 'github' && proyecto.destino.project) {
      const hayGh = await ghDisponible();
      if (hayGh) {
        const estado = await consultarEstadoProjectV2(
          proyecto.destino.project.owner,
          proyecto.destino.project.number,
        ).catch(() => undefined);
        const col = proyecto.destino.project.columna;
        tableroOk = Boolean(estado?.options.some((o) => o.name.toLowerCase() === col.toLowerCase()));
        if (!tableroOk) {
          advertencia = `La columna "${col}" no se encontró en ${proyecto.destino.project.owner} Project #${proyecto.destino.project.number}.`;
        }
      } else {
        advertencia = 'gh no está autenticado; se omitió la consulta de solo lectura al tablero.';
      }
    }

    return {
      ok: redaccionOk && tableroOk !== false,
      modo: 'simular',
      proyectoId: proyecto.id,
      destino: proyecto.destino.tipo === 'github' ? proyecto.destino.repo : proyecto.destino.carpeta,
      redaccionOk,
      ...(tableroOk !== undefined ? { tableroOk } : {}),
      markdownBytes: Buffer.byteLength(markdown, 'utf8'),
      ...(advertencia ? { advertencia } : {}),
    };
  }

  // Modo --real: guarda en local y publica Issue real marcado como prueba.
  const carpetaBase = carpetaRespaldoDelProyecto(config, proyecto);
  const guardado = await guardarReporteLocal(
    carpetaBase,
    {
      reporte: { ...validada.reporte, descripcion: descripcionSegura },
      adjuntosBase64: validada.adjuntosBase64,
    },
    { politicaTranscripcion: 'ninguna' },
  );

  let issueUrl: string | undefined;
  let issueNumero: number | undefined;
  let assetsSubidos: string[] = [];
  let advertencia: string | undefined;
  const comandosLimpieza: string[] = [];

  if (proyecto.destino.tipo === 'github') {
    const pub = await publicarEnGithub(
      proyecto,
      guardado.reporteCompleto,
      guardado.carpetaLocal,
      guardado.archivosBinarios,
    );
    issueUrl = pub.issueUrl;
    issueNumero = pub.issueNumero;
    assetsSubidos = pub.assetsSubidos;
    advertencia = pub.advertencia;

    if (issueNumero) {
      comandosLimpieza.push(`gh issue delete ${issueNumero} -R ${proyecto.destino.repo} --yes`);
    }
    for (const asset of assetsSubidos) {
      comandosLimpieza.push(
        `gh release delete-asset ${proyecto.destino.mediaRelease} "${asset}" -R ${proyecto.destino.repo} --yes`,
      );
    }
  }
  comandosLimpieza.push(`rm -rf "${guardado.carpetaLocal}"`);

  let borrado = false;
  if (opciones.borrar) {
    await borrarPruebaReal({
      repoGithub: proyecto.destino.tipo === 'github' ? proyecto.destino.repo : undefined,
      mediaRelease: proyecto.destino.tipo === 'github' ? proyecto.destino.mediaRelease : undefined,
      issueNumero,
      assetsSubidos,
      carpetaLocal: guardado.carpetaLocal,
    });
    borrado = true;
  }

  return {
    ok: redaccionOk,
    modo: 'real',
    proyectoId: proyecto.id,
    destino: proyecto.destino.tipo === 'github' ? proyecto.destino.repo : proyecto.destino.carpeta,
    redaccionOk,
    markdownBytes: Buffer.byteLength(markdown, 'utf8'),
    ...(issueUrl ? { issueUrl } : {}),
    ...(issueNumero ? { issueNumero } : {}),
    carpetaLocal: guardado.carpetaLocal,
    ...(proyecto.destino.tipo === 'github'
      ? { repoGithub: proyecto.destino.repo, mediaRelease: proyecto.destino.mediaRelease }
      : {}),
    assetsSubidos,
    borrado,
    comandosLimpieza,
    ...(advertencia ? { advertencia } : {}),
  };
}

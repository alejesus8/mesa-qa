import { execFile } from 'node:child_process';
import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { promisify } from 'node:util';
import { cargarConfig, rutaConfigGlobal, type ProyectoQa } from './config.js';
import { consultarEstadoProjectV2, ghDisponible } from './destinos/github.js';
import { evaluarCopiaExtension } from './extension-cli.js';
import { obtenerInfoCompilacion } from './info-compilacion.js';
import { ffmpegDisponible } from './procesar-video.js';
import { autodetectarProyectoDesdeRepo, inspeccionarGitRepo } from './resolver-repo.js';
import { modeloWhisperDescargado } from './whisper-local.js';

const execFileAsync = promisify(execFile);

export type EstadoCheck = 'ok' | 'aviso' | 'error' | 'omitido';

export interface CheckDiagnostico {
  nombre: string;
  estado: EstadoCheck;
  detalle: string;
  causa?: string;
  arreglo?: string;
}

export interface ResultadoDiagnostico {
  ok: boolean;
  version: string;
  commit: string;
  ruta: string;
  checks: CheckDiagnostico[];
}

export interface OpcionesDiagnostico {
  ruta?: string;
  rutaConfig?: string;
  consultarTablero?: (owner: string, number: number) => Promise<boolean>;
  verificarGh?: () => Promise<boolean>;
  verificarFfmpeg?: () => Promise<boolean>;
}

function buscarArchivoVite(raiz: string): string | undefined {
  const candidatos = [
    'vite.config.ts',
    'vite.config.mts',
    'vite.config.js',
    'vite.config.mjs',
    'apps/web/vite.config.ts',
    'apps/web/vite.config.js',
  ];
  for (const rel of candidatos) {
    const abs = join(raiz, rel);
    if (existsSync(abs)) return abs;
  }
  const appsDir = join(raiz, 'apps');
  if (existsSync(appsDir)) {
    try {
      for (const entrada of readdirSync(appsDir)) {
        for (const nom of ['vite.config.ts', 'vite.config.js', 'vite.config.mts']) {
          const abs = join(appsDir, entrada, nom);
          if (existsSync(abs)) return abs;
        }
      }
    } catch {
      // Ignorar si no es legible.
    }
  }
  return undefined;
}

async function revisarTableroPorDefecto(owner: string, number: number): Promise<{ ok: boolean; columnas: string[] }> {
  const estado = await consultarEstadoProjectV2(owner, number);
  if (!estado) return { ok: false, columnas: [] };
  return { ok: true, columnas: estado.options.map((o) => o.name) };
}

export async function ejecutarDiagnostico(
  opciones: OpcionesDiagnostico = {},
): Promise<ResultadoDiagnostico> {
  const ruta = resolve(opciones.ruta ?? process.cwd());
  const rutaConfig = opciones.rutaConfig ?? rutaConfigGlobal();
  const config = cargarConfig(rutaConfig);
  const info = obtenerInfoCompilacion();
  const checks: CheckDiagnostico[] = [];

  // 1) Node.js >= 22
  const major = Number.parseInt(process.versions.node.split('.')[0] ?? '0', 10);
  if (major >= 22) {
    checks.push({
      nombre: 'node',
      estado: 'ok',
      detalle: `Node.js v${process.versions.node}`,
    });
  } else {
    checks.push({
      nombre: 'node',
      estado: 'error',
      detalle: `Node.js v${process.versions.node}`,
      causa: 'MesaDeQa requiere Node.js >= 22.',
      arreglo: 'nvm install 24 && nvm use 24',
    });
  }

  // 2) ffmpeg
  const hayFfmpeg = await (opciones.verificarFfmpeg ?? ffmpegDisponible)();
  checks.push(
    hayFfmpeg
      ? { nombre: 'ffmpeg', estado: 'ok', detalle: 'ffmpeg disponible' }
      : {
          nombre: 'ffmpeg',
          estado: 'aviso',
          detalle: 'ffmpeg no encontrado',
          causa: 'Se necesita para Replay 30 s, fotogramas PNG y extracción de audio.ogg.',
          arreglo: 'sudo apt-get install -y ffmpeg   # o brew install ffmpeg',
        },
  );

  // 3) GitHub CLI (gh)
  const hayGh = await (opciones.verificarGh ?? ghDisponible)();
  checks.push(
    hayGh
      ? { nombre: 'gh', estado: 'ok', detalle: 'GitHub CLI autenticado' }
      : {
          nombre: 'gh',
          estado: 'aviso',
          detalle: 'gh no autenticado o ausente',
          causa: 'Solo necesario para subir reportes a GitHub Issues / Projects.',
          arreglo: 'gh auth login -s repo,project',
        },
  );

  // 4) Proyecto registrado / autodetectado
  const avisosRepo: string[] = [];
  const infoGit = await inspeccionarGitRepo(ruta);
  const proyectoDetectado: ProyectoQa = await autodetectarProyectoDesdeRepo(ruta, undefined, {
    config,
    avisar: (m) => avisosRepo.push(m),
  });
  const registradoEnConfig = avisosRepo.length === 0;
  checks.push(
    registradoEnConfig
      ? {
          nombre: 'proyecto',
          estado: 'ok',
          detalle: `${proyectoDetectado.id} (${proyectoDetectado.nombre}) → ${proyectoDetectado.destino.tipo} · transcripcion: ${proyectoDetectado.transcripcion}`,
        }
      : {
          nombre: 'proyecto',
          estado: 'aviso',
          detalle: `Sin registro explícito para ${infoGit.raizGit ?? ruta}`,
          causa: avisosRepo[0],
          arreglo: `mesa-qa init --ruta "${infoGit.raizGit ?? ruta}"${infoGit.repoGithub ? ` --repo "${infoGit.repoGithub}"` : ''}`,
        },
  );

  // 5) Tablero GitHub Project v2
  if (proyectoDetectado.destino.tipo === 'github' && proyectoDetectado.destino.project) {
    const { owner, number, columna } = proyectoDetectado.destino.project;
    if (!hayGh) {
      checks.push({
        nombre: 'tablero',
        estado: 'omitido',
        detalle: `${owner} Project #${number} (${columna})`,
        causa: 'gh no está autenticado para consultar el tablero.',
        arreglo: 'gh auth login -s repo,project',
      });
    } else if (opciones.consultarTablero) {
      const ok = await opciones.consultarTablero(owner, number).catch(() => false);
      checks.push(
        ok
          ? { nombre: 'tablero', estado: 'ok', detalle: `${owner} Project #${number} (${columna})` }
          : {
              nombre: 'tablero',
              estado: 'error',
              detalle: `No se pudo verificar ${owner} Project #${number}`,
              causa: 'El tablero o la columna no existen o faltan permisos project.',
              arreglo: `mesa-qa setup-github --repo "${proyectoDetectado.destino.repo}" --project-owner "${owner}" --project-number ${number} --columna "${columna}"`,
            },
      );
    } else {
      try {
        const resTablero = await revisarTableroPorDefecto(owner, number);
        const tieneCol = resTablero.columnas.some((c) => c.toLowerCase() === columna.toLowerCase());
        checks.push(
          resTablero.ok && tieneCol
            ? { nombre: 'tablero', estado: 'ok', detalle: `${owner} Project #${number} › ${columna}` }
            : {
                nombre: 'tablero',
                estado: 'error',
                detalle: resTablero.ok
                  ? `Falta la columna "${columna}" en ${owner} Project #${number}`
                  : `No se encontró el campo Status en ${owner} Project #${number}`,
                causa: 'Los reportes se crearán en GitHub pero fuera de la columna.',
                arreglo: `mesa-qa setup-github --repo "${proyectoDetectado.destino.repo}" --project-owner "${owner}" --project-number ${number} --columna "${columna}"`,
              },
        );
      } catch (err) {
        checks.push({
          nombre: 'tablero',
          estado: 'error',
          detalle: `Error consultando ${owner} Project #${number}`,
          causa: err instanceof Error ? err.message : String(err),
          arreglo: 'gh auth refresh -s project',
        });
      }
    }
  } else {
    checks.push({
      nombre: 'tablero',
      estado: 'omitido',
      detalle: 'Sin GitHub Project v2 configurado en el proyecto',
    });
  }

  // 6) Complemento de Vite
  const raizBuscar = infoGit.raizGit ?? ruta;
  const viteConfig = buscarArchivoVite(raizBuscar);
  if (!viteConfig) {
    checks.push({
      nombre: 'complemento',
      estado: 'omitido',
      detalle: 'Proyecto sin Vite (usa servidor global: mesa-qa serve)',
    });
  } else {
    const contenido = readFileSync(viteConfig, 'utf8');
    const usaCondicional = contenido.includes('mesaQaVitePlugin') || contenido.includes('.mesa-qa-app/packages/vite-plugin');
    if (usaCondicional) {
      checks.push({ nombre: 'complemento', estado: 'ok', detalle: `Configurado en ${viteConfig}` });
    } else {
      checks.push({
        nombre: 'complemento',
        estado: 'aviso',
        detalle: `Vite detectado (${viteConfig}) sin complemento MesaDeQa`,
        causa: 'Sin el complemento hay que encender `mesa-qa serve` aparte y se pierde Nivel 3.',
        arreglo: 'mesa-qa instalar --json   # muestra el bloque condicional seguro para vite.config.*',
      });
    }
  }

  // 7) Extensión y copia WSL -> Windows
  const estadoExt = evaluarCopiaExtension({ rutaConfig });
  if (!estadoExt.distExiste) {
    checks.push({
      nombre: 'extension',
      estado: 'error',
      detalle: `No existe ${estadoExt.rutaDist}`,
      causa: 'La extensión no está compilada.',
      arreglo: 'pnpm build',
    });
  } else if (estadoExt.desactualizada) {
    checks.push({
      nombre: 'extension',
      estado: 'aviso',
      detalle: 'Copia de la extensión desactualizada',
      causa: estadoExt.motivo,
      arreglo: estadoExt.arreglo,
    });
  } else if (estadoExt.esWsl && !estadoExt.copia) {
    checks.push({
      nombre: 'extension',
      estado: 'aviso',
      detalle: `Extensión compilada v${estadoExt.versionActual} (${estadoExt.commitActual}) en WSL sin copia Windows registrada`,
      causa: estadoExt.motivo,
      arreglo: estadoExt.arreglo,
    });
  } else {
    checks.push({
      nombre: 'extension',
      estado: 'ok',
      detalle: estadoExt.copia
        ? `Extensión v${estadoExt.copia.version} (${estadoExt.copia.commit}) en ${estadoExt.copia.ruta}`
        : `Extensión compilada v${estadoExt.versionActual} (${estadoExt.commitActual})`,
    });
  }

  // 8) Whisper local (solo si el proyecto usa transcripcion: "local")
  if (proyectoDetectado.transcripcion === 'local') {
    const tieneBin = Boolean(process.env.MESA_QA_WHISPER_BIN?.trim());
    const modeloListo = modeloWhisperDescargado(config.modeloWhisper);
    if (tieneBin) {
      checks.push({ nombre: 'whisper', estado: 'ok', detalle: 'Binario MESA_QA_WHISPER_BIN configurado' });
    } else if (modeloListo) {
      checks.push({
        nombre: 'whisper',
        estado: 'ok',
        detalle: `Whisper local "${config.modeloWhisper}" descargado y listo`,
      });
    } else {
      checks.push({
        nombre: 'whisper',
        estado: 'aviso',
        detalle: `Transcripción local activa sin modelo Whisper "${config.modeloWhisper}" descargado`,
        causa: 'Sin el modelo local, Alt+V graba el video y señales pero no transcribe tu voz.',
        arreglo: `mesa-qa descargar-whisper --modelo ${config.modeloWhisper}`,
      });
    }
  } else {
    checks.push({
      nombre: 'whisper',
      estado: 'omitido',
      detalle: `Política actual del proyecto: ${proyectoDetectado.transcripcion}`,
    });
  }

  // 9) Versiones (CLI/servidor vs extensión compilada vs @mesa-qa/vite)
  let ultimoCommitGit: string | undefined;
  try {
    const { stdout } = await execFileAsync('git', ['-C', raizBuscar, 'rev-parse', '--short', 'HEAD'], {
      timeout: 2000,
    });
    ultimoCommitGit = stdout.trim();
  } catch {
    ultimoCommitGit = undefined;
  }

  const desajustesVersion: string[] = [];
  const manifestExtPath = join(estadoExt.rutaDist, 'manifest.json');
  if (existsSync(manifestExtPath)) {
    try {
      const m = JSON.parse(readFileSync(manifestExtPath, 'utf8')) as { version?: string };
      if (m.version && m.version !== info.version) {
        desajustesVersion.push(`extensión v${m.version}`);
      }
    } catch {
      // Ignorar manifest ilegible.
    }
  }
  const vitePkgPath = join(estadoExt.rutaDist, '..', '..', 'vite-plugin', 'package.json');
  if (existsSync(vitePkgPath)) {
    try {
      const vp = JSON.parse(readFileSync(vitePkgPath, 'utf8')) as { version?: string };
      if (vp.version && vp.version !== info.version) {
        desajustesVersion.push(`@mesa-qa/vite v${vp.version}`);
      }
    } catch {
      // Ignorar package.json ilegible.
    }
  }

  if (desajustesVersion.length > 0) {
    checks.push({
      nombre: 'versiones',
      estado: 'aviso',
      detalle: `MesaDeQa v${info.version} (${info.commit}) no coincide con: ${desajustesVersion.join(', ')}`,
      causa: 'Hay artefactos compilados o paquetes con versión distinta.',
      arreglo: 'pnpm build',
    });
  } else {
    checks.push({
      nombre: 'versiones',
      estado: 'ok',
      detalle: `MesaDeQa v${info.version} (commit ${info.commit})${ultimoCommitGit ? ` · repo ${ultimoCommitGit}` : ''}`,
    });
  }

  const ok = !checks.some((c) => c.estado === 'error');
  return { ok, version: info.version, commit: info.commit, ruta, checks };
}

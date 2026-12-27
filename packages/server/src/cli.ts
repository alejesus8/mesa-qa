#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  agregarOActualizarProyecto,
  cargarConfig,
  cargarConfigLocalDeRepo,
  combinarProyectoConExistente,
  guardarConfig,
  rutaConfigGlobal,
  type CambiosInitProyecto,
  type DiferenciaCampo,
  type ProyectoQa,
} from './config.js';
import { prepararRepoGithub } from './destinos/github.js';
import {
  instalarSkillEnDestino,
  TODOS_LOS_AGENTES,
  type AgenteDestino,
} from './instalar-skill.js';
import { iniciarMcpStdio } from './mcp.js';
import { iniciarServidorMesaQa } from './servidor.js';

interface ArgsParseados {
  valores: Map<string, string[]>;
  banderas: Set<string>;
}

function parsearArgs(argv: readonly string[]): ArgsParseados {
  const valores = new Map<string, string[]>();
  const banderas = new Set<string>();

  for (let i = 0; i < argv.length; i += 1) {
    const token = argv[i] ?? '';
    if (!token.startsWith('--')) continue;
    const eq = token.indexOf('=');
    if (eq !== -1) {
      const clave = token.slice(2, eq);
      const valor = token.slice(eq + 1);
      valores.set(clave, [...(valores.get(clave) ?? []), valor]);
      continue;
    }
    const clave = token.slice(2);
    const siguiente = argv[i + 1];
    if (siguiente !== undefined && !siguiente.startsWith('--')) {
      valores.set(clave, [...(valores.get(clave) ?? []), siguiente]);
      i += 1;
    } else {
      banderas.add(clave);
    }
  }

  return { valores, banderas };
}

function primerValor(args: ArgsParseados, clave: string): string | undefined {
  return args.valores.get(clave)?.at(-1)?.trim();
}

function listaValores(args: ArgsParseados, clave: string): string[] {
  const crudos = args.valores.get(clave) ?? [];
  return crudos
    .flatMap((v) => v.split(','))
    .map((s) => s.trim())
    .filter(Boolean);
}

function normalizarIdProyecto(texto: string): string {
  return texto
    .toLowerCase()
    .replace(/[^a-z0-9-]+/g, '-')
    .replace(/^-+|-+$/g, '') || 'mi-app';
}

function imprimirCambiosProyecto(cambios: readonly DiferenciaCampo[]): void {
  if (cambios.length === 0) {
    console.log('Sin cambios respecto a la configuración existente.');
    return;
  }
  console.log('Cambios detectados:');
  for (const c of cambios) {
    if (c.antes === undefined) {
      console.log(`  + ${c.campo}: ${JSON.stringify(c.despues)}`);
    } else {
      console.log(`  ~ ${c.campo}: ${JSON.stringify(c.antes)} -> ${JSON.stringify(c.despues)}`);
    }
  }
}

function guardarProyecto(
  proyecto: ProyectoQa,
  cambios: readonly DiferenciaCampo[],
  opciones: { escribirLocal: boolean; simular: boolean },
): void {
  imprimirCambiosProyecto(cambios);
  if (opciones.simular) {
    console.log('[--simular] No se escribió ningún archivo de configuración.');
    return;
  }

  const config = cargarConfig();
  const actualizada = agregarOActualizarProyecto(config, proyecto);
  guardarConfig(actualizada);
  console.log(`Proyecto "${proyecto.nombre}" (${proyecto.id}) guardado en ${rutaConfigGlobal()}`);

  if (opciones.escribirLocal) {
    const archivoLocal = join(proyecto.rutaLocal, '.mesa-qa.json');
    writeFileSync(archivoLocal, `${JSON.stringify(proyecto, null, 2)}\n`, 'utf8');
    console.log(`Configuración local escrita en ${archivoLocal}`);
  }
}

async function comandoInit(argv: readonly string[]): Promise<void> {
  const args = parsearArgs(argv);
  const simular = args.banderas.has('simular');
  const escribirLocal = args.banderas.has('escribir-local');
  const configActual = cargarConfig();

  const noInteractivo =
    args.banderas.has('no-interactivo') ||
    args.valores.has('id') ||
    args.valores.has('origen') ||
    args.valores.has('repo') ||
    args.banderas.has('local') ||
    args.valores.has('local') ||
    args.valores.has('respaldo-local') ||
    simular;

  if (noInteractivo) {
    const rutaLocal = resolve(primerValor(args, 'ruta') || process.cwd());
    const id = normalizarIdProyecto(primerValor(args, 'id') || basename(rutaLocal));
    const existente = configActual.proyectos.find((p) => p.id === id);

    const nombre = args.valores.has('nombre') ? primerValor(args, 'nombre') : undefined;
    const origenes = args.valores.has('origen') ? listaValores(args, 'origen') : undefined;
    const cabecerasContexto = args.valores.has('cabecera')
      ? listaValores(args, 'cabecera').map((c) => c.toLowerCase())
      : undefined;
    const respaldoLocal = args.valores.has('respaldo-local')
      ? resolve(primerValor(args, 'respaldo-local') || '')
      : undefined;
    const transcripcionRaw = primerValor(args, 'transcripcion');
    if (
      transcripcionRaw !== undefined &&
      transcripcionRaw !== 'local' &&
      transcripcionRaw !== 'externa' &&
      transcripcionRaw !== 'ninguna'
    ) {
      throw new Error(
        `--transcripcion inválida: "${transcripcionRaw}". Usa: local | externa | ninguna`,
      );
    }
    const transcripcion = transcripcionRaw as 'local' | 'externa' | 'ninguna' | undefined;

    const repo = primerValor(args, 'repo');
    const etiqueta = primerValor(args, 'etiqueta');
    const mediaRelease = primerValor(args, 'release');
    const projectOwner = primerValor(args, 'project-owner');
    const projectNumberRaw = primerValor(args, 'project-number');
    const columna = primerValor(args, 'columna');
    const quiereLocal = args.banderas.has('local') || args.valores.has('local');
    const carpetaLocalArg = primerValor(args, 'local');

    let project: { owner: string; number: number; columna?: string } | undefined;
    if (projectOwner && projectNumberRaw) {
      const numero = Number.parseInt(projectNumberRaw, 10);
      if (!Number.isInteger(numero) || numero <= 0) {
        throw new Error(`--project-number inválido: ${projectNumberRaw}`);
      }
      project = { owner: projectOwner, number: numero, ...(columna ? { columna } : {}) };
    }

    let destino: CambiosInitProyecto['destino'];
    if (repo) {
      destino = {
        tipo: 'github',
        repo,
        ...(etiqueta ? { etiqueta } : {}),
        ...(mediaRelease ? { mediaRelease } : {}),
        ...(project ? { project } : {}),
      };
    } else if (quiereLocal) {
      destino = {
        tipo: 'local',
        ...(carpetaLocalArg ? { carpeta: resolve(carpetaLocalArg) } : {}),
      };
    } else if (project && existente?.destino.tipo === 'github') {
      destino = {
        tipo: 'github',
        repo: existente.destino.repo,
        ...(etiqueta ? { etiqueta } : {}),
        ...(mediaRelease ? { mediaRelease } : {}),
        project,
      };
    }

    const { proyecto, cambios } = combinarProyectoConExistente(existente, {
      id,
      ...(nombre ? { nombre } : {}),
      ...(args.valores.has('ruta') ? { rutaLocal } : {}),
      ...(origenes && origenes.length > 0 ? { origenes } : {}),
      ...(respaldoLocal ? { respaldoLocal } : {}),
      ...(cabecerasContexto !== undefined ? { cabecerasContexto } : {}),
      ...(transcripcion ? { transcripcion } : {}),
      ...(destino ? { destino } : {}),
    });

    guardarProyecto(proyecto, cambios, { escribirLocal, simular });
    return;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const cwd = process.cwd();
    const idSugerido = normalizarIdProyecto(basename(cwd));
    const id = normalizarIdProyecto((await rl.question(`ID del proyecto [${idSugerido}]: `)).trim() || idSugerido);
    const existente = configActual.proyectos.find((p) => p.id === id);

    const nombreDefault = existente?.nombre ?? id;
    const nombre = (await rl.question(`Nombre visible [${nombreDefault}]: `)).trim() || nombreDefault;
    const origenesDefault = (existente?.origenes ?? ['http://localhost:5173']).join(', ');
    const origenesRaw = (await rl.question(`Orígenes dev separados por coma [${origenesDefault}]: `)).trim();
    const origenes = (origenesRaw || origenesDefault)
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const repoDefault = existente?.destino.tipo === 'github' ? existente.destino.repo : '';
    const repoRaw = (
      await rl.question(`Repo GitHub (dueno/nombre, vacío para conservar o local) [${repoDefault || 'local'}]: `)
    ).trim();
    const repo = repoRaw || repoDefault;
    const cabecerasDefault = (existente?.cabecerasContexto ?? []).join(', ');
    const cabecerasRaw = (
      await rl.question(`Cabeceras de contexto permitidas (ej. x-tenant-id) [${cabecerasDefault}]: `)
    ).trim();
    const cabecerasContexto = cabecerasRaw
      ? cabecerasRaw.split(',').map((s) => s.trim().toLowerCase()).filter(Boolean)
      : existente?.cabecerasContexto ?? [];

    const { proyecto, cambios } = combinarProyectoConExistente(existente, {
      id,
      nombre,
      rutaLocal: existente?.rutaLocal ?? cwd,
      origenes,
      cabecerasContexto,
      destino: repo
        ? { tipo: 'github', repo }
        : { tipo: 'local', carpeta: existente?.destino.tipo === 'local' ? existente.destino.carpeta : join(cwd, '.mesa-qa', 'reportes') },
    });

    guardarProyecto(proyecto, cambios, { escribirLocal, simular });
  } finally {
    rl.close();
  }
}

async function comandoSetupGithub(argv: readonly string[]): Promise<void> {
  const args = parsearArgs(argv);
  const cwd = process.cwd();
  const local = cargarConfigLocalDeRepo(cwd);
  const global = cargarConfig();
  const coincidente = local ?? global.proyectos.find((p) => resolve(p.rutaLocal) === resolve(cwd));

  const repo =
    primerValor(args, 'repo') ??
    (coincidente?.destino.tipo === 'github' ? coincidente.destino.repo : undefined);
  if (!repo) {
    throw new Error(
      'Indica el repositorio con --repo <dueno/nombre> (o registra el proyecto antes con `mesa-qa init --repo ...`).',
    );
  }

  const etiqueta =
    primerValor(args, 'etiqueta') ??
    (coincidente?.destino.tipo === 'github' ? coincidente.destino.etiqueta : 'qa:entrada');
  const mediaRelease =
    primerValor(args, 'release') ??
    (coincidente?.destino.tipo === 'github' ? coincidente.destino.mediaRelease : '_qa-media');

  const projectOwner =
    primerValor(args, 'project-owner') ??
    (coincidente?.destino.tipo === 'github' ? coincidente.destino.project?.owner : undefined);
  const projectNumberRaw = primerValor(args, 'project-number');
  const projectNumber = projectNumberRaw
    ? Number.parseInt(projectNumberRaw, 10)
    : coincidente?.destino.tipo === 'github'
      ? coincidente.destino.project?.number
      : undefined;
  const columna =
    primerValor(args, 'columna') ??
    (coincidente?.destino.tipo === 'github' ? coincidente.destino.project?.columna : 'Bandeja QA') ??
    'Bandeja QA';

  const project =
    projectOwner && projectNumber && Number.isInteger(projectNumber) && projectNumber > 0
      ? { owner: projectOwner, number: projectNumber, columna }
      : undefined;

  const resultado = await prepararRepoGithub({ repo, etiqueta, mediaRelease, project });
  console.log(`Repositorio preparado: ${repo}`);
  console.log(`- Etiqueta: ${resultado.etiqueta} (asegurada)`);
  console.log(`- Release de media: ${resultado.mediaRelease} (asegurado)`);
  if (resultado.columnaEstado === 'no-solicitada') {
    console.log('- Project v2: no solicitado (pasa --project-owner y --project-number si usas tablero).');
  } else {
    console.log(`- Columna en Project v2: ${resultado.columnaEstado}${resultado.detalleColumna ? ` — ${resultado.detalleColumna}` : ''}`);
  }
}

function comandoInstalarSkill(argv: readonly string[]): void {
  const args = parsearArgs(argv);
  const soloProyecto = args.banderas.has('solo-proyecto');
  const destinoRaw = primerValor(args, 'destino');
  const destinoPersonalizado = destinoRaw ? resolve(destinoRaw) : undefined;
  const agenteRaw = (primerValor(args, 'agente') || 'todos').toLowerCase();
  const agentes: AgenteDestino[] =
    agenteRaw === 'todos'
      ? [...TODOS_LOS_AGENTES]
      : agenteRaw
          .split(',')
          .map((s) => s.trim())
          .filter((s): s is AgenteDestino => (TODOS_LOS_AGENTES as readonly string[]).includes(s));

  if (!destinoPersonalizado && agentes.length === 0) {
    throw new Error(
      `Agente no válido: "${agenteRaw}". Usa: antigravity | gemini | claude | codex | cursor | todos`,
    );
  }

  const proyectoArg = primerValor(args, 'proyecto');
  const proyectoDir = proyectoArg ? resolve(proyectoArg) : soloProyecto ? process.cwd() : undefined;
  const instalados = instalarSkillEnDestino({
    agentes,
    proyectoDir,
    soloProyecto,
    destinoPersonalizado,
  });
  console.log(`Skill triaje-qa instalada (${instalados.length} archivo(s)):`);
  for (const item of instalados) {
    console.log(`- [${item.agente} / ${item.ambito}] ${item.ruta}`);
  }
}

function imprimirAyuda(): void {
  console.log(`MesaDeQa CLI

Uso:
  mesa-qa serve                                  Arranca el servidor local en 127.0.0.1:4747
  mesa-qa init [opciones]                        Registra o actualiza un proyecto (conserva campos previos)
    --id <id> --nombre <nombre> --origen <url>
    --repo <dueno/repo> | --local [carpeta] --respaldo-local <dir>
    --etiqueta <qa:entrada> --release <_qa-media>
    --project-owner <owner> --project-number <n> --columna <"Bandeja QA">
    --cabecera <nombre> --transcripcion <local|externa|ninguna>
    --ruta <dir> --escribir-local --simular --no-interactivo
  mesa-qa setup-github [opciones]                Crea etiqueta, Release _qa-media y columna en Project v2
    --repo <dueno/repo> [--etiqueta ...] [--release ...]
    [--project-owner <owner> --project-number <n> --columna <"Bandeja QA">]
  mesa-qa instalar-skill [opciones]              Instala la skill triaje-qa para tu agente de IA
    --agente <antigravity|gemini|claude|codex|cursor|todos> [--proyecto <dir>]
    [--solo-proyecto] [--destino <carpeta>]
  mesa-qa proyectos                              Lista los proyectos registrados
  mesa-qa mcp                                    Inicia el servidor MCP por stdio`);
}

async function main(): Promise<void> {
  const comando = process.argv[2] ?? 'serve';
  const resto = process.argv.slice(3);

  if (comando === '--help' || comando === '-h' || comando === 'help') {
    imprimirAyuda();
    return;
  }

  if (comando === 'serve') {
    const { puerto, host } = await iniciarServidorMesaQa();
    const config = cargarConfig();
    console.log(`MesaDeQa escuchando en http://${host}:${puerto}`);
    console.log(`Configuración: ${rutaConfigGlobal()} (${config.proyectos.length} proyecto(s))`);
    return;
  }

  if (comando === 'mcp') {
    iniciarMcpStdio();
    return;
  }

  if (comando === 'proyectos') {
    const config = cargarConfig();
    console.log(`Configuración: ${rutaConfigGlobal()}`);
    if (config.proyectos.length === 0) {
      console.log('Sin proyectos registrados. Corre `mesa-qa init` dentro de un repo.');
      return;
    }
    for (const p of config.proyectos) {
      console.log(`- ${p.id} (${p.nombre}) → ${p.origenes.join(', ')} [${p.destino.tipo}]`);
    }
    return;
  }

  if (comando === 'init') {
    await comandoInit(resto);
    return;
  }

  if (comando === 'setup-github') {
    await comandoSetupGithub(resto);
    return;
  }

  if (comando === 'instalar-skill') {
    comandoInstalarSkill(resto);
    return;
  }

  console.error(`Comando desconocido: ${comando}. Usa: serve | init | proyectos | setup-github | instalar-skill | mcp`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

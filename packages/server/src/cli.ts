#!/usr/bin/env node
import { writeFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  agregarOActualizarProyecto,
  cargarConfig,
  cargarConfigLocalDeRepo,
  guardarConfig,
  rutaConfigGlobal,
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

function guardarProyecto(proyecto: ProyectoQa, escribirLocal: boolean): void {
  const config = cargarConfig();
  const actualizada = agregarOActualizarProyecto(config, proyecto);
  guardarConfig(actualizada);
  console.log(`Proyecto "${proyecto.nombre}" (${proyecto.id}) guardado en ${rutaConfigGlobal()}`);

  if (escribirLocal) {
    const archivoLocal = join(proyecto.rutaLocal, '.mesa-qa.json');
    writeFileSync(archivoLocal, `${JSON.stringify(proyecto, null, 2)}\n`, 'utf8');
    console.log(`Configuración local escrita en ${archivoLocal}`);
  }
}

async function comandoInit(argv: readonly string[]): Promise<void> {
  const args = parsearArgs(argv);
  const noInteractivo =
    args.banderas.has('no-interactivo') ||
    args.valores.has('id') ||
    args.valores.has('origen') ||
    args.valores.has('repo') ||
    args.banderas.has('local') ||
    args.valores.has('local');

  if (noInteractivo) {
    const rutaLocal = resolve(primerValor(args, 'ruta') || process.cwd());
    const id = normalizarIdProyecto(primerValor(args, 'id') || basename(rutaLocal));
    const nombre = primerValor(args, 'nombre') || id;
    const origenes = listaValores(args, 'origen');
    const origenesFinales = origenes.length > 0 ? origenes : ['http://localhost:5173'];
    const cabecerasContexto = listaValores(args, 'cabecera').map((c) => c.toLowerCase());
    const repo = primerValor(args, 'repo');
    const etiqueta = primerValor(args, 'etiqueta') || 'qa:entrada';
    const mediaRelease = primerValor(args, 'release') || '_qa-media';
    const projectOwner = primerValor(args, 'project-owner');
    const projectNumberRaw = primerValor(args, 'project-number');
    const columna = primerValor(args, 'columna') || 'Bandeja QA';
    const carpetaLocalArg = primerValor(args, 'local');

    let project: { owner: string; number: number; columna: string } | undefined;
    if (projectOwner && projectNumberRaw) {
      const numero = Number.parseInt(projectNumberRaw, 10);
      if (!Number.isInteger(numero) || numero <= 0) {
        throw new Error(`--project-number inválido: ${projectNumberRaw}`);
      }
      project = { owner: projectOwner, number: numero, columna };
    }

    const destino = repo
      ? {
          tipo: 'github' as const,
          repo,
          etiqueta,
          mediaRelease,
          ...(project ? { project } : {}),
        }
      : {
          tipo: 'local' as const,
          carpeta: resolve(carpetaLocalArg || join(rutaLocal, '.mesa-qa', 'reportes')),
        };

    guardarProyecto(
      { id, nombre, rutaLocal, origenes: origenesFinales, cabecerasContexto, destino },
      args.banderas.has('escribir-local'),
    );
    return;
  }

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const cwd = process.cwd();
    const idSugerido = normalizarIdProyecto(basename(cwd));
    const id = normalizarIdProyecto((await rl.question(`ID del proyecto [${idSugerido}]: `)).trim() || idSugerido);
    const nombre = (await rl.question(`Nombre visible [${id}]: `)).trim() || id;
    const origenesRaw = (await rl.question('Orígenes dev separados por coma [http://localhost:5173]: ')).trim();
    const origenes = (origenesRaw || 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const repo = (await rl.question('Repo GitHub (dueno/nombre, vacío para solo local): ')).trim();
    const cabecerasRaw = (
      await rl.question('Cabeceras de contexto permitidas (ej. x-tenant-id, vacío si ninguna): ')
    ).trim();
    const cabecerasContexto = cabecerasRaw
      .split(',')
      .map((s) => s.trim().toLowerCase())
      .filter(Boolean);

    const destino = repo
      ? {
          tipo: 'github' as const,
          repo,
          etiqueta: 'qa:entrada',
          mediaRelease: '_qa-media',
        }
      : {
          tipo: 'local' as const,
          carpeta: join(cwd, '.mesa-qa', 'reportes'),
        };

    guardarProyecto(
      { id, nombre, rutaLocal: cwd, origenes, cabecerasContexto, destino },
      args.banderas.has('escribir-local'),
    );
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
  const agenteRaw = (primerValor(args, 'agente') || 'todos').toLowerCase();
  const agentes: AgenteDestino[] =
    agenteRaw === 'todos'
      ? [...TODOS_LOS_AGENTES]
      : agenteRaw
          .split(',')
          .map((s) => s.trim())
          .filter((s): s is AgenteDestino => (TODOS_LOS_AGENTES as readonly string[]).includes(s));

  if (agentes.length === 0) {
    throw new Error(
      `Agente no válido: "${agenteRaw}". Usa: antigravity | gemini | claude | codex | cursor | todos`,
    );
  }

  const proyectoArg = primerValor(args, 'proyecto');
  const proyectoDir = proyectoArg ? resolve(proyectoArg) : undefined;
  const instalados = instalarSkillEnDestino({ agentes, proyectoDir });
  console.log(`Skill triaje-qa instalada (${instalados.length} archivo(s)):`);
  for (const item of instalados) {
    console.log(`- [${item.agente} / ${item.ambito}] ${item.ruta}`);
  }
}

function imprimirAyuda(): void {
  console.log(`MesaDeQa CLI

Uso:
  mesa-qa serve                                  Arranca el servidor local en 127.0.0.1:4747
  mesa-qa init [opciones]                        Registra un proyecto (interactivo o con flags)
    --id <id> --nombre <nombre> --origen <url>
    --repo <dueno/repo> | --local [carpeta]
    --etiqueta <qa:entrada> --release <_qa-media>
    --project-owner <owner> --project-number <n> --columna <"Bandeja QA">
    --cabecera <nombre> --ruta <dir> --escribir-local --no-interactivo
  mesa-qa setup-github [opciones]                Crea etiqueta, Release _qa-media y columna en Project v2
    --repo <dueno/repo> [--etiqueta ...] [--release ...]
    [--project-owner <owner> --project-number <n> --columna <"Bandeja QA">]
  mesa-qa instalar-skill [opciones]              Instala la skill triaje-qa para tu agente de IA
    --agente <antigravity|gemini|claude|codex|cursor|todos> [--proyecto <dir>]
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

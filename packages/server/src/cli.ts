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
import { ejecutarActualizar } from './actualizar.js';
import { prepararRepoGithub } from './destinos/github.js';
import { ejecutarDiagnostico } from './diagnostico.js';
import { copiarExtensionA, evaluarCopiaExtension } from './extension-cli.js';
import { obtenerInfoCompilacion } from './info-compilacion.js';
import { ejecutarInstalar } from './instalar.js';
import {
  instalarSkillEnDestino,
  registrarRutasSkillEnConfig,
  TODOS_LOS_AGENTES,
  type AgenteDestino,
} from './instalar-skill.js';
import { iniciarMcpStdio } from './mcp.js';
import { borrarPruebaReal, ejecutarPruebaQa } from './probar.js';
import { iniciarServidorMesaQa } from './servidor.js';
import { carpetaModelosWhisper, descargarModeloWhisper, MODELOS_WHISPER } from './whisper-local.js';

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
      transcripcionRaw !== 'navegador' &&
      transcripcionRaw !== 'externa' &&
      transcripcionRaw !== 'ninguna'
    ) {
      throw new Error(
        `--transcripcion inválida: "${transcripcionRaw}". Usa: local | navegador | externa | ninguna`,
      );
    }
    const transcripcion = transcripcionRaw as 'local' | 'navegador' | 'externa' | 'ninguna' | undefined;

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
  registrarRutasSkillEnConfig(instalados.map((i) => i.ruta));
  console.log(`Skill triaje-qa instalada (${instalados.length} archivo(s)):`);
  for (const item of instalados) {
    console.log(`- [${item.agente} / ${item.ambito}] ${item.ruta}`);
  }
}

async function comandoDiagnostico(argv: readonly string[]): Promise<void> {
  const args = parsearArgs(argv);
  const res = await ejecutarDiagnostico({
    ruta: primerValor(args, 'ruta'),
  });
  if (args.banderas.has('json')) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(`MesaDeQa v${res.version} (${res.commit}) — Diagnóstico en ${res.ruta}`);
    for (const c of res.checks) {
      const icono = c.estado === 'ok' ? '✓' : c.estado === 'aviso' ? '!' : c.estado === 'error' ? '✗' : '–';
      console.log(`  [${icono}] ${c.nombre}: ${c.detalle}`);
      if (c.causa) console.log(`      Causa: ${c.causa}`);
      if (c.arreglo) console.log(`      Arreglo: ${c.arreglo}`);
    }
  }
  if (!res.ok) process.exit(1);
}

async function comandoProbar(argv: readonly string[]): Promise<void> {
  const args = parsearArgs(argv);
  const real = args.banderas.has('real');
  const borrar = args.banderas.has('borrar');
  const res = await ejecutarPruebaQa({
    ruta: primerValor(args, 'ruta'),
    real,
    borrar,
  });
  if (args.banderas.has('json')) {
    console.log(JSON.stringify(res, null, 2));
  } else {
    console.log(`Prueba ${res.modo}: ${res.ok ? 'OK' : 'FALLÓ'} (${res.proyectoId} → ${res.destino})`);
    console.log(`- Redacción de secretos: ${res.redaccionOk ? 'OK' : 'FALLÓ'}`);
    console.log(`- Markdown generado: ${res.markdownBytes} bytes`);
    if (res.tableroOk !== undefined) console.log(`- Tablero Project v2: ${res.tableroOk ? 'OK' : 'NO ENCONTRADO'}`);
    if (res.issueUrl) console.log(`- Issue de prueba: ${res.issueUrl}`);
    if (res.advertencia) console.log(`- Advertencia: ${res.advertencia}`);
    if (res.comandosLimpieza && res.comandosLimpieza.length > 0 && !res.borrado) {
      if (real && !borrar && process.stdin.isTTY) {
        const rl = createInterface({ input: process.stdin, output: process.stdout });
        try {
          const resp = (
            await rl.question(
              `¿Borrar este reporte de prueba ahora${res.issueNumero ? ` (#${res.issueNumero} y adjuntos)` : ''}? [s/N]: `,
            )
          )
            .trim()
            .toLowerCase();
          if (resp === 's' || resp === 'si' || resp === 'sí' || resp === 'y') {
            await borrarPruebaReal({
              repoGithub: res.repoGithub,
              mediaRelease: res.mediaRelease,
              issueNumero: res.issueNumero,
              assetsSubidos: res.assetsSubidos,
              carpetaLocal: res.carpetaLocal,
            });
            res.borrado = true;
          }
        } finally {
          rl.close();
        }
      }
      if (!res.borrado) {
        console.log('Para borrar este reporte de prueba:');
        for (const cmd of res.comandosLimpieza) console.log(`  ${cmd}`);
      }
    }
    if (res.borrado) console.log('- Reporte de prueba borrado.');
  }
  if (!res.ok) process.exit(1);
}

async function comandoInstalar(argv: readonly string[]): Promise<void> {
  const args = parsearArgs(argv);
  const agenteRaw = primerValor(args, 'agente');
  const agentes = agenteRaw
    ? agenteRaw
        .split(',')
        .map((s) => s.trim())
        .filter((s): s is AgenteDestino => (TODOS_LOS_AGENTES as readonly string[]).includes(s))
    : undefined;
  const res = await ejecutarInstalar({
    ruta: primerValor(args, 'ruta'),
    aplicar: args.banderas.has('aplicar'),
    agentes,
    soloProyecto: args.banderas.has('solo-proyecto'),
    destinoSkill: primerValor(args, 'destino'),
    copiarExtension: primerValor(args, 'copiar-extension'),
  });
  if (args.banderas.has('json')) {
    console.log(JSON.stringify(res, null, 2));
    return;
  }
  console.log(res.plan.resumenRecomendacion);
  console.log('Plan:');
  for (const p of res.plan.pasos) {
    console.log(`- [${p.automatico ? 'auto' : 'manual'}] ${p.id}: ${p.descripcion}`);
    if (p.comando) console.log(`    ${p.comando}`);
  }
  if (res.aplicado) {
    console.log('Acciones aplicadas:');
    for (const a of res.accionesRealizadas) console.log(`  ✓ ${a}`);
    for (const w of res.advertencias) console.log(`  ! ${w}`);
  } else {
    console.log('Ejecuta con `--aplicar` para aplicar los pasos automáticos.');
  }
  if (res.plan.snippetVite) {
    console.log('\nBloque condicional para vite.config.*:\n' + res.plan.snippetVite);
  }
}

async function comandoActualizar(argv: readonly string[]): Promise<void> {
  const args = parsearArgs(argv);
  const res = await ejecutarActualizar({
    rutaProyecto: primerValor(args, 'ruta'),
    simular: args.banderas.has('simular'),
    omitirGit: args.banderas.has('omitir-git'),
  });
  if (args.banderas.has('json')) {
    console.log(JSON.stringify(res, null, 2));
    if (!res.ok) process.exit(1);
    return;
  }
  if (!res.ok) {
    console.error(`No se pudo actualizar: ${res.error}`);
    if (res.arreglo) console.error(`Arreglo: ${res.arreglo}`);
    process.exit(1);
  }
  if (res.simulado) {
    console.log(`[--simular] MesaDeQa v${res.antes.version} (${res.antes.commit})`);
    console.log('Acciones planeadas:');
    for (const a of res.accionesPlaneadas) console.log(`  - ${a}`);
  } else {
    console.log(
      `MesaDeQa actualizado: v${res.antes.version} (${res.antes.commit}) → v${res.despues.version} (${res.despues.commit})`,
    );
    for (const a of res.accionesEjecutadas) console.log(`  ✓ ${a}`);
  }
  if (res.avisosMigracion.length > 0) {
    console.log('Avisos de migración en este proyecto:');
    for (const w of res.avisosMigracion) console.log(`  ! ${w}`);
  }
  if (res.pasosManuales.length > 0) {
    console.log('Pasos manuales:');
    for (const p of res.pasosManuales) console.log(`  → ${p}`);
  }
}

async function comandoDescargarWhisper(argv: readonly string[]): Promise<void> {
  const args = parsearArgs(argv);
  const modeloRaw = primerValor(args, 'modelo') || 'base';
  if (modeloRaw !== 'tiny' && modeloRaw !== 'base') {
    throw new Error(`--modelo inválido: "${modeloRaw}". Usa: base (~75 MB) | tiny (~40 MB)`);
  }
  const conf = cargarConfig();
  const infoModelo = MODELOS_WHISPER[modeloRaw];
  console.log(
    `Descargando Whisper "${modeloRaw}" (${infoModelo.idRepo}, ${infoModelo.tamanoAprox}) en ${carpetaModelosWhisper()}...`,
  );
  let ultimo = -1;
  await descargarModeloWhisper(modeloRaw, (pct) => {
    if (pct >= ultimo + 10 || pct === 100) {
      ultimo = pct;
      console.log(`  Progreso: ${pct}%`);
    }
  });
  guardarConfig({ ...conf, modeloWhisper: modeloRaw });
  console.log(`Listo: Whisper "${modeloRaw}" quedó disponible 100 % local.`);
}

function comandoExtension(argv: readonly string[]): void {
  const args = parsearArgs(argv);
  const copiarA = primerValor(args, 'copiar-a');
  if (copiarA) {
    const meta = copiarExtensionA(copiarA);
    console.log(`Extensión copiada a: ${meta.ruta} (v${meta.version}, commit ${meta.commit})`);
    return;
  }
  const estado = evaluarCopiaExtension();
  if (args.banderas.has('json')) {
    console.log(JSON.stringify(estado, null, 2));
    return;
  }
  console.log(`Extensión dist: v${estado.versionActual} (${estado.commitActual}) · WSL=${estado.esWsl}`);
  if (estado.copia) {
    console.log(`Copia registrada: ${estado.copia.ruta} (v${estado.copia.version}, ${estado.copia.commit})`);
  }
  if (estado.motivo) console.log(`Aviso: ${estado.motivo}`);
  if (estado.arreglo) console.log(`Arreglo: ${estado.arreglo}`);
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
    --cabecera <nombre> --transcripcion <local|navegador|externa|ninguna>
    --ruta <dir> --escribir-local --simular --no-interactivo
  mesa-qa diagnostico [--json] [--ruta <dir>]    Revisa Node, ffmpeg, gh, proyecto, tablero, Vite y extensión
  mesa-qa probar [--simular | --real] [--borrar] Verifica el recorrido completo sin ensuciar el tablero
  mesa-qa instalar [--json] [--aplicar]          Detecta el entorno, propone el plan y aplica pasos seguros
    [--agente ...] [--solo-proyecto] [--destino <dir>] [--copiar-extension <ruta>]
  mesa-qa actualizar [--simular] [--json]        Actualiza MesaDeQa (pull, install, build, extensión y skills)
    [--ruta <dir>] [--omitir-git]
  mesa-qa extension --copiar-a <ruta> | --estado Copia la extensión (soporta rutas Windows en WSL)
  mesa-qa descargar-whisper [--modelo base|tiny] Descarga Whisper local ONNX en ~/.mesa-qa/modelos
  mesa-qa setup-github [opciones]                Crea etiqueta, Release _qa-media y columna en Project v2
  mesa-qa instalar-skill [opciones]              Instala la skill triaje-qa para tu agente de IA
    --agente <antigravity|gemini|claude|codex|cursor|todos> [--proyecto <dir>]
    [--solo-proyecto] [--destino <carpeta>]
  mesa-qa proyectos                              Lista los proyectos registrados
  mesa-qa mcp                                    Inicia el servidor MCP por stdio
  mesa-qa --version                              Muestra versión y commit compilado`);
}

async function main(): Promise<void> {
  const comando = process.argv[2] ?? 'serve';
  const resto = process.argv.slice(3);

  if (comando === '--version' || comando === '-v' || comando === 'version') {
    const info = obtenerInfoCompilacion();
    console.log(`MesaDeQa v${info.version} (${info.commit})`);
    return;
  }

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

  if (comando === 'diagnostico') {
    await comandoDiagnostico(resto);
    return;
  }

  if (comando === 'probar') {
    await comandoProbar(resto);
    return;
  }

  if (comando === 'instalar') {
    await comandoInstalar(resto);
    return;
  }

  if (comando === 'actualizar') {
    await comandoActualizar(resto);
    return;
  }

  if (comando === 'extension') {
    comandoExtension(resto);
    return;
  }

  if (comando === 'descargar-whisper') {
    await comandoDescargarWhisper(resto);
    return;
  }

  console.error(
    `Comando desconocido: ${comando}. Usa: serve | init | diagnostico | probar | instalar | actualizar | extension | descargar-whisper | proyectos | setup-github | instalar-skill | mcp | --version`,
  );
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

#!/usr/bin/env node
import { basename } from 'node:path';
import { createInterface } from 'node:readline/promises';
import {
  agregarOActualizarProyecto,
  cargarConfig,
  guardarConfig,
  rutaConfigGlobal,
} from './config.js';
import { iniciarMcpStdio } from './mcp.js';
import { iniciarServidorMesaQa } from './servidor.js';

async function asistenteInit(): Promise<void> {
  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const cwd = process.cwd();
    const idSugerido = basename(cwd)
      .toLowerCase()
      .replace(/[^a-z0-9-]+/g, '-');
    const id = (await rl.question(`ID del proyecto [${idSugerido}]: `)).trim() || idSugerido;
    const nombre = (await rl.question(`Nombre visible [${id}]: `)).trim() || id;
    const origenesRaw = (await rl.question('Orígenes dev separados por coma [http://localhost:5173]: ')).trim();
    const origenes = (origenesRaw || 'http://localhost:5173')
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean);
    const repo = (await rl.question('Repo GitHub (dueno/nombre, vacío para solo local): ')).trim();
    const cabecerasRaw = (
      await rl.question('Cabeceras de contexto permitidas (ej. ceiba-empresa, vacío si ninguna): ')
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
          carpeta: `${cwd}/.ai-workspace/qa`,
        };

    const config = cargarConfig();
    const actualizada = agregarOActualizarProyecto(config, {
      id,
      nombre,
      rutaLocal: cwd,
      origenes,
      cabecerasContexto,
      destino,
    });
    guardarConfig(actualizada);
    console.log(`Proyecto "${nombre}" guardado en ${rutaConfigGlobal()}`);
  } finally {
    rl.close();
  }
}

async function main(): Promise<void> {
  const comando = process.argv[2] ?? 'serve';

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
    await asistenteInit();
    return;
  }

  console.error(`Comando desconocido: ${comando}. Usa: serve | init | proyectos | mcp`);
  process.exit(1);
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});

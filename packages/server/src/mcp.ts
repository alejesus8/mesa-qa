import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createInterface } from 'node:readline';
import { promisify } from 'node:util';
import {
  agregarOActualizarProyecto,
  cargarConfig,
  carpetaRespaldoDelProyecto,
  esquemaProyecto,
  guardarConfig,
} from './config.js';
import { listarIssuesBandejaGithub } from './destinos/github.js';
import { listarReportesLocales } from './destinos/local.js';
import { obtenerInfoCompilacion } from './info-compilacion.js';

const execFileAsync = promisify(execFile);

interface JsonRpcRequest {
  jsonrpc: '2.0';
  id?: string | number | null;
  method: string;
  params?: Record<string, unknown>;
}

const HERRAMIENTAS = [
  {
    name: 'listar_bandeja_qa',
    description:
      'Lista los reportes crudos pendientes en la Bandeja QA de un proyecto (tanto los locales como los Issues abiertos con la etiqueta de QA en GitHub).',
    inputSchema: {
      type: 'object',
      properties: {
        proyecto: {
          type: 'string',
          description: 'ID del proyecto registrado en ~/.mesa-qa/config.json (opcional).',
        },
      },
    },
  },
  {
    name: 'leer_reporte_qa',
    description:
      'Devuelve el detalle completo (reporte.json, reporte.md y rutas de imágenes/fotogramas/video) de un reporte de MesaDeQa. Si no está en local, lo descarga desde el Release privado de GitHub.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string', description: 'ID del reporte (por ejemplo qa-20261227-abc123).' },
        proyecto: { type: 'string', description: 'ID del proyecto (opcional).' },
      },
      required: ['id'],
    },
  },
  {
    name: 'registrar_proyecto_qa',
    description: 'Registra o actualiza un proyecto en ~/.mesa-qa/config.json para que MesaDeQa enrute sus capturas automáticamente.',
    inputSchema: {
      type: 'object',
      properties: {
        id: { type: 'string' },
        nombre: { type: 'string' },
        rutaLocal: { type: 'string' },
        origenes: { type: 'array', items: { type: 'string' } },
        cabecerasContexto: { type: 'array', items: { type: 'string' } },
        destino: { type: 'object' },
      },
      required: ['id', 'nombre', 'rutaLocal', 'origenes', 'destino'],
    },
  },
];

function enviar(obj: unknown): void {
  process.stdout.write(`${JSON.stringify(obj)}\n`);
}

async function ejecutarHerramienta(
  nombre: string,
  args: Record<string, unknown>,
): Promise<{ content: Array<{ type: 'text'; text: string }>; isError?: boolean }> {
  const config = cargarConfig();

  if (nombre === 'listar_bandeja_qa') {
    const proyectoId = typeof args.proyecto === 'string' ? args.proyecto : undefined;
    const proyectos = proyectoId
      ? config.proyectos.filter((p) => p.id === proyectoId)
      : config.proyectos;

    const resultado: Array<Record<string, unknown>> = [];
    if (proyectos.length === 0 && !proyectoId) {
      resultado.push({
        proyecto: 'sin-proyecto',
        locales: listarReportesLocales(config.carpetaPorDefecto),
        github: [],
      });
    } else {
      for (const p of proyectos) {
        const locales = listarReportesLocales(carpetaRespaldoDelProyecto(config, p), p.id);
        const github =
          p.destino.tipo === 'github' ? await listarIssuesBandejaGithub(p).catch(() => []) : [];
        resultado.push({ proyecto: p.id, nombre: p.nombre, locales, github });
      }
    }
    return { content: [{ type: 'text', text: JSON.stringify(resultado, null, 2) }] };
  }

  if (nombre === 'leer_reporte_qa') {
    const id = String(args.id ?? '');
    const proyectoId = typeof args.proyecto === 'string' ? args.proyecto : undefined;
    const candidatos = proyectoId
      ? config.proyectos.filter((p) => p.id === proyectoId)
      : config.proyectos;

    const bases = [
      ...candidatos.map((p) => carpetaRespaldoDelProyecto(config, p)),
      config.carpetaPorDefecto,
    ];
    for (const base of bases) {
      const encontrado = listarReportesLocales(base).find((r) => r.id === id);
      if (encontrado) {
        const jsonPath = join(encontrado.carpetaLocal, 'reporte.json');
        const mdPath = join(encontrado.carpetaLocal, 'reporte.md');
        const salida = {
          carpetaLocal: encontrado.carpetaLocal,
          markdown: existsSync(mdPath) ? readFileSync(mdPath, 'utf8') : '',
          reporte: JSON.parse(readFileSync(jsonPath, 'utf8')),
        };
        return { content: [{ type: 'text', text: JSON.stringify(salida, null, 2) }] };
      }
    }

    // Intentar descargar desde GitHub si el proyecto tiene destino github.
    for (const p of candidatos) {
      if (p.destino.tipo !== 'github') continue;
      const destino = join(carpetaRespaldoDelProyecto(config, p), 'descargas', id);
      mkdirSync(destino, { recursive: true });
      try {
        await execFileAsync(
          'gh',
          [
            'release',
            'download',
            p.destino.mediaRelease,
            '-R',
            p.destino.repo,
            '-p',
            `${id}-*`,
            '-D',
            destino,
            '--clobber',
          ],
          { timeout: 60_000 },
        );
        const jsonDescargado = join(destino, `${id}-reporte.json`);
        const texto = existsSync(jsonDescargado)
          ? readFileSync(jsonDescargado, 'utf8')
          : JSON.stringify({ carpetaDescarga: destino });
        return { content: [{ type: 'text', text: texto }] };
      } catch {
        // Seguir intentando con el siguiente proyecto.
      }
    }

    return {
      isError: true,
      content: [{ type: 'text', text: `No se encontró el reporte ${id} en local ni en GitHub.` }],
    };
  }

  if (nombre === 'registrar_proyecto_qa') {
    const proyecto = esquemaProyecto.parse(args);
    const actualizado = agregarOActualizarProyecto(config, proyecto);
    guardarConfig(actualizado);
    return {
      content: [
        {
          type: 'text',
          text: `Proyecto ${proyecto.id} (${proyecto.nombre}) guardado correctamente.`,
        },
      ],
    };
  }

  return {
    isError: true,
    content: [{ type: 'text', text: `Herramienta desconocida: ${nombre}` }],
  };
}

/**
 * Servidor MCP por stdio (JSON-RPC 2.0 puro, sin dependencias externas).
 */
export function iniciarMcpStdio(): void {
  const rl = createInterface({ input: process.stdin, crlfDelay: Infinity });
  rl.on('line', async (linea) => {
    const limpia = linea.trim();
    if (!limpia) return;
    let req: JsonRpcRequest;
    try {
      req = JSON.parse(limpia) as JsonRpcRequest;
    } catch {
      return;
    }

    if (req.method === 'initialize') {
      enviar({
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: {
          protocolVersion: '2024-11-05',
          capabilities: { tools: {} },
          serverInfo: { name: 'mesa-qa', version: obtenerInfoCompilacion().version },
        },
      });
      return;
    }

    if (req.method === 'notifications/initialized') {
      return;
    }

    if (req.method === 'tools/list') {
      enviar({
        jsonrpc: '2.0',
        id: req.id ?? null,
        result: { tools: HERRAMIENTAS },
      });
      return;
    }

    if (req.method === 'tools/call') {
      const params = req.params ?? {};
      const nombre = String(params.name ?? '');
      const args = (params.arguments ?? {}) as Record<string, unknown>;
      try {
        const result = await ejecutarHerramienta(nombre, args);
        enviar({ jsonrpc: '2.0', id: req.id ?? null, result });
      } catch (error) {
        enviar({
          jsonrpc: '2.0',
          id: req.id ?? null,
          result: {
            isError: true,
            content: [{ type: 'text', text: error instanceof Error ? error.message : String(error) }],
          },
        });
      }
      return;
    }

    if (req.id !== undefined) {
      enviar({
        jsonrpc: '2.0',
        id: req.id,
        error: { code: -32601, message: `Método no soportado: ${req.method}` },
      });
    }
  });
}

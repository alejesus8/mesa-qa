import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { cargarConfig, guardarConfig, rutaConfigGlobal } from './config.js';

export type AgenteDestino = 'antigravity' | 'gemini' | 'claude' | 'codex' | 'cursor';
export const TODOS_LOS_AGENTES: readonly AgenteDestino[] = [
  'antigravity',
  'gemini',
  'claude',
  'codex',
  'cursor',
];

export interface OpcionesInstalarSkill {
  agentes: readonly AgenteDestino[];
  homeDir?: string;
  proyectoDir?: string;
  soloProyecto?: boolean;
  destinoPersonalizado?: string;
  contenidoSkill?: string;
}

export interface ArchivoSkillInstalado {
  agente: AgenteDestino | 'personalizado';
  ambito: 'global' | 'proyecto' | 'personalizado';
  ruta: string;
}

export function rutaSkillFuente(): string {
  const actual = dirname(fileURLToPath(import.meta.url));
  return join(actual, '..', '..', '..', 'skills', 'triaje-qa', 'SKILL.md');
}

function envolverParaCursorRule(contenidoSkill: string): string {
  // Si el SKILL.md ya trae frontmatter YAML, lo adaptamos al formato .mdc de Cursor.
  const sinFrontmatter = contenidoSkill.replace(/^---\r?\n[\s\S]*?\r?\n---\r?\n/, '').trimStart();
  return [
    '---',
    'description: Procesa reportes crudos de Bandeja QA de MesaDeQa, cruza contra el código y crea tarjetas en Backlog.',
    'alwaysApply: false',
    '---',
    '',
    sinFrontmatter,
  ].join('\n');
}

function destinosParaAgente(
  agente: AgenteDestino,
  homeDir: string,
  proyectoDir?: string,
): Array<{ ambito: 'global' | 'proyecto'; ruta: string; esCursorMdc: boolean }> {
  const lista: Array<{ ambito: 'global' | 'proyecto'; ruta: string; esCursorMdc: boolean }> = [];

  if (agente === 'antigravity') {
    lista.push({
      ambito: 'global',
      ruta: join(homeDir, '.gemini', 'antigravity', 'skills', 'triaje-qa', 'SKILL.md'),
      esCursorMdc: false,
    });
    if (proyectoDir) {
      lista.push({
        ambito: 'proyecto',
        ruta: join(proyectoDir, '.agents', 'skills', 'triaje-qa', 'SKILL.md'),
        esCursorMdc: false,
      });
    }
  } else if (agente === 'gemini') {
    lista.push({
      ambito: 'global',
      ruta: join(homeDir, '.gemini', 'skills', 'triaje-qa', 'SKILL.md'),
      esCursorMdc: false,
    });
    if (proyectoDir) {
      lista.push({
        ambito: 'proyecto',
        ruta: join(proyectoDir, '.gemini', 'skills', 'triaje-qa', 'SKILL.md'),
        esCursorMdc: false,
      });
    }
  } else if (agente === 'claude') {
    lista.push({
      ambito: 'global',
      ruta: join(homeDir, '.claude', 'skills', 'triaje-qa', 'SKILL.md'),
      esCursorMdc: false,
    });
    if (proyectoDir) {
      lista.push({
        ambito: 'proyecto',
        ruta: join(proyectoDir, '.claude', 'skills', 'triaje-qa', 'SKILL.md'),
        esCursorMdc: false,
      });
    }
  } else if (agente === 'codex') {
    lista.push({
      ambito: 'global',
      ruta: join(homeDir, '.codex', 'skills', 'triaje-qa', 'SKILL.md'),
      esCursorMdc: false,
    });
    if (proyectoDir) {
      lista.push({
        ambito: 'proyecto',
        ruta: join(proyectoDir, '.codex', 'skills', 'triaje-qa', 'SKILL.md'),
        esCursorMdc: false,
      });
    }
  } else if (agente === 'cursor') {
    lista.push({
      ambito: 'global',
      ruta: join(homeDir, '.cursor', 'skills', 'triaje-qa', 'SKILL.md'),
      esCursorMdc: false,
    });
    if (proyectoDir) {
      lista.push({
        ambito: 'proyecto',
        ruta: join(proyectoDir, '.cursor', 'rules', 'triaje-qa.mdc'),
        esCursorMdc: true,
      });
    }
  }

  return lista;
}

/**
 * Copia la skill `triaje-qa` en las rutas estándar de los agentes solicitados
 * (Google Antigravity/Gemini CLI, Anthropic Claude Code, OpenAI Codex CLI y Cursor).
 */
export function instalarSkillEnDestino(opciones: OpcionesInstalarSkill): ArchivoSkillInstalado[] {
  const homeDir = opciones.homeDir ?? homedir();
  const contenidoBase =
    opciones.contenidoSkill ??
    (() => {
      const fuente = rutaSkillFuente();
      if (!existsSync(fuente)) {
        throw new Error(`No se encontró la skill fuente en ${fuente}`);
      }
      return readFileSync(fuente, 'utf8');
    })();

  const instalados: ArchivoSkillInstalado[] = [];

  if (opciones.destinoPersonalizado) {
    const dest = opciones.destinoPersonalizado;
    const esArchivo = dest.endsWith('.md') || dest.endsWith('.mdc');
    const rutaFinal = esArchivo ? dest : join(dest, 'SKILL.md');
    mkdirSync(dirname(rutaFinal), { recursive: true });
    const contenido = rutaFinal.endsWith('.mdc')
      ? envolverParaCursorRule(contenidoBase)
      : contenidoBase;
    writeFileSync(rutaFinal, contenido, 'utf8');
    instalados.push({ agente: 'personalizado', ambito: 'personalizado', ruta: rutaFinal });
    return instalados;
  }

  for (const agente of opciones.agentes) {
    for (const destino of destinosParaAgente(agente, homeDir, opciones.proyectoDir)) {
      if (opciones.soloProyecto && destino.ambito === 'global') continue;
      mkdirSync(dirname(destino.ruta), { recursive: true });
      const contenido = destino.esCursorMdc ? envolverParaCursorRule(contenidoBase) : contenidoBase;
      writeFileSync(destino.ruta, contenido, 'utf8');
      instalados.push({ agente, ambito: destino.ambito, ruta: destino.ruta });
    }
  }

  return instalados;
}

/**
 * Registra de forma deduplicada las rutas donde se instaló `triaje-qa`,
 * para que `mesa-qa actualizar` las refresque sin crear copias nuevas.
 */
export function registrarRutasSkillEnConfig(
  rutas: readonly string[],
  rutaConfig = rutaConfigGlobal(),
): void {
  if (rutas.length === 0) return;
  const config = cargarConfig(rutaConfig);
  const unicas = [...new Set([...config.skillsInstaladas, ...rutas])];
  guardarConfig({ ...config, skillsInstaladas: unicas }, rutaConfig);
}

/**
 * Actualiza únicamente las copias de `triaje-qa` que ya existen en disco:
 * - Si hay `rutasRegistradas`, refresca solo las que sigan existiendo.
 * - Si no hay ninguna (instalaciones previas a v0.4.0), revisa las rutas
 *   globales estándar y actualiza solo las ya presentes.
 */
export function refrescarSkillsExistentes(opciones: {
  rutasRegistradas?: readonly string[];
  homeDir?: string;
  contenidoSkill?: string;
} = {}): string[] {
  const homeDir = opciones.homeDir ?? homedir();
  const contenidoBase =
    opciones.contenidoSkill ??
    (() => {
      const fuente = rutaSkillFuente();
      if (!existsSync(fuente)) {
        throw new Error(`No se encontró la skill fuente en ${fuente}`);
      }
      return readFileSync(fuente, 'utf8');
    })();

  const candidatas =
    opciones.rutasRegistradas && opciones.rutasRegistradas.length > 0
      ? [...new Set(opciones.rutasRegistradas)]
      : TODOS_LOS_AGENTES.flatMap((agente) =>
          destinosParaAgente(agente, homeDir).map((d) => d.ruta),
        );

  const actualizadas: string[] = [];
  for (const ruta of candidatas) {
    if (!existsSync(ruta)) continue;
    const contenido = ruta.endsWith('.mdc')
      ? envolverParaCursorRule(contenidoBase)
      : contenidoBase;
    writeFileSync(ruta, contenido, 'utf8');
    actualizadas.push(ruta);
  }
  return actualizadas;
}

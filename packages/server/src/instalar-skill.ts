import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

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
  contenidoSkill?: string;
}

export interface ArchivoSkillInstalado {
  agente: AgenteDestino;
  ambito: 'global' | 'proyecto';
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
  for (const agente of opciones.agentes) {
    for (const destino of destinosParaAgente(agente, homeDir, opciones.proyectoDir)) {
      mkdirSync(dirname(destino.ruta), { recursive: true });
      const contenido = destino.esCursorMdc ? envolverParaCursorRule(contenidoBase) : contenidoBase;
      writeFileSync(destino.ruta, contenido, 'utf8');
      instalados.push({ agente, ambito: destino.ambito, ruta: destino.ruta });
    }
  }

  return instalados;
}

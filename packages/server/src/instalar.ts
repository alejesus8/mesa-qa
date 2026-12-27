import { existsSync, readdirSync, readFileSync } from 'node:fs';
import { basename, join, resolve } from 'node:path';
import {
  agregarOActualizarProyecto,
  cargarConfig,
  combinarProyectoConExistente,
  guardarConfig,
  rutaConfigGlobal,
} from './config.js';
import { ghDisponible, prepararRepoGithub } from './destinos/github.js';
import { copiarExtensionA, esEntornoWsl } from './extension-cli.js';
import {
  instalarSkillEnDestino,
  registrarRutasSkillEnConfig,
  TODOS_LOS_AGENTES,
  type AgenteDestino,
} from './instalar-skill.js';
import { inspeccionarGitRepo } from './resolver-repo.js';

export interface PasoPlanInstalacion {
  id: string;
  descripcion: string;
  automatico: boolean;
  comando?: string;
}

export interface PlanInstalacion {
  ruta: string;
  raizGit: string;
  proyectoId: string;
  tieneVite: boolean;
  viteConfig?: string;
  esMonorepo: boolean;
  esWsl: boolean;
  repoGithub?: string;
  ghAutenticado: boolean;
  modoRecomendado: 'vite-plugin' | 'servidor-global';
  resumenRecomendacion: string;
  pasos: PasoPlanInstalacion[];
  snippetVite?: string;
}

export interface OpcionesInstalar {
  ruta?: string;
  rutaConfig?: string;
  aplicar?: boolean;
  agentes?: AgenteDestino[];
  soloProyecto?: boolean;
  destinoSkill?: string;
  copiarExtension?: string;
  verificarGh?: () => Promise<boolean>;
}

export interface ResultadoInstalar {
  plan: PlanInstalacion;
  aplicado: boolean;
  accionesRealizadas: string[];
  advertencias: string[];
}

function detectarViteEnRepo(raiz: string): string | undefined {
  const directos = ['vite.config.ts', 'vite.config.mts', 'vite.config.js', 'vite.config.mjs'];
  for (const rel of directos) {
    const abs = join(raiz, rel);
    if (existsSync(abs)) return abs;
  }
  const appsDir = join(raiz, 'apps');
  if (existsSync(appsDir)) {
    try {
      for (const sub of readdirSync(appsDir)) {
        for (const nom of directos) {
          const abs = join(appsDir, sub, nom);
          if (existsSync(abs)) return abs;
        }
      }
    } catch {
      // Ignorar.
    }
  }
  return undefined;
}

function detectarPuertoVite(viteConfig: string | undefined): number {
  if (!viteConfig || !existsSync(viteConfig)) return 5173;
  try {
    const txt = readFileSync(viteConfig, 'utf8');
    const m = /\bport\s*:\s*(\d{2,5})/.exec(txt);
    if (m?.[1]) return Number.parseInt(m[1], 10);
  } catch {
    // Usar default.
  }
  return 5173;
}

function generarSnippetVite(raizGit: string): string {
  return `import { existsSync } from 'node:fs';
import { homedir } from 'node:os';
import { resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { defineConfig } from 'vite';

async function mesaDeQa() {
  try {
    const ruta = resolve(homedir(), '.mesa-qa-app/packages/vite-plugin/dist/index.js');
    if (!existsSync(ruta)) return undefined;
    const { mesaQaVitePlugin } = await import(pathToFileURL(ruta).href);
    return mesaQaVitePlugin({ raiz: '${raizGit}' });
  } catch (err) {
    console.warn('[MesaDeQa] No se pudo cargar el complemento:', err);
    return undefined;
  }
}

export default defineConfig(async ({ command }) => ({
  plugins: [
    // ...tus plugins existentes...
    ...(command === 'serve' ? [await mesaDeQa()] : []),
  ].filter(Boolean),
}));`;
}

export async function ejecutarInstalar(opciones: OpcionesInstalar = {}): Promise<ResultadoInstalar> {
  const ruta = resolve(opciones.ruta ?? process.cwd());
  const rutaConfig = opciones.rutaConfig ?? rutaConfigGlobal();
  const infoGit = await inspeccionarGitRepo(ruta);
  const raizGit = infoGit.raizGit ?? ruta;
  const proyectoId = basename(raizGit).toLowerCase().replace(/[^a-z0-9-]+/g, '-') || 'mi-app';
  const viteConfig = detectarViteEnRepo(raizGit);
  const tieneVite = Boolean(viteConfig);
  const esMonorepo = existsSync(join(raizGit, 'pnpm-workspace.yaml')) || existsSync(join(raizGit, 'apps'));
  const esWsl = esEntornoWsl();
  const ghAutenticado = await (opciones.verificarGh ?? ghDisponible)();
  const puerto = detectarPuertoVite(viteConfig);

  const modoRecomendado = tieneVite ? 'vite-plugin' : 'servidor-global';
  const resumenRecomendacion = tieneVite
    ? 'Se detectó Vite: se recomienda el complemento condicional en vite.config.* (basta con `pnpm dev`, sin otro servidor, y da Nivel 3 archivo:línea).'
    : 'No se detectó Vite: se recomienda el servidor global (`mesa-qa serve`), sin tocar el repositorio.';

  const pasos: PasoPlanInstalacion[] = [
    {
      id: 'registrar-proyecto',
      descripcion: `Registrar/combinar "${proyectoId}" en ${rutaConfig} (conserva campos previos, transcripcion: "local").`,
      automatico: true,
    },
  ];

  if (infoGit.repoGithub && ghAutenticado) {
    pasos.push({
      id: 'setup-github',
      descripcion: `Asegurar etiqueta qa:entrada y Release _qa-media en ${infoGit.repoGithub}.`,
      automatico: true,
    });
  } else if (infoGit.repoGithub) {
    pasos.push({
      id: 'autenticar-gh',
      descripcion: 'Autenticar GitHub CLI si quieres subir reportes a Issues/Projects.',
      automatico: false,
      comando: 'gh auth login -s repo,project',
    });
  }

  pasos.push({
    id: 'instalar-skill',
    descripcion: opciones.destinoSkill
      ? `Instalar skill triaje-qa en ${opciones.destinoSkill}.`
      : opciones.soloProyecto
        ? `Instalar skill triaje-qa solo en el proyecto (${raizGit}).`
        : 'Instalar skill triaje-qa en el ecosistema seleccionado.',
    automatico: true,
  });

  if (tieneVite) {
    pasos.push({
      id: 'snippet-vite',
      descripcion: `Añadir carga condicional de mesaDeQa() en ${viteConfig} (solo en serve, protegido con try/catch).`,
      automatico: false,
    });
  }

  if (opciones.copiarExtension) {
    pasos.push({
      id: 'copiar-extension',
      descripcion: `Copiar la extensión compilada a "${opciones.copiarExtension}".`,
      automatico: true,
    });
  } else if (esWsl) {
    pasos.push({
      id: 'copiar-extension-wsl',
      descripcion: 'En WSL, copiar la extensión a una ruta de Windows para cargarla en Chrome/Edge.',
      automatico: false,
      comando: 'mesa-qa extension --copiar-a "C:\\Users\\TU_USUARIO\\mesa-qa-extension"',
    });
  }

  const plan: PlanInstalacion = {
    ruta,
    raizGit,
    proyectoId,
    tieneVite,
    ...(viteConfig ? { viteConfig } : {}),
    esMonorepo,
    esWsl,
    ...(infoGit.repoGithub ? { repoGithub: infoGit.repoGithub } : {}),
    ghAutenticado,
    modoRecomendado,
    resumenRecomendacion,
    pasos,
    ...(tieneVite ? { snippetVite: generarSnippetVite(raizGit) } : {}),
  };

  if (!opciones.aplicar) {
    return { plan, aplicado: false, accionesRealizadas: [], advertencias: [] };
  }

  const accionesRealizadas: string[] = [];
  const advertencias: string[] = [];

  // 1) Registrar o combinar proyecto en config (sin borrar campos previos ni forzar transcripción externa).
  const configActual = cargarConfig(rutaConfig);
  const existente = configActual.proyectos.find((p) => p.id === proyectoId);
  const { proyecto } = combinarProyectoConExistente(existente, {
    id: proyectoId,
    rutaLocal: raizGit,
    origenes: existente?.origenes ?? [`http://localhost:${puerto}`],
    destino:
      infoGit.repoGithub && ghAutenticado
        ? { tipo: 'github', repo: infoGit.repoGithub }
        : existente?.destino ?? { tipo: 'local', carpeta: join(raizGit, '.mesa-qa', 'reportes') },
  });
  guardarConfig(agregarOActualizarProyecto(configActual, proyecto), rutaConfig);
  accionesRealizadas.push(`Proyecto "${proyecto.id}" registrado/combinado en ${rutaConfig}.`);

  // 2) Preparar GitHub si hay repo y gh autenticado.
  if (infoGit.repoGithub && ghAutenticado && !opciones.rutaConfig) {
    try {
      await prepararRepoGithub({
        repo: infoGit.repoGithub,
        etiqueta: proyecto.destino.tipo === 'github' ? proyecto.destino.etiqueta : 'qa:entrada',
        mediaRelease: proyecto.destino.tipo === 'github' ? proyecto.destino.mediaRelease : '_qa-media',
      });
      accionesRealizadas.push(`Repositorio GitHub ${infoGit.repoGithub} preparado.`);
    } catch (err) {
      advertencias.push(`No se pudo preparar GitHub: ${err instanceof Error ? err.message : String(err)}`);
    }
  }

  // 3) Instalar skill.
  const agentes = opciones.agentes && opciones.agentes.length > 0 ? opciones.agentes : [...TODOS_LOS_AGENTES];
  const instalados = instalarSkillEnDestino({
    agentes,
    proyectoDir: raizGit,
    soloProyecto: opciones.soloProyecto,
    destinoPersonalizado: opciones.destinoSkill,
  });
  registrarRutasSkillEnConfig(
    instalados.map((i) => i.ruta),
    rutaConfig,
  );
  accionesRealizadas.push(`Skill triaje-qa instalada en ${instalados.length} ruta(s).`);

  // 4) Copiar extensión si se pasó destino.
  if (opciones.copiarExtension) {
    const meta = copiarExtensionA(opciones.copiarExtension, { rutaConfig });
    accionesRealizadas.push(`Extensión copiada a ${meta.ruta} (v${meta.version}, ${meta.commit}).`);
  }

  return { plan, aplicado: true, accionesRealizadas, advertencias };
}

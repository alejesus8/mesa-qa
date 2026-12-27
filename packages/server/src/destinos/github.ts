import { execFile } from 'node:child_process';
import { copyFileSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { basename, join } from 'node:path';
import { promisify } from 'node:util';
import type { ReporteDeQa } from '@mesa-qa/shared';
import type { ProyectoQa } from '../config.js';
import { formatearIssueMarkdown } from '../formatear-issue.js';

const execFileAsync = promisify(execFile);

export async function ghDisponible(): Promise<boolean> {
  try {
    await execFileAsync('gh', ['auth', 'status'], { timeout: 8000 });
    return true;
  } catch {
    return false;
  }
}

async function asegurarReleaseDeMedia(repo: string, tag: string): Promise<void> {
  try {
    await execFileAsync('gh', ['release', 'view', tag, '-R', repo], { timeout: 15_000 });
    return;
  } catch {
    await execFileAsync(
      'gh',
      [
        'release',
        'create',
        tag,
        '-R',
        repo,
        '--title',
        'Adjuntos de MesaDeQa (no borrar)',
        '--notes',
        'Almacén privado de capturas, clips y maquetas generadas por MesaDeQa. Vive fuera del historial Git.',
        '--prerelease',
        '--latest=false',
      ],
      { timeout: 20_000 },
    );
  }
}

export interface OpcionEstadoProjectV2 {
  id: string;
  name: string;
  color: string;
  description: string;
}

export interface EstadoProjectV2 {
  projectId: string;
  fieldId: string;
  options: OpcionEstadoProjectV2[];
}

export const QUERY_ESTADO_PROJECT_V2 = `query($owner:String!, $number:Int!) {
  repositoryOwner(login: $owner) {
    ... on ProjectV2Owner {
      projectV2(number: $number) {
        id
        field(name: "Status") {
          ... on ProjectV2SingleSelectField {
            id
            options { id name color description }
          }
        }
      }
    }
  }
}`;

interface RespuestaProjectGraphql {
  data?: {
    repositoryOwner?: {
      projectV2?: {
        id: string;
        field?: {
          id: string;
          options: Array<{ id: string; name: string; color?: string; description?: string }>;
        };
      };
    };
    user?: {
      projectV2?: {
        id: string;
        field?: {
          id: string;
          options: Array<{ id: string; name: string; color?: string; description?: string }>;
        };
      };
    };
    organization?: {
      projectV2?: {
        id: string;
        field?: {
          id: string;
          options: Array<{ id: string; name: string; color?: string; description?: string }>;
        };
      };
    };
  };
}

/**
 * Extrae el id del proyecto, el id del campo `Status` y sus opciones desde la
 * respuesta GraphQL de `repositoryOwner` (con fallback a `user`/`organization`).
 */
export function parsearEstadoProjectV2(jsonCrudo: string): EstadoProjectV2 | undefined {
  const data = JSON.parse(jsonCrudo) as RespuestaProjectGraphql;
  const project =
    data.data?.repositoryOwner?.projectV2 ??
    data.data?.user?.projectV2 ??
    data.data?.organization?.projectV2;
  const field = project?.field;
  if (!project?.id || !field?.id || !Array.isArray(field.options)) {
    return undefined;
  }
  return {
    projectId: project.id,
    fieldId: field.id,
    options: field.options.map((o) => ({
      id: o.id,
      name: o.name,
      color: o.color ?? 'GRAY',
      description: o.description ?? '',
    })),
  };
}

/**
 * Consulta un Project v2 tanto en cuentas personales como en organizaciones
 * usando `repositoryOwner` para evitar errores `NOT_FOUND` parciales.
 */
export async function consultarEstadoProjectV2(
  owner: string,
  number: number,
): Promise<EstadoProjectV2 | undefined> {
  const { stdout } = await execFileAsync(
    'gh',
    ['api', 'graphql', '-f', `query=${QUERY_ESTADO_PROJECT_V2}`, '-F', `owner=${owner}`, '-F', `number=${number}`],
    { timeout: 20_000 },
  );
  return parsearEstadoProjectV2(stdout);
}

async function moverAlTablero(
  owner: string,
  number: number,
  columna: string,
  issueUrl: string,
): Promise<{ movido: boolean; advertencia?: string }> {
  const { stdout: addOut } = await execFileAsync(
    'gh',
    ['project', 'item-add', String(number), '--owner', owner, '--url', issueUrl, '--format', 'json'],
    { timeout: 20_000 },
  );
  const item = JSON.parse(addOut) as { id?: string };
  if (!item.id) {
    return {
      movido: false,
      advertencia: `Se agregó el Issue al Project #${number} de ${owner}, pero GitHub no devolvió el id del ítem.`,
    };
  }

  const estado = await consultarEstadoProjectV2(owner, number);
  if (!estado) {
    return {
      movido: false,
      advertencia: `No se encontró el campo Status en el Project #${number} de ${owner}; el Issue quedó creado fuera de la columna "${columna}".`,
    };
  }

  const opcion = estado.options.find((o) => o.name.toLowerCase() === columna.toLowerCase());
  if (!opcion?.id) {
    return {
      movido: false,
      advertencia: `La columna "${columna}" no existe en Status del Project #${number} de ${owner}; el Issue quedó creado sin mover.`,
    };
  }

  await execFileAsync(
    'gh',
    [
      'project',
      'item-edit',
      '--id',
      item.id,
      '--project-id',
      estado.projectId,
      '--field-id',
      estado.fieldId,
      '--single-select-option-id',
      opcion.id,
    ],
    { timeout: 20_000 },
  );
  return { movido: true };
}

export interface ResultadoPublicacionGithub {
  issueUrl: string;
  issueNumero?: number;
  assetsSubidos: string[];
  advertencia?: string;
}

export async function publicarEnGithub(
  proyecto: ProyectoQa,
  reporte: ReporteDeQa,
  carpetaLocal: string,
  archivosBinarios: readonly string[],
): Promise<ResultadoPublicacionGithub> {
  if (proyecto.destino.tipo !== 'github') {
    throw new Error('El destino del proyecto no es GitHub.');
  }
  const { repo, etiqueta, mediaRelease, project } = proyecto.destino;
  const tempDir = mkdtempSync(join(tmpdir(), 'mesa-qa-gh-'));

  try {
    const assetsSubidos: string[] = [];
    const todosLosArchivos = [...archivosBinarios, join(carpetaLocal, 'reporte.json')];
    if (todosLosArchivos.length > 0) {
      await asegurarReleaseDeMedia(repo, mediaRelease);
      const rutasConPrefijo: string[] = [];
      for (const origen of todosLosArchivos) {
        const nombreDestino = `${reporte.id}-${basename(origen)}`;
        const copia = join(tempDir, nombreDestino);
        copyFileSync(origen, copia);
        rutasConPrefijo.push(copia);
        assetsSubidos.push(nombreDestino);
      }
      await execFileAsync(
        'gh',
        ['release', 'upload', mediaRelease, ...rutasConPrefijo, '-R', repo, '--clobber'],
        { timeout: 120_000 },
      );
    }

    const body = formatearIssueMarkdown(reporte, {
      carpetaLocal,
      repo,
      mediaRelease,
      assetsSubidos,
    });
    const bodyPath = join(tempDir, 'body.md');
    writeFileSync(bodyPath, body, 'utf8');

    const prefijoModo =
      reporte.modo === 'maqueta'
        ? '[QA Maqueta]'
        : reporte.modo === 'voz'
          ? '[QA Voz]'
          : reporte.modo === 'replay'
            ? '[QA Replay]'
            : '[QA]';
    const titulo = `${prefijoModo} ${reporte.titulo}`.slice(0, 220);

    const { stdout: issueUrlRaw } = await execFileAsync(
      'gh',
      ['issue', 'create', '-R', repo, '--title', titulo, '--body-file', bodyPath, '--label', etiqueta],
      { timeout: 30_000 },
    );
    const issueUrl = issueUrlRaw.trim();
    const matchNum = /\/issues\/(\d+)$/.exec(issueUrl);
    const issueNumero = matchNum?.[1] ? Number.parseInt(matchNum[1], 10) : undefined;

    let advertencia: string | undefined;
    if (project && issueUrl) {
      try {
        const mov = await moverAlTablero(project.owner, project.number, project.columna, issueUrl);
        if (!mov.movido && mov.advertencia) {
          advertencia = mov.advertencia;
        }
      } catch (err) {
        const detalle = err instanceof Error ? err.message : String(err);
        advertencia = `El Issue se creó, pero no se pudo mover a la columna "${project.columna}" del Project #${project.number} de ${project.owner}: ${detalle}`;
      }
    }

    return {
      issueUrl,
      issueNumero,
      assetsSubidos,
      ...(advertencia ? { advertencia } : {}),
    };
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }
}

export async function listarIssuesBandejaGithub(
  proyecto: ProyectoQa,
): Promise<Array<{ number: number; title: string; url: string; createdAt: string }>> {
  if (proyecto.destino.tipo !== 'github') return [];
  const { stdout } = await execFileAsync(
    'gh',
    [
      'issue',
      'list',
      '-R',
      proyecto.destino.repo,
      '--label',
      proyecto.destino.etiqueta,
      '--state',
      'open',
      '--json',
      'number,title,url,createdAt',
      '--limit',
      '100',
    ],
    { timeout: 20_000 },
  );
  return JSON.parse(stdout) as Array<{ number: number; title: string; url: string; createdAt: string }>;
}

export interface OpcionesPrepararRepoGithub {
  repo: string;
  etiqueta?: string;
  mediaRelease?: string;
  project?: { owner: string; number: number; columna: string };
}

export interface ResultadoPrepararRepoGithub {
  etiqueta: string;
  mediaRelease: string;
  columnaEstado: 'no-solicitada' | 'existente' | 'creada' | 'pendiente-manual';
  detalleColumna?: string;
}

/**
 * Prepara un repositorio de GitHub para recibir reportes de MesaDeQa:
 * 1) Asegura la etiqueta (`qa:entrada` por defecto).
 * 2) Asegura el Release `_qa-media` fuera del historial Git.
 * 3) Si se indica un Project v2, añade la columna solicitada al campo `Status`
 *    conservando exactamente el `id`, `color` y `description` de cada opción existente.
 */
export async function prepararRepoGithub(
  opciones: OpcionesPrepararRepoGithub,
): Promise<ResultadoPrepararRepoGithub> {
  const etiqueta = opciones.etiqueta?.trim() || 'qa:entrada';
  const mediaRelease = opciones.mediaRelease?.trim() || '_qa-media';

  await execFileAsync(
    'gh',
    [
      'label',
      'create',
      etiqueta,
      '-R',
      opciones.repo,
      '--color',
      'FB923C',
      '--description',
      'Reportes crudos capturados con MesaDeQa',
      '--force',
    ],
    { timeout: 20_000 },
  );

  await asegurarReleaseDeMedia(opciones.repo, mediaRelease);

  if (!opciones.project) {
    return { etiqueta, mediaRelease, columnaEstado: 'no-solicitada' };
  }

  const { owner, number, columna } = opciones.project;
  const estado = await consultarEstadoProjectV2(owner, number);
  if (!estado) {
    return {
      etiqueta,
      mediaRelease,
      columnaEstado: 'pendiente-manual',
      detalleColumna: `No se encontró el campo Status en el Project #${number} de ${owner}. Añade la columna "${columna}" manualmente.`,
    };
  }

  const yaExiste = estado.options.some((o) => o.name.toLowerCase() === columna.toLowerCase());
  if (yaExiste) {
    return { etiqueta, mediaRelease, columnaEstado: 'existente' };
  }

  // Conservamos id, color y description de cada opción existente para no borrar valores en ítems ya asignados.
  const opcionesActualizadas = [
    { name: columna, color: 'ORANGE', description: 'Reportes crudos de QA pendientes de triaje' },
    ...estado.options.map((o) => ({
      id: o.id,
      name: o.name,
      color: o.color,
      description: o.description ?? '',
    })),
  ];

  const mutation = `mutation($input: UpdateProjectV2FieldInput!) {
    updateProjectV2Field(input: $input) {
      projectV2Field {
        ... on ProjectV2SingleSelectField { id options { id name } }
      }
    }
  }`;

  // Ejecutar mutación con payload JSON por archivo temporal para evitar problemas de escape con descripciones.
  const tempDir = mkdtempSync(join(tmpdir(), 'mesa-qa-proj-'));
  try {
    const payloadPath = join(tempDir, 'payload.json');
    writeFileSync(
      payloadPath,
      JSON.stringify({
        query: mutation,
        variables: {
          input: {
            fieldId: estado.fieldId,
            singleSelectOptions: opcionesActualizadas,
          },
        },
      }),
      'utf8',
    );
    await execFileAsync('gh', ['api', 'graphql', '--input', payloadPath], { timeout: 20_000 });
  } finally {
    rmSync(tempDir, { recursive: true, force: true });
  }

  return {
    etiqueta,
    mediaRelease,
    columnaEstado: 'creada',
    detalleColumna: `Columna "${columna}" añadida al inicio de Status preservando ${estado.options.length} opción(es) existente(s).`,
  };
}

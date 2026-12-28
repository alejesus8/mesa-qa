import { createServer } from 'node:http';
import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { AVISO_BORRADO_VOZ_VISTA_PREVIA } from '@mesa-qa/shared';
import { afterEach, describe, expect, it } from 'vitest';
import {
  ejecutarActualizar,
  opcionesEjecucionActualizar,
  TIMEOUT_COMANDO_ACTUALIZAR_MS,
} from './actualizar.js';
import { esquemaConfigMesaQa } from './config.js';
import { guardarReporteLocal, marcasYaRevisadas } from './destinos/local.js';
import { ejecutarDiagnostico } from './diagnostico.js';
import { copiarExtensionA, evaluarCopiaExtension, normalizarRutaWsl } from './extension-cli.js';
import { ejecutarInstalar } from './instalar.js';
import { refrescarSkillsExistentes } from './instalar-skill.js';
import { ejecutarPruebaQa } from './probar.js';
import { rutaFfmpeg } from './procesar-video.js';
import { crearMiddlewareMesaQa, iniciarServidorMesaQa } from './servidor.js';
import { alinearMarcasConSenales } from './transcribir.js';
import { audioAPcmFloat32, transcribirConWhisperEmbebido } from './whisper-local.js';

const execFileAsync = promisify(execFile);
const temporales: string[] = [];

function crearTempDir(): string {
  const dir = mkdtempSync(join(tmpdir(), 'mesa-qa-p3-'));
  temporales.push(dir);
  return dir;
}

afterEach(() => {
  while (temporales.length > 0) {
    const d = temporales.pop();
    if (d) rmSync(d, { recursive: true, force: true });
  }
});

describe('P3: diagnostico, probar, instalar, WSL y commit en /salud', () => {
  it('diagnostico devuelve los 8 checks con estado, causa y arreglo cuando falta algo', async () => {
    const dir = crearTempDir();
    const configPath = join(dir, 'config.json');
    const res = await ejecutarDiagnostico({
      ruta: dir,
      rutaConfig: configPath,
      verificarFfmpeg: async () => false,
      verificarGh: async () => false,
    });

    const nombres = res.checks.map((c) => c.nombre);
    expect(nombres).toEqual([
      'node',
      'ffmpeg',
      'gh',
      'proyecto',
      'tablero',
      'complemento',
      'extension',
      'whisper',
      'versiones',
    ]);
    const ffmpeg = res.checks.find((c) => c.nombre === 'ffmpeg');
    expect(ffmpeg?.estado).toBe('aviso');
    expect(ffmpeg?.arreglo).toContain('ffmpeg');

    const gh = res.checks.find((c) => c.nombre === 'gh');
    expect(gh?.estado).toBe('aviso');
    expect(gh?.arreglo).toContain('gh auth login');

    const proy = res.checks.find((c) => c.nombre === 'proyecto');
    expect(proy?.estado).toBe('aviso');
    expect(proy?.arreglo).toContain('mesa-qa init');
  });

  it('probar --simular valida esquema, redacta secretos y no deja residuos', async () => {
    const dir = crearTempDir();
    const configPath = join(dir, 'config.json');
    writeFileSync(
      configPath,
      JSON.stringify({
        puerto: 4747,
        carpetaPorDefecto: join(dir, 'reportes'),
        proyectos: [
          {
            id: 'demo',
            nombre: 'Demo',
            rutaLocal: dir,
            origenes: ['http://localhost:5173'],
            destino: { tipo: 'local', carpeta: join(dir, 'reportes') },
          },
        ],
      }),
      'utf8',
    );

    const res = await ejecutarPruebaQa({
      ruta: dir,
      rutaConfig: configPath,
      real: false,
    });
    expect(res.ok).toBe(true);
    expect(res.modo).toBe('simular');
    expect(res.redaccionOk).toBe(true);
    expect(res.markdownBytes).toBeGreaterThan(50);
    expect(existsSync(join(dir, 'reportes'))).toBe(false);
  });

  it('instalar --json recomienda Vite vs servidor global y --aplicar registra en rutas aisladas', async () => {
    const base = crearTempDir();
    const repoVite = join(base, 'mi-mono');
    const appsWeb = join(repoVite, 'apps', 'web');
    mkdirSync(appsWeb, { recursive: true });
    writeFileSync(join(repoVite, 'pnpm-workspace.yaml'), 'packages:\n  - apps/*\n', 'utf8');
    writeFileSync(join(appsWeb, 'vite.config.ts'), 'export default { server: { port: 5178 } };\n', 'utf8');
    await execFileAsync('git', ['init', '-b', 'main', repoVite]);

    const configPath = join(base, 'config.json');
    const destinoSkill = join(base, 'skill-dest');

    const planVite = await ejecutarInstalar({
      ruta: repoVite,
      rutaConfig: configPath,
      aplicar: false,
      verificarGh: async () => false,
    });
    expect(planVite.plan.modoRecomendado).toBe('vite-plugin');
    expect(planVite.plan.esMonorepo).toBe(true);
    expect(planVite.plan.snippetVite).toContain('try {');
    expect(planVite.plan.snippetVite).toContain('catch');
    expect(planVite.plan.snippetVite).toContain('mesaQaVitePlugin');
    expect(existsSync(configPath)).toBe(false);

    const aplicado = await ejecutarInstalar({
      ruta: repoVite,
      rutaConfig: configPath,
      aplicar: true,
      destinoSkill,
      verificarGh: async () => false,
    });
    expect(aplicado.aplicado).toBe(true);
    expect(existsSync(configPath)).toBe(true);
    expect(existsSync(join(destinoSkill, 'SKILL.md'))).toBe(true);

    // Proyecto sin Vite -> recomienda servidor-global
    const repoSinVite = join(base, 'sin-vite');
    mkdirSync(repoSinVite, { recursive: true });
    const planSinVite = await ejecutarInstalar({
      ruta: repoSinVite,
      rutaConfig: configPath,
      aplicar: false,
      verificarGh: async () => false,
    });
    expect(planSinVite.plan.modoRecomendado).toBe('servidor-global');
  });

  it('extension --copiar-a convierte rutas Windows en WSL y detecta copias viejas', () => {
    expect(normalizarRutaWsl('C:\\Users\\ana\\mesa-qa-ext', true)).toBe('/mnt/c/Users/ana/mesa-qa-ext');

    const base = crearTempDir();
    const distFake = join(base, 'dist');
    const copiaDir = join(base, 'copia-win');
    const configPath = join(base, 'config.json');
    mkdirSync(distFake, { recursive: true });
    writeFileSync(join(distFake, 'manifest.json'), JSON.stringify({ version: '0.4.0' }), 'utf8');

    const meta = copiarExtensionA(copiaDir, {
      rutaDist: distFake,
      rutaConfig: configPath,
      version: '0.3.0',
      commit: 'aaa1111',
      wsl: false,
    });
    expect(existsSync(join(meta.ruta, 'manifest.json'))).toBe(true);
    expect(existsSync(join(meta.ruta, '.mesa-qa-copia.json'))).toBe(true);

    const vieja = evaluarCopiaExtension({
      rutaDist: distFake,
      rutaConfig: configPath,
      version: '0.4.0',
      commit: 'bbb2222',
      wsl: true,
    });
    expect(vieja.desactualizada).toBe(true);
    expect(vieja.motivo).toContain('0.3.0');
    expect(vieja.arreglo).toContain('mesa-qa extension --copiar-a');

    const alDia = evaluarCopiaExtension({
      rutaDist: distFake,
      rutaConfig: configPath,
      version: '0.3.0',
      commit: 'aaa1111',
      wsl: true,
    });
    expect(alDia.desactualizada).toBe(false);
  });

  it('copiar la extensión no borra una carpeta con archivos ajenos', () => {
    const base = crearTempDir();
    const dist = join(base, 'dist');
    const ajena = join(base, 'escritorio');
    const copiaVieja = join(base, 'copia-0.1.1');
    const rutaConfig = join(base, 'config.json');
    for (const carpeta of [dist, ajena, copiaVieja]) mkdirSync(carpeta);
    const manifiesto = JSON.stringify({ name: 'MesaDeQa', version: '0.4.0' });
    writeFileSync(join(dist, 'manifest.json'), manifiesto);
    writeFileSync(join(ajena, 'informe.txt'), 'importante');
    writeFileSync(join(copiaVieja, 'manifest.json'), JSON.stringify({ name: 'MesaDeQa', version: '0.1.1' }));
    const opciones = { rutaDist: dist, rutaConfig, wsl: false };

    expect(() => copiarExtensionA(ajena, opciones)).toThrow('otros archivos');
    expect(readFileSync(join(ajena, 'informe.txt'), 'utf8')).toBe('importante');
    expect(() => copiarExtensionA(dist, opciones)).toThrow('de donde se copia');
    expect(existsSync(join(dist, 'manifest.json'))).toBe(true);
    expect(existsSync(rutaConfig)).toBe(false);

    copiarExtensionA(copiaVieja, opciones);
    expect(readFileSync(join(copiaVieja, 'manifest.json'), 'utf8')).toBe(manifiesto);
  });

  it('/salud incluye version 0.4.0 y commit compilado', async () => {
    const { server, puerto } = await iniciarServidorMesaQa({
      puerto: 0,
      obtenerConfig: () => ({
        puerto: 4747,
        carpetaPorDefecto: crearTempDir(),
        extensionesPermitidas: [],
        modeloWhisper: 'base',
        skillsInstaladas: [],
        proyectos: [],
      }),
    });
    try {
      const resp = await fetch(`http://127.0.0.1:${puerto}/salud`);
      expect(resp.status).toBe(200);
      const data = (await resp.json()) as { version: string; commit?: string };
      expect(data.version).toBe('0.5.1');
      expect(typeof data.commit).toBe('string');
      expect((data.commit ?? '').length).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

describe('mesa-qa actualizar y refresco seguro de skills', () => {
  it('se detiene si el repo de MesaDeQa tiene cambios locales sin guardar', async () => {
    const base = crearTempDir();
    const configPath = join(base, 'config.json');
    const llamados: string[] = [];

    const res = await ejecutarActualizar({
      rutaProyecto: base,
      rutaMesaQa: base,
      rutaConfig: configPath,
      leerInfo: () => ({ version: '0.4.0', commit: 'aaa1111' }),
      ejecutarComando: async (cmd, args) => {
        llamados.push(`${cmd} ${args.join(' ')}`);
        if (args.includes('status')) return ' M packages/server/src/cli.ts\n';
        return '';
      },
    });

    expect(res.ok).toBe(false);
    expect(res.error).toContain('cambios locales sin guardar');
    expect(llamados.some((c) => c.includes('pull'))).toBe(false);
    expect(llamados.some((c) => c.includes('build'))).toBe(false);
  });

  it('en --simular no ejecuta comandos ni modifica archivos pero reporta avisos de migración', async () => {
    const base = crearTempDir();
    const proyecto = join(base, 'mi-app');
    mkdirSync(proyecto, { recursive: true });
    writeFileSync(
      join(proyecto, 'package.json'),
      JSON.stringify({ devDependencies: { '@mesa-qa/vite': 'file:/ruta/local/packages/vite-plugin' } }),
      'utf8',
    );
    writeFileSync(
      join(proyecto, 'vite.config.ts'),
      'export default { plugins: [mesaQaVitePlugin({ raiz: "." })] };\n',
      'utf8',
    );
    const configPath = join(base, 'config.json');
    const llamados: string[] = [];

    const res = await ejecutarActualizar({
      rutaProyecto: proyecto,
      rutaMesaQa: base,
      rutaConfig: configPath,
      simular: true,
      leerInfo: () => ({ version: '0.4.0', commit: 'aaa1111' }),
      ejecutarComando: async (cmd, args) => {
        llamados.push(`${cmd} ${args.join(' ')}`);
        return '';
      },
    });

    expect(res.ok).toBe(true);
    expect(res.simulado).toBe(true);
    expect(res.accionesEjecutadas).toHaveLength(0);
    expect(res.accionesPlaneadas.some((a) => a.includes('git'))).toBe(true);
    expect(res.avisosMigracion).toHaveLength(2);
    expect(llamados.some((c) => c.includes('pull') || c.includes('build'))).toBe(false);
  });

  it('ejecuta pull, install, build, actualiza extensión registrada y solo skills existentes', async () => {
    const base = crearTempDir();
    const distFake = join(base, 'dist');
    const copiaWin = join(base, 'ext-win');
    const homeFake = join(base, 'home');
    const skillExistente = join(homeFake, '.claude', 'skills', 'triaje-qa', 'SKILL.md');
    const skillInexistente = join(homeFake, '.codex', 'skills', 'triaje-qa', 'SKILL.md');
    const configPath = join(base, 'config.json');

    mkdirSync(distFake, { recursive: true });
    writeFileSync(join(distFake, 'manifest.json'), JSON.stringify({ version: '0.4.0' }), 'utf8');
    mkdirSync(join(homeFake, '.claude', 'skills', 'triaje-qa'), { recursive: true });
    writeFileSync(skillExistente, 'version vieja', 'utf8');

    copiarExtensionA(copiaWin, {
      rutaDist: distFake,
      rutaConfig: configPath,
      version: '0.3.0',
      commit: 'aaa1111',
      wsl: false,
    });

    let lectura = 0;
    const llamados: string[] = [];
    const res = await ejecutarActualizar({
      rutaProyecto: base,
      rutaMesaQa: base,
      rutaConfig: configPath,
      rutaDistExtension: distFake,
      homeDir: homeFake,
      leerInfo: () => {
        lectura += 1;
        return lectura === 1
          ? { version: '0.3.0', commit: 'aaa1111' }
          : { version: '0.4.0', commit: 'bbb2222' };
      },
      ejecutarComando: async (cmd, args) => {
        llamados.push(`${cmd} ${args.join(' ')}`);
        return '';
      },
    });

    expect(res.ok).toBe(true);
    expect(res.antes.version).toBe('0.3.0');
    expect(res.despues.version).toBe('0.4.0');
    expect(llamados.some((c) => c.includes('pull --ff-only'))).toBe(true);
    expect(llamados.some((c) => c.includes('install'))).toBe(true);
    expect(llamados.some((c) => c.includes('build'))).toBe(true);
    expect(res.extensionActualizada).toBe(copiaWin);
    const meta = JSON.parse(readFileSync(join(copiaWin, '.mesa-qa-copia.json'), 'utf8')) as {
      version: string;
      commit: string;
    };
    expect(meta.version).toBe('0.4.0');
    expect(meta.commit).toBe('bbb2222');
    expect(res.skillsActualizadas).toEqual([skillExistente]);
    expect(existsSync(skillInexistente)).toBe(false);
    expect(readFileSync(skillExistente, 'utf8')).toContain('.mesa-qa/triaje.md');
    expect(res.pasosManuales.some((p) => p.includes('Recargar'))).toBe(true);

    // También probar refrescarSkillsExistentes con rutas explícitas (.mdc de Cursor)
    const mdcPath = join(base, 'triaje-qa.mdc');
    writeFileSync(mdcPath, 'vieja', 'utf8');
    const actualizadas = refrescarSkillsExistentes({
      rutasRegistradas: [mdcPath, join(base, 'no-existe.md')],
      contenidoSkill: '---\nname: triaje-qa\ndescription: demo\n---\n\n# Nueva\n',
    });
    expect(actualizadas).toEqual([mdcPath]);
    expect(readFileSync(mdcPath, 'utf8')).toContain('alwaysApply: false');
    expect(readFileSync(mdcPath, 'utf8')).toContain('# Nueva');
  });
});

describe('v0.5.0: Whisper local embebido, selector de popup y alineación en pausas', () => {
  it('convierte audio real con ffmpeg a PCM Float32 16 kHz y mapea chunks de Whisper', async () => {
    const dir = crearTempDir();
    const audioPath = join(dir, 'tono.ogg');
    await execFileAsync(rutaFfmpeg(), [
      '-y',
      '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1',
      '-c:a', 'libopus', '-b:a', '32k',
      audioPath,
    ]);

    const pcm = await audioAPcmFloat32(audioPath);
    expect(pcm).toBeInstanceOf(Float32Array);
    expect(pcm.length).toBeGreaterThan(8000);

    let opcionesRecibidas: Record<string, unknown> | undefined;
    const segmentos = await transcribirConWhisperEmbebido(audioPath, {
      ejecutarAsr: async (_input, opts) => {
        opcionesRecibidas = opts;
        return {
          chunks: [
            { timestamp: [0, 1.5], text: ' Este botón está corrido ' },
            { timestamp: [2.0, null], text: 'y aquí falta espacio' },
          ],
        };
      },
    });
    expect(opcionesRecibidas?.language).toBe('spanish');
    expect(opcionesRecibidas?.task).toBe('transcribe');
    expect(opcionesRecibidas?.return_timestamps).toBe(true);
    expect(segmentos).toHaveLength(2);
    expect(segmentos[0]).toEqual({ inicioSeg: 0, finSeg: 1.5, texto: 'Este botón está corrido' });
    expect(segmentos[1]?.texto).toBe('y aquí falta espacio');
    expect(segmentos[1]?.finSeg).toBeGreaterThan(2.0);
  }, 20_000);

  it('asigna al segmento más cercano un clic hecho en una pausa breve (hasta 2500 ms)', () => {
    const el = {
      selector: 'button.guardar',
      etiqueta: 'button',
      texto: 'Guardar',
      rect: { x: 0, y: 0, width: 100, height: 40 },
      atributosClave: {},
      estilosComputados: {},
      origen: { componente: 'BotonGuardar', fuente: 'react-fiber' as const },
      arbolComponentes: ['BotonGuardar'],
    };
    const marcas = alinearMarcasConSenales(
      [
        { inicioSeg: 0, finSeg: 1, texto: 'Primero miro aquí' },
        { inicioSeg: 5, finSeg: 6, texto: 'Luego subo esto' },
      ],
      [
        { tMs: 2500, gesto: 'clic', pinNumero: 1, x: 10, y: 10, elemento: el, elementosEnArea: [] },
      ],
      0,
    );
    expect(marcas[0]?.elementosSenalados).toHaveLength(1);
    expect(marcas[0]?.elementosSenalados[0]?.pinNumero).toBe(1);
    expect(marcas[1]?.elementosSenalados).toHaveLength(0);
  });

  it('GET /transcripcion/estado y POST /proyecto/transcripcion persisten sin borrar campos y bloquean web', async () => {
    const dir = crearTempDir();
    const configPath = join(dir, 'config.json');
    const configInicial = esquemaConfigMesaQa.parse({
      carpetaPorDefecto: dir,
      proyectos: [
        {
          id: 'mi-app',
          nombre: 'Mi App',
          rutaLocal: dir,
          origenes: ['http://localhost:5173'],
          respaldoLocal: join(dir, 'respaldo'),
          destino: {
            tipo: 'github',
            repo: 'tu-usuario/mi-app',
            etiqueta: 'qa:entrada',
            mediaRelease: '_qa-media',
            project: { owner: 'tu-usuario', number: 2, columna: 'Bandeja QA' },
          },
        },
      ],
    });
    writeFileSync(configPath, JSON.stringify(configInicial, null, 2), 'utf8');

    const { server, puerto } = await iniciarServidorMesaQa({
      puerto: 0,
      rutaConfig: configPath,
    });
    try {
      const base = `http://127.0.0.1:${puerto}`;
      const est = await (await fetch(`${base}/transcripcion/estado?url=http://localhost:5173`)).json() as {
        modelo: string;
        llavesDetectadas: Record<string, boolean>;
      };
      expect(est.modelo).toBe('base');
      expect(typeof est.llavesDetectadas.groq).toBe('boolean');

      // Página web bloqueada con 403
      const webBloq = await fetch(`${base}/proyecto/transcripcion`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          origin: 'https://sitio-externo.example',
        },
        body: JSON.stringify({ proyectoId: 'mi-app', transcripcion: 'externa' }),
      });
      expect(webBloq.status).toBe(403);

      // Cliente local/extensión sí puede cambiar la política y conserva respaldoLocal y project
      const okRes = await fetch(`${base}/proyecto/transcripcion`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          proyectoId: 'mi-app',
          transcripcion: 'navegador',
          modeloWhisper: 'tiny',
        }),
      });
      expect(okRes.status).toBe(200);
      const guardado = JSON.parse(readFileSync(configPath, 'utf8')) as {
        modeloWhisper: string;
        proyectos: Array<{
          transcripcion: string;
          respaldoLocal?: string;
          destino: { project?: { number: number } };
        }>;
      };
      expect(guardado.modeloWhisper).toBe('tiny');
      expect(guardado.proyectos[0]?.transcripcion).toBe('navegador');
      expect(guardado.proyectos[0]?.respaldoLocal).toBe(join(dir, 'respaldo'));
      expect(guardado.proyectos[0]?.destino.project?.number).toBe(2);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('una página sin proyecto nunca hereda la política de voz de otro proyecto', async () => {
    const dir = crearTempDir();
    const configPath = join(dir, 'config.json');
    const ajeno = {
      id: 'ajeno',
      nombre: 'Ajeno',
      rutaLocal: dir,
      origenes: ['http://localhost:5001'],
      // `ninguna` delata la herencia igual que `externa`, sin llamar a un servicio.
      transcripcion: 'ninguna',
      destino: { tipo: 'local', carpeta: dir },
    };
    writeFileSync(configPath, JSON.stringify({ carpetaPorDefecto: dir, proyectos: [ajeno] }), 'utf8');
    const video = join(dir, 'voz.webm');
    await execFileAsync(rutaFfmpeg(), [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libopus', video,
    ]);

    const modelosAntes = process.env.MESA_QA_MODELOS_DIR;
    process.env.MESA_QA_MODELOS_DIR = join(dir, 'sin-modelos');
    const { server, puerto } = await iniciarServidorMesaQa({ puerto: 0, rutaConfig: configPath });
    const enviar = (ruta: string, cuerpo: unknown) =>
      fetch(`http://127.0.0.1:${puerto}${ruta}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(cuerpo),
      });
    try {
      const url = 'http://localhost:9999/';
      const res = await enviar('/transcribir', {
        url,
        videoBase64: readFileSync(video).toString('base64'),
      });
      expect(((await res.json()) as { proveedor: string }).proveedor).toBe('solo-local');

      const cambio = await enviar('/proyecto/transcripcion', {
        proyectoId: 'no-existe',
        url,
        transcripcion: 'externa',
      });
      expect(cambio.status).toBe(404);
      expect(readFileSync(configPath, 'utf8')).not.toContain('externa');
    } finally {
      if (modelosAntes === undefined) delete process.env.MESA_QA_MODELOS_DIR;
      else process.env.MESA_QA_MODELOS_DIR = modelosAntes;
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  }, 20_000);

  it('respeta la frase que la persona borró en la vista previa', () => {
    const marca = (texto: string, origen?: 'navegador' | 'servidor' | 'usuario') => ({
      tInicioMs: 0,
      tFinMs: 1,
      texto,
      ...(origen ? { origen } : {}),
      elementosSenalados: [],
    });
    expect(marcasYaRevisadas([marca('')])).toBe(true);
    expect(marcasYaRevisadas([marca('(Sin transcripción en vivo)')])).toBe(false);
    expect(marcasYaRevisadas([])).toBe(false);
    expect(marcasYaRevisadas([marca('texto de chrome', 'navegador')], 'externa')).toBe(false);
    expect(marcasYaRevisadas([marca('texto de chrome', 'navegador')], 'navegador')).toBe(true);
    expect(marcasYaRevisadas([marca('texto de chrome', 'navegador')], 'local')).toBe(true);
    expect(marcasYaRevisadas([marca('', 'usuario')], 'externa')).toBe(true);
    expect(
      marcasYaRevisadas([marca('editado', 'usuario'), marca('chrome', 'navegador')], 'externa'),
    ).toBe(true);
    expect(marcasYaRevisadas([marca('servidor', 'servidor')], 'externa')).toBe(true);
  });

  it('middleware de Vite rechaza cambiar un proyecto ajeno en config global y no pisa cacheProyecto', async () => {
    const dir = crearTempDir();
    const configPath = join(dir, 'config.json');
    const appB = {
      id: 'app-b',
      nombre: 'App B',
      rutaLocal: dir,
      origenes: ['http://localhost:5002'],
      transcripcion: 'local',
      destino: { tipo: 'local', carpeta: dir },
    };
    writeFileSync(configPath, JSON.stringify({ carpetaPorDefecto: dir, proyectos: [appB] }), 'utf8');

    const middleware = crearMiddlewareMesaQa({
      rutaRepo: dir,
      rutaConfig: configPath,
      proyecto: {
        id: 'app-a',
        nombre: 'App A',
        rutaLocal: dir,
        origenes: ['http://localhost:5001'],
        transcripcion: 'local',
        destino: { tipo: 'local', carpeta: dir },
      },
      monitorGh: { estado: () => true, refrescar: () => undefined },
    });

    const server = createServer((req, res) => {
      middleware(req, res, () => {
        res.writeHead(404);
        res.end('no');
      });
    });
    await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', () => resolve()));
    const addr = server.address();
    const puerto = typeof addr === 'object' && addr ? addr.port : 0;
    try {
      const cambio = await fetch(`http://127.0.0.1:${puerto}/__mesa-qa/proyecto/transcripcion`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ proyectoId: 'app-b', transcripcion: 'externa' }),
      });
      expect(cambio.status).toBe(404);
      expect(readFileSync(configPath, 'utf8')).not.toContain('externa');

      const man = (await (
        await fetch(`http://127.0.0.1:${puerto}/.well-known/mesa-qa.json`)
      ).json()) as { proyecto: { id: string } };
      expect(man.proyecto.id).toBe('app-a');
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });

  it('guardarReporteLocal en externa mejora marcas de navegador y respeta ediciones o borrados del usuario', async () => {
    const dir = crearTempDir();
    const video = join(dir, 'voz.webm');
    await execFileAsync(rutaFfmpeg(), [
      '-y', '-f', 'lavfi', '-i', 'sine=frequency=440:duration=1', '-c:a', 'libopus', video,
    ]);
    const videoBase64 = readFileSync(video).toString('base64');

    const crearSolicitud = (marcasDeVoz: Array<{ tInicioMs: number; tFinMs: number; texto: string; origen?: 'navegador' | 'servidor' | 'usuario'; elementosSenalados: [] }>) => ({
      reporte: {
        id: 'rep-voz-externa-1',
        creadoEn: '2026-12-28T00:00:00.000Z',
        modo: 'voz' as const,
        titulo: 'Prueba voz',
        descripcion: '',
        tipo: 'mejora' as const,
        url: 'http://localhost:5173/',
        viewport: { ancho: 1280, alto: 720, escala: 1 },
        userAgent: 'test',
        proyectoId: 'mi-app',
        cabecerasContexto: {},
        pines: [],
        operacionesMaqueta: [],
        marcasDeVoz,
        senalesDeVoz: [],
        inicioGrabacionMs: 1000,
        telemetria: [],
      },
      adjuntosBase64: { videoWebm: videoBase64 },
    });

    // 1) Marcas intactas de Chrome -> llama al transcriptor con soloProveedoresExternos y reemplaza
    let llamadas = 0;
    let soloExternos: boolean | undefined;
    const resMejorado = await guardarReporteLocal(
      join(dir, 'out1'),
      crearSolicitud([{ tInicioMs: 1000, tFinMs: 2000, texto: 'borrador chrome', origen: 'navegador', elementosSenalados: [] }]),
      {
        politicaTranscripcion: 'externa',
        transcribirAudio: async (_ruta, _pol, opts) => {
          llamadas++;
          soloExternos = opts?.soloProveedoresExternos;
          return {
            proveedor: 'groq-whisper',
            segmentos: [{ inicioSeg: 0, finSeg: 1, texto: 'texto mejorado por api' }],
          };
        },
      },
    );
    expect(llamadas).toBe(1);
    expect(soloExternos).toBe(true);
    expect(resMejorado.reporteCompleto.marcasDeVoz[0]?.texto).toBe('texto mejorado por api');
    expect(resMejorado.reporteCompleto.marcasDeVoz[0]?.origen).toBe('servidor');

    // 2) Si la API externa no devuelve segmentos, conserva intactas las marcas de Chrome
    const resFallback = await guardarReporteLocal(
      join(dir, 'out2'),
      crearSolicitud([{ tInicioMs: 1000, tFinMs: 2000, texto: 'borrador chrome', origen: 'navegador', elementosSenalados: [] }]),
      {
        politicaTranscripcion: 'externa',
        transcribirAudio: async () => ({ proveedor: 'web-speech+ia', segmentos: [] }),
      },
    );
    expect(resFallback.reporteCompleto.marcasDeVoz[0]?.texto).toBe('borrador chrome');

    // 3) Si la persona editó o borró la frase, NO llama al transcriptor
    let llamadasUsuario = 0;
    const resUsuario = await guardarReporteLocal(
      join(dir, 'out3'),
      crearSolicitud([{ tInicioMs: 1000, tFinMs: 2000, texto: '', origen: 'usuario', elementosSenalados: [] }]),
      {
        politicaTranscripcion: 'externa',
        transcribirAudio: async () => {
          llamadasUsuario++;
          return { proveedor: 'groq-whisper', segmentos: [{ inicioSeg: 0, finSeg: 1, texto: 'no debe volver' }] };
        },
      },
    );
    expect(llamadasUsuario).toBe(0);
    expect(resUsuario.reporteCompleto.marcasDeVoz[0]?.texto).toBe('');
  }, 20_000);
});

describe('v0.5.1: sin CUDA en onnxruntime-node, timeout de actualizar y aviso de borrado en voz', () => {
  it('desactiva descarga de CUDA en package.json, CI y actualizar, y sube el timeout', () => {
    const raiz = process.cwd();
    const pkg = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8')) as {
      pnpm?: { onlyBuiltDependencies?: string[]; ignoredBuiltDependencies?: string[] };
    };
    expect(pkg.pnpm?.onlyBuiltDependencies ?? []).not.toContain('onnxruntime-node');
    expect(pkg.pnpm?.ignoredBuiltDependencies ?? []).toContain('onnxruntime-node');

    const workflow = readFileSync(join(raiz, '.github', 'workflows', 'verificar.yml'), 'utf8');
    expect(workflow).toContain('ONNXRUNTIME_NODE_INSTALL_CUDA: skip');

    expect(TIMEOUT_COMANDO_ACTUALIZAR_MS).toBeGreaterThanOrEqual(600_000);
    const opts = opcionesEjecucionActualizar('/tmp/demo', {});
    expect(opts.timeout).toBe(TIMEOUT_COMANDO_ACTUALIZAR_MS);
    expect(opts.env.ONNXRUNTIME_NODE_INSTALL_CUDA).toBe('skip');

    const optsExplicito = opcionesEjecucionActualizar('/tmp/demo', {
      ONNXRUNTIME_NODE_INSTALL_CUDA: 'v12',
    });
    expect(optsExplicito.env.ONNXRUNTIME_NODE_INSTALL_CUDA).toBe('v12');
  });

  it('muestra aviso de borrado en vista previa de voz y limpia proyectoActual si falla refrescarEstado', () => {
    const raiz = process.cwd();
    expect(AVISO_BORRADO_VOZ_VISTA_PREVIA).toContain('video');
    expect(AVISO_BORRADO_VOZ_VISTA_PREVIA).toContain('audio adjuntos');
    expect(AVISO_BORRADO_VOZ_VISTA_PREVIA.toLowerCase()).toContain('descarta');

    const vistaPrevia = readFileSync(
      join(raiz, 'packages', 'extension', 'src', 'ui', 'senalar-y-hablar.ts'),
      'utf8',
    );
    expect(vistaPrevia).toContain('AVISO_BORRADO_VOZ_VISTA_PREVIA');

    const content = readFileSync(join(raiz, 'packages', 'extension', 'src', 'content.ts'), 'utf8');
    const bloqueCatch = content.match(/catch\s*\{[\s\S]*?actualizarUiEstado\(\);/);
    expect(bloqueCatch?.[0]).toContain('proyectoActual = undefined;');
  });
});

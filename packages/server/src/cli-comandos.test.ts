import { execFile } from 'node:child_process';
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { afterEach, describe, expect, it } from 'vitest';
import { ejecutarDiagnostico } from './diagnostico.js';
import { copiarExtensionA, evaluarCopiaExtension, normalizarRutaWsl } from './extension-cli.js';
import { ejecutarInstalar } from './instalar.js';
import { ejecutarPruebaQa } from './probar.js';
import { iniciarServidorMesaQa } from './servidor.js';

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

  it('/salud incluye version 0.4.0 y commit compilado', async () => {
    const { server, puerto } = await iniciarServidorMesaQa({
      puerto: 0,
      obtenerConfig: () => ({
        puerto: 4747,
        carpetaPorDefecto: crearTempDir(),
        extensionesPermitidas: [],
        proyectos: [],
      }),
    });
    try {
      const resp = await fetch(`http://127.0.0.1:${puerto}/salud`);
      expect(resp.status).toBe(200);
      const data = (await resp.json()) as { version: string; commit?: string };
      expect(data.version).toBe('0.4.0');
      expect(typeof data.commit).toBe('string');
      expect((data.commit ?? '').length).toBeGreaterThan(0);
    } finally {
      await new Promise<void>((resolve) => server.close(() => resolve()));
    }
  });
});

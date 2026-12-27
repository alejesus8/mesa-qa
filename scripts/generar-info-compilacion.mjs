import { execFileSync } from 'node:child_process';
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const raiz = join(dirname(fileURLToPath(import.meta.url)), '..');
const pkg = JSON.parse(readFileSync(join(raiz, 'package.json'), 'utf8'));

let commit = 'desconocido';
try {
  commit = execFileSync('git', ['-C', raiz, 'rev-parse', '--short', 'HEAD'], {
    encoding: 'utf8',
    timeout: 3000,
  }).trim();
} catch {
  // Fuera de un repositorio git.
}

const salida = join(raiz, 'packages', 'server', 'dist', 'build-info.json');
mkdirSync(dirname(salida), { recursive: true });
writeFileSync(
  salida,
  `${JSON.stringify({ version: pkg.version, commit, compiladoEn: new Date().toISOString() }, null, 2)}\n`,
  'utf8',
);
console.log(`build-info.json generado: v${pkg.version} (${commit})`);

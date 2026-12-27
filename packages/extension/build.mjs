import { copyFileSync, mkdirSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { build } from 'esbuild';

const raiz = dirname(fileURLToPath(import.meta.url));
const dist = join(raiz, 'dist');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
  }
  return (c ^ 0xffffffff) >>> 0;
}

function chunkPng(tipo, datos) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(datos.length, 0);
  const tag = Buffer.from(tipo, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([tag, datos])), 0);
  return Buffer.concat([len, tag, datos, crc]);
}

/** Genera un icono PNG sencillo de MesaDeQa (círculo ámbar/esmeralda sobre fondo grafito). */
function crearIconoPng(tam) {
  const raw = Buffer.alloc(tam * (1 + tam * 4));
  const centro = (tam - 1) / 2;
  const radioExt = tam * 0.44;
  const radioInt = tam * 0.18;

  for (let y = 0; y < tam; y++) {
    const fila = y * (1 + tam * 4);
    raw[fila] = 0;
    for (let x = 0; x < tam; x++) {
      const dx = x - centro;
      const dy = y - centro;
      const d = Math.hypot(dx, dy);
      const px = fila + 1 + x * 4;
      if (d <= radioInt) {
        // Punto central rojo coral (indicador de grabación QA)
        raw[px] = 244;
        raw[px + 1] = 63;
        raw[px + 2] = 94;
        raw[px + 3] = 255;
      } else if (d <= radioExt && d >= radioExt - Math.max(1.5, tam * 0.08)) {
        // Anillo verde esmeralda (mira)
        raw[px] = 16;
        raw[px + 1] = 185;
        raw[px + 2] = 129;
        raw[px + 3] = 255;
      } else if (d <= radioExt) {
        raw[px] = 24;
        raw[px + 1] = 24;
        raw[px + 2] = 27;
        raw[px + 3] = 255;
      } else {
        raw[px] = 0;
        raw[px + 1] = 0;
        raw[px + 2] = 0;
        raw[px + 3] = 0;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(tam, 0);
  ihdr.writeUInt32BE(tam, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunkPng('IHDR', ihdr),
    chunkPng('IDAT', deflateSync(raw)),
    chunkPng('IEND', Buffer.alloc(0)),
  ]);
}

rmSync(dist, { recursive: true, force: true });
mkdirSync(join(dist, 'icons'), { recursive: true });

const comunes = {
  bundle: true,
  sourcemap: false,
  target: ['chrome120'],
  logLevel: 'info',
};

await Promise.all([
  build({ ...comunes, entryPoints: [join(raiz, 'src/background.ts')], format: 'esm', outfile: join(dist, 'background.js') }),
  build({ ...comunes, entryPoints: [join(raiz, 'src/offscreen.ts')], format: 'iife', outfile: join(dist, 'offscreen.js') }),
  build({ ...comunes, entryPoints: [join(raiz, 'src/injector-red.ts')], format: 'iife', outfile: join(dist, 'injector-red.js') }),
  build({ ...comunes, entryPoints: [join(raiz, 'src/content.ts')], format: 'iife', outfile: join(dist, 'content.js') }),
  build({ ...comunes, entryPoints: [join(raiz, 'src/popup.ts')], format: 'iife', outfile: join(dist, 'popup.js') }),
  build({ ...comunes, entryPoints: [join(raiz, 'src/permisos.ts')], format: 'iife', outfile: join(dist, 'permisos.js') }),
]);

for (const archivo of ['manifest.json', 'offscreen.html', 'popup.html', 'permisos.html']) {
  copyFileSync(join(raiz, archivo), join(dist, archivo));
}
for (const tam of [16, 48, 128]) {
  writeFileSync(join(dist, 'icons', `icon-${tam}.png`), crearIconoPng(tam));
}
console.log('Extensión MesaDeQa compilada en', dist);

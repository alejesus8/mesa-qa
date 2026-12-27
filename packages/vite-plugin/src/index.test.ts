import { describe, expect, it } from 'vitest';
import { estamparOrigenJsx } from './index.js';

describe('estamparOrigenJsx', () => {
  it('agrega data-qa-origen con ruta, línea y componente sin tocar Fragment ni genéricos', () => {
    const entrada = [
      'export function BotonGuardar() {',
      '  const x = useState<string>("");',
      '  return (',
      '    <Fragment>',
      '      <button className="btn">Guardar</button>',
      '      <span data-qa-origen="manual">Ya marcado</span>',
      '    </Fragment>',
      '  );',
      '}',
    ].join('\n');

    const salida = estamparOrigenJsx(entrada, 'src/BotonGuardar.tsx');
    expect(salida).toContain('useState<string>("")');
    expect(salida).toContain('<Fragment>');
    expect(salida).toContain('<button data-qa-origen="src/BotonGuardar.tsx:5:BotonGuardar" className="btn">');
    expect(salida).toContain('<span data-qa-origen="manual">');
  });
});

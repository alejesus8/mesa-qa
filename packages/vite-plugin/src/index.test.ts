import ts from 'typescript';
import { describe, expect, it } from 'vitest';
import { estamparOrigenJsx, estamparOrigenJsxConMapa, mesaQaVitePlugin } from './index.js';

function contarErroresSintacticos(codigo: string): number {
  const sf = ts.createSourceFile('prueba.tsx', codigo, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const conDiags = sf as ts.SourceFile & { parseDiagnostics?: ts.Diagnostic[] };
  return conDiags.parseDiagnostics?.length ?? 0;
}

describe('estamparOrigenJsx (AST de TypeScript + Source Map v3)', () => {
  it('agrega data-qa-origen sin tocar Fragment, <> ni genéricos de TypeScript', () => {
    const entrada = [
      'export function BotonGuardar() {',
      '  const x = useState<string>("");',
      '  return (',
      '    <>',
      '      <Fragment>',
      '        <button className="btn">Guardar</button>',
      '        <span data-qa-origen="manual">Ya marcado</span>',
      '      </Fragment>',
      '    </>',
      '  );',
      '}',
    ].join('\n');

    const salida = estamparOrigenJsx(entrada, 'src/BotonGuardar.tsx');
    expect(contarErroresSintacticos(salida)).toBe(0);
    expect(salida).toContain('useState<string>("")');
    expect(salida).toContain('<>');
    expect(salida).toContain('<Fragment>');
    expect(salida).toContain('<button data-qa-origen="src/BotonGuardar.tsx:6:BotonGuardar" className="btn">');
    expect(salida).toContain('<span data-qa-origen="manual">');

    // Idempotencia: correr dos veces no duplica data-qa-origen
    expect(estamparOrigenJsx(salida, 'src/BotonGuardar.tsx')).toBe(salida);
  });

  it('cubre etiquetas multilínea, pegadas a llave y genéricas simple/anidada con JSX válido', () => {
    const entrada = [
      'export const Pantalla = memo(() => {',
      '  return (',
      '    <Ventana',
      '      titulo="Panel"',
      '      acciones={<Boton />}',
      '    >',
      '      <Combobox<Opcion> opciones={[]} />',
      '      <Tabla<Record<string, number>>',
      '        datos={[]}',
      '      />',
      '    </Ventana>',
      '  );',
      '});',
    ].join('\n');

    const salida = estamparOrigenJsx(entrada, 'src/Pantalla.tsx');
    expect(contarErroresSintacticos(salida)).toBe(0);
    expect(salida).toContain('<Ventana data-qa-origen="src/Pantalla.tsx:3:Pantalla"');
    expect(salida).toContain('acciones={<Boton data-qa-origen="src/Pantalla.tsx:5:Pantalla" />}');
    expect(salida).toContain('<Combobox<Opcion> data-qa-origen="src/Pantalla.tsx:7:Pantalla" opciones={[]} />');
    expect(salida).toContain('<Tabla<Record<string, number>> data-qa-origen="src/Pantalla.tsx:8:Pantalla"');
  });

  it('genera un Source Map v3 válido cuando realiza inserciones', () => {
    const entrada = 'export function Caja() {\n  return <div className="caja">ok</div>;\n}\n';
    const { code, map } = estamparOrigenJsxConMapa(entrada, 'src/Caja.tsx');
    expect(code).toContain('data-qa-origen="src/Caja.tsx:2:Caja"');
    expect(map).not.toBeNull();
    expect(map?.version).toBe(3);
    expect(map?.sources).toEqual(['src/Caja.tsx']);
    expect(map?.sourcesContent).toEqual([entrada]);
    const lineasMap = map?.mappings.split(';') ?? [];
    expect(lineasMap).toHaveLength(entrada.split('\n').length);
    // La línea 2 (índice 1) debe contener más de un segmento VLQ por la inserción del atributo
    expect((lineasMap[1] ?? '').includes(',')).toBe(true);
  });

  it('no lanza excepción en transform ante código incompleto ni al inicializar soloOrigen', () => {
    const plugin = mesaQaVitePlugin({ raiz: process.cwd(), soloOrigen: true });
    expect(() => plugin.transform('export function Rota() { return <div', '/tmp/Rota.tsx')).not.toThrow();
    expect(() => plugin.configureServer({ middlewares: { use: () => undefined } })).not.toThrow();
  });
});

import { describe, expect, it } from 'vitest';
import { MARCA_REDACTADO, redactarCabeceras, redactarObjeto, redactarTexto } from './redaccion.js';

describe('redaccion', () => {
  it('redacta cabeceras de autenticación y conserva solo las de contexto permitidas', () => {
    const resultado = redactarCabeceras(
      {
        Authorization: 'Bearer eyJhbGciOi.secreto.firma',
        Cookie: 'better-auth.session_token=abc123',
        'Set-Cookie': 'sid=xyz; HttpOnly',
        'X-Api-Key': 'llave-privada',
        'Ceiba-Empresa': 'emp-001',
        'X-Otra-Cabecera': 'no-debe-salir',
      },
      ['ceiba-empresa'],
    );

    expect(resultado).toEqual({
      authorization: MARCA_REDACTADO,
      cookie: MARCA_REDACTADO,
      'set-cookie': MARCA_REDACTADO,
      'x-api-key': MARCA_REDACTADO,
      'ceiba-empresa': 'emp-001',
    });
    expect(resultado['x-otra-cabecera']).toBeUndefined();
  });

  it('ofusca tokens Bearer, JWT y asignaciones sensibles en texto', () => {
    const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.abc123xyz';
    const salida = redactarTexto(`Error con Bearer mi_token_123 y jwt ${jwt} password="MiClaveSuperSecreta"`);

    expect(salida).not.toContain('mi_token_123');
    expect(salida).not.toContain('eyJhbGciOi');
    expect(salida).not.toContain('MiClaveSuperSecreta');
    expect(salida).toContain(MARCA_REDACTADO);
  });

  it('redacta claves sensibles y corta referencias circulares', () => {
    const entrada: Record<string, unknown> = {
      usuario: 'ana',
      clave: '123',
      anidado: { tokenAcceso: 'abc', visible: 'ok' },
    };
    entrada.propia = entrada;

    const salida = redactarObjeto(entrada);
    expect(salida.usuario).toBe('ana');
    expect(salida.clave).toBe(MARCA_REDACTADO);
    expect((salida.anidado as Record<string, unknown>).tokenAcceso).toBe(MARCA_REDACTADO);
    expect((salida.anidado as Record<string, unknown>).visible).toBe('ok');
    expect(salida.propia).toBe('[CIRCULAR]');
  });
});

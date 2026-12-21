import { describe, expect, it } from 'vitest';
import { surfaceClass, SURFACE_CHROME, SURFACE_RAISED, SURFACE_SUNKEN, SURFACE_SCRIM } from './surface';

describe('surfaceClass', () => {
  it('solo chrome y scrim llevan blur', () => {
    expect(SURFACE_CHROME).toMatch(/backdrop-blur-\[var\(--blur-chrome\)\]/);
    expect(SURFACE_SCRIM).toMatch(/backdrop-blur-\[var\(--blur-chrome\)\]/);
    expect(SURFACE_RAISED).not.toMatch(/backdrop-blur/);
    expect(SURFACE_SUNKEN).not.toMatch(/backdrop-blur/);
  });

  it('cada variante usa su propio token de superficie', () => {
    expect(SURFACE_CHROME).toContain('var(--surface-chrome)');
    expect(SURFACE_RAISED).toContain('var(--surface-raised)');
    expect(SURFACE_SUNKEN).toContain('var(--surface-sunken)');
    expect(SURFACE_SCRIM).toContain('var(--surface-scrim)');
  });

  it('chrome y raised flotan hacia afuera; sunken se hunde hacia adentro', () => {
    expect(SURFACE_CHROME).toContain('var(--shadow-floating)');
    expect(SURFACE_RAISED).toContain('var(--shadow-raised)');
    // Pedido explícito: columnas con profundidad también, no planas — pero
    // `--shadow-sunken` es `inset` (hacia adentro, el hueco donde se apoyan
    // las tarjetas), nunca el mismo token `--shadow-raised`/`--shadow-floating`
    // que usan las superficies que SÍ flotan por encima del fondo.
    expect(SURFACE_SUNKEN).toContain('var(--shadow-sunken)');
    expect(SURFACE_SUNKEN).not.toContain('var(--shadow-raised)');
    expect(SURFACE_SUNKEN).not.toContain('var(--shadow-floating)');
  });

  it('surfaceClass devuelve la constante de su variante', () => {
    expect(surfaceClass('chrome')).toBe(SURFACE_CHROME);
    expect(surfaceClass('raised')).toBe(SURFACE_RAISED);
    expect(surfaceClass('sunken')).toBe(SURFACE_SUNKEN);
    expect(surfaceClass('scrim')).toBe(SURFACE_SCRIM);
  });
});

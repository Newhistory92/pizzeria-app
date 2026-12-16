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

  it('chrome y raised llevan sombra; sunken no', () => {
    expect(SURFACE_CHROME).toContain('var(--shadow-floating)');
    expect(SURFACE_RAISED).toContain('var(--shadow-raised)');
    expect(SURFACE_SUNKEN).not.toContain('shadow');
  });

  it('surfaceClass devuelve la constante de su variante', () => {
    expect(surfaceClass('chrome')).toBe(SURFACE_CHROME);
    expect(surfaceClass('raised')).toBe(SURFACE_RAISED);
    expect(surfaceClass('sunken')).toBe(SURFACE_SUNKEN);
    expect(surfaceClass('scrim')).toBe(SURFACE_SCRIM);
  });
});

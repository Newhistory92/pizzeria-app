import { act, renderHook } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSidebarCollapsed } from './use-sidebar-collapsed';

const STORAGE_KEY = 'dashboard.sidebar.collapsed';

beforeEach(() => {
  localStorage.clear();
});

describe('useSidebarCollapsed', () => {
  it('arranca expandido cuando no hay nada guardado', () => {
    const { result } = renderHook(() => useSidebarCollapsed());
    expect(result.current.collapsed).toBe(false);
  });

  it('recuerda el estado colapsado entre montajes', () => {
    const first = renderHook(() => useSidebarCollapsed());
    act(() => {
      first.result.current.toggle();
    });
    expect(first.result.current.collapsed).toBe(true);

    // Un segundo montaje (equivalente a recargar la página) tiene que leer
    // lo que el primero dejó guardado, no arrancar de cero. `renderHook`
    // flushea el `useEffect` de montaje antes de devolver el control, así
    // que el valor ya refleja lo guardado sin necesidad de un `act` extra.
    const second = renderHook(() => useSidebarCollapsed());
    expect(second.result.current.collapsed).toBe(true);
  });

  it('toggle persiste el valor en localStorage bajo la clave documentada', () => {
    const { result } = renderHook(() => useSidebarCollapsed());
    act(() => {
      result.current.toggle();
    });
    expect(localStorage.getItem(STORAGE_KEY)).toBe('true');

    act(() => {
      result.current.toggle();
    });
    expect(localStorage.getItem(STORAGE_KEY)).toBe('false');
  });

  describe('excepción de localStorage (modo privado)', () => {
    afterEach(() => {
      vi.restoreAllMocks();
    });

    it('no explota si localStorage.getItem tira una excepción al montar', async () => {
      vi.spyOn(Storage.prototype, 'getItem').mockImplementation(() => {
        throw new Error('modo privado: acceso denegado');
      });

      let result: ReturnType<typeof renderHook<ReturnType<typeof useSidebarCollapsed>, unknown>>['result'];
      expect(() => {
        ({ result } = renderHook(() => useSidebarCollapsed()));
      }).not.toThrow();
      await act(async () => {});
      expect(result!.current.collapsed).toBe(false);
    });

    it('no explota si localStorage.setItem tira una excepción al togglear', () => {
      vi.spyOn(Storage.prototype, 'setItem').mockImplementation(() => {
        throw new Error('modo privado: acceso denegado');
      });

      const { result } = renderHook(() => useSidebarCollapsed());
      expect(() => {
        act(() => {
          result.current.toggle();
        });
      }).not.toThrow();
      // El toggle sigue funcionando en memoria aunque no haya podido persistir.
      expect(result.current.collapsed).toBe(true);
    });
  });

  /**
   * Mismo patrón que `SessionGate`/`evaluateSession` (ver
   * `session-gate.test.tsx`): el primer render no puede depender de
   * `localStorage` — leerlo durante el render desincroniza la hidratación de
   * Next. `renderToStaticMarkup` no corre efectos, igual que un render de
   * servidor real: si el primer render es seguro, el componente que use este
   * hook renderiza igual haya o no algo guardado.
   */
  it('el primer render no depende de localStorage (equivalente a SSR vs. primer pintado del cliente)', () => {
    function Probe() {
      const { collapsed } = useSidebarCollapsed();
      return <div>{collapsed ? 'colapsado' : 'expandido'}</div>;
    }

    localStorage.setItem(STORAGE_KEY, 'true');
    const withStored = renderToStaticMarkup(<Probe />);

    localStorage.clear();
    const withoutStored = renderToStaticMarkup(<Probe />);

    expect(withStored).toBe(withoutStored);
  });
});

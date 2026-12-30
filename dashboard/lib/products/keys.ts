/**
 * Claves de React Query para categorías/tamaños, compartidas entre el
 * editor de productos (`app/(shell)/productos/page.tsx`, que las pide de
 * sólo lectura para los selectores) y la pestaña de Catálogo de
 * Configuración (que las crea/edita) — mismo motivo que
 * `lib/orders/keys.ts`: si cada pantalla declarara la suya, crear una
 * categoría nueva acá no invalidaría la caché de la otra.
 */
export const CATEGORIES_KEY = ['categories'] as const;
export const SIZES_KEY = ['sizes'] as const;

/**
 * Fecha y hora de pared local a partir de un instante ISO (`createdAt`).
 *
 * Extraído de `app/(shell)/pedidos/order-history.tsx` (ronda final de
 * revisión del plan de Stock, Finding 3): ese archivo lo usaba sólo para la
 * columna "Fecha" del historial de pedidos, pero el historial de
 * movimientos de Stock (`components/stock/ingredient-panel.tsx` y
 * `components/stock/movement-feed.tsx`) necesita exactamente el mismo
 * formato — sobre todo el feed global, cuyo propio propósito ("auditar el
 * día") no tiene sentido sin fecha. Vive acá, en `lib/format/` (junto a
 * `money.ts`/`time.ts`, los otros formatters compartidos), en vez de
 * importarse desde un archivo de `app/` — los componentes de `components/`
 * no dependen de páginas de `app/`.
 */
export function formatHistoryDate(createdAt: string): string {
  const date = new Date(createdAt);
  return `${date.toLocaleDateString('es-AR')} ${date.toLocaleTimeString('es-AR', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;
}

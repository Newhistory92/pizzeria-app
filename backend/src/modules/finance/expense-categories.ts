/**
 * Catálogo cerrado de categorías de gasto, validado en código de aplicación
 * (no un enum de Postgres): agregar una categoría nueva es un cambio de
 * TypeScript de una línea, nunca una migración.
 *
 * Deliberadamente NO incluye una categoría de "mercadería"/insumos: la
 * compra de ingredientes vive en `stock_movements` (tipo `purchase`), no en
 * `expenses` — mezclar ambas tablas duplicaría ese gasto en los reportes
 * financieros de una tarea posterior.
 */
export const EXPENSE_CATEGORIES = [
  'alquiler',
  'sueldos',
  'repartidores',
  'servicios',
  'impuestos',
  'mantenimiento',
  'marketing',
  'otros',
] as const;

export type ExpenseCategory = (typeof EXPENSE_CATEGORIES)[number];

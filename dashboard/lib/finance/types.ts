/**
 * Tipos del dominio de finanzas del dashboard, espejo exacto de lo que
 * expone `backend/src/modules/finance/` — mismos nombres de campo que
 * `finance.service.ts` (reporte/serie), `expenses.service.ts` (`ExpenseDto`,
 * acá `Expense`) y `expense-categories.ts` (`EXPENSE_CATEGORIES`), sin
 * renombrar nada en el camino, igual principio que `lib/stock/types.ts`.
 *
 * La plata siempre viaja como centavos enteros (`*Cents`) — ninguna
 * conversión a pesos ni formateo pasa por acá, eso es responsabilidad de
 * quien consuma estos tipos (pantallas de Finanzas, Tasks 9+).
 */

/** Mismo catálogo cerrado que `backend/src/modules/finance/business-day.ts` (`ReportPeriod`). */
export type ReportPeriod = 'daily' | 'weekly' | 'monthly';

/**
 * Mismo catálogo y ORDEN que
 * `backend/src/modules/finance/expense-categories.ts` (`EXPENSE_CATEGORIES`)
 * — cualquier UI que itere este arreglo para armar un `<select>` reproduce
 * el orden del backend sin tener que resincronizarlo a mano.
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

/** Espejo de `ExpenseDto` en `backend/src/modules/finance/expenses.service.ts`. */
export interface Expense {
  id: string;
  category: ExpenseCategory;
  amountCents: number;
  description: string;
  date: string;
}

/** La ventana que el backend devuelve dentro del reporte (`report.period`). */
export interface BusinessDayWindow {
  kind: ReportPeriod;
  from: string;
  to: string;
}

/**
 * `origin` de `DiscountByCause` es un string union propio de
 * `backend/src/modules/promotions/entities/order-discount.entity.ts`
 * (`DiscountOrigin`) — se trata como `string` acá, el brief no pide
 * mirrorear ese enum en el dashboard.
 */
export type DiscountOrigin = string;

/** Espejan `backend/src/modules/finance/finance.service.ts` — mismos nombres de campo. */
export interface SalesLine {
  subtotalCents: number;
  deliveryFeeCents: number;
  discountTotalCents: number;
  totalCents: number;
  pedidos: number;
}

export interface ExpenseByCategory {
  category: ExpenseCategory;
  amountCents: number;
}

export interface DiscountByCause {
  origin: DiscountOrigin;
  labelSnapshot: string;
  amountCents: number;
}

export interface FinanceReportLines {
  ventas: SalesLine;
  comisionCents: number;
  comisionSinDato: number;
  reembolsosCents: number;
  costoInsumosCents: number;
  costoInsumosSinDato: number;
  pedidosSinConsumo: number;
  mermaCents: number;
  gastosCents: number;
  gastosPorCategoria: ExpenseByCategory[];
  descuentosPorCausa: DiscountByCause[];
  comprasCents: number;
  margenCents: number;
}

export interface FinanceReportPeriod extends FinanceReportLines {
  period: BusinessDayWindow;
}

export interface FinanceReport extends FinanceReportPeriod {
  previous: FinanceReportPeriod;
}

export interface FinanceSeriesDay {
  date: string;
  ventasCents: number;
  costosCents: number;
  margenCents: number;
  tieneGastos: boolean;
}

export interface FinanceSeries {
  days: FinanceSeriesDay[];
  currentBusinessDate: string;
}

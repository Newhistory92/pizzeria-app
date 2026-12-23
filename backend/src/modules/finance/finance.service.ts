import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DateTime } from 'luxon';
import { DataSource } from 'typeorm';
import {
  BusinessDayWindow,
  ReportPeriod,
  currentBusinessDate,
  previousWindow,
  resolveWindow,
} from './business-day';
import { ExpenseCategory } from './expense-categories';
import type { DiscountOrigin } from '../promotions/entities/order-discount.entity';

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

/**
 * Task 9: descuentos del período agrupados por causa. Informativo: el monto ya
 * está dentro de `orders.total_cents`, así que no entra al margen por separado.
 * Su suma es igual a `ventas.discountTotalCents` del mismo período.
 */
export interface DiscountByCause {
  origin: DiscountOrigin;
  labelSnapshot: string;
  amountCents: number;
}

export interface FinanceReportLines {
  ventas: SalesLine;
  comisionCents: number;
  comisionSinDato: number;
  reembolsosCents: number; // informativo, fuera del margen
  costoInsumosCents: number;
  costoInsumosSinDato: number;
  pedidosSinConsumo: number;
  mermaCents: number;
  gastosCents: number;
  gastosPorCategoria: ExpenseByCategory[];
  descuentosPorCausa: DiscountByCause[];
  comprasCents: number; // informativo, fuera del margen
  margenCents: number;
}

export interface FinanceReportPeriod extends FinanceReportLines {
  period: BusinessDayWindow;
}

export interface FinanceReport extends FinanceReportPeriod {
  previous: FinanceReportPeriod;
}

/**
 * Task 1 del plan de Finanzas en el dashboard: una fila por día comercial del
 * gráfico de tendencia. `costosCents` es la suma de las cuatro líneas de
 * costo del reporte (comisión + costo de insumos + merma + gastos) — nunca
 * incluye reembolsos ni compras (regla 7 del brief del reporte, misma
 * exclusión). `tieneGastos` distingue "sin gastos" de "un gasto de $0"
 * (regla del brief de esta task): es sobre la EXISTENCIA de una fila en
 * `expenses`, no sobre si su suma da positiva.
 */
export interface FinanceSeriesDay {
  date: string; // YYYY-MM-DD, día comercial
  ventasCents: number;
  costosCents: number; // comisión + costo insumos + merma + gastos
  margenCents: number; // ventasCents - costosCents
  tieneGastos: boolean; // si ese día tiene al menos un gasto cargado
}

export interface FinanceSeries {
  days: FinanceSeriesDay[];
  currentBusinessDate: string; // YYYY-MM-DD según el servidor
}

/** `store_settings` es un singleton (ver entidad de Task 4/`StoreHoursService`): siempre id = 1. */
const STORE_SETTINGS_ID = 1;

/**
 * Estados cuyo pedido CUENTA como venta (regla 1 del brief): el estado
 * ACTUAL de `orders.status`, nunca el histórico de `order_status_history` —
 * un pedido cancelado después de haber estado `accepted` nunca es una venta,
 * aunque su costo de consumo sí haya quedado escrito (ver `costoLine`).
 * Literal en el SQL (no parametrizado): es un conjunto fijo del enum de la
 * aplicación, no un valor que vaya a venir de afuera.
 */
const SALE_STATUSES_SQL = `('accepted', 'ready', 'on_the_way', 'delivered')`;

/** Exportado para `resolveBusinessDayWindowUtc` (ver su comentario): el tipo de retorno que otros módulos consumen. */
export interface WindowBounds {
  /** Instante INCLUSIVO de inicio del día comercial `from` de la ventana. */
  start: Date;
  /** Instante EXCLUSIVO de fin del día comercial `to` de la ventana (el `to` + 1 día, al corte). */
  end: Date;
}

/**
 * Reporte financiero por período (Task 6, última del plan de reportes
 * financieros): junta todo lo que las Tasks 1-5 construyeron (comisión real
 * de Mercado Pago, costo de insumo congelado, día comercial, ABM de gastos)
 * en una sola agregación.
 *
 * SQL parametrizado crudo vía `dataSource.query`, sin repositorio, igual que
 * `ExpensesService` — ver su comentario. La ventana de fechas (`from`/`to`,
 * strings `YYYY-MM-DD`) se resuelve una sola vez con los helpers de Task 4
 * (`business-day.ts`) y se convierte a un rango de INSTANTES (`windowBounds`)
 * para filtrar `created_at` — así ninguna consulta necesita reimplementar la
 * aritmética del corte de las 06:00, sólo comparar contra dos timestamps.
 *
 * Gobierno del diseño ("números reales antes que números cómodos"): todo
 * `sum()` va envuelto en `coalesce(..., 0)` y todo `count()` casteado a
 * `::int` (regla 9) — un período sin datos tiene que devolver ceros, nunca
 * `null`/`NaN`. Un valor DESCONOCIDO (comisión o costo sin dato) nunca se
 * suma como cero: se cuenta aparte (`comisionSinDato`/`costoInsumosSinDato`).
 */
@Injectable()
export class FinanceService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  async report(kind: ReportPeriod, date?: string): Promise<FinanceReport> {
    const { timezone, cutoffHour } = await this.loadSettings();
    // Regla 10: `date` ausente usa el día comercial EN CURSO (Task 4), nunca
    // `new Date()` formateada a mano — el controller ya validó que, si vino,
    // `date` es un `YYYY-MM-DD` válido.
    const businessDate =
      date ?? currentBusinessDate(new Date(), timezone, cutoffHour);
    const window = resolveWindow(kind, businessDate);
    const previous = previousWindow(window);

    const [current, priorLines] = await Promise.all([
      this.reportForWindow(window, timezone, cutoffHour),
      this.reportForWindow(previous, timezone, cutoffHour),
    ]);

    return {
      ...current,
      period: window,
      previous: { ...priorLines, period: previous },
    };
  }

  /**
   * Task 1 del plan de Finanzas en el dashboard: serie diaria para el
   * gráfico de tendencia. Deliberadamente NO reusa `reportForWindow` por
   * día (brief: "son 10 consultas por día; 14 días serían 140") — en vez de
   * eso, cada línea es UNA consulta agrupada por día comercial para todo el
   * rango (`gruposPorDia`), con el mismo `cutoffHour`/`timezone` de
   * `loadSettings()` y el mismo `SALE_STATUSES_SQL` que `ventasLine` del
   * reporte. La consistencia entre este endpoint y `report()` para un mismo
   * día no la garantiza compartir código (la agregación es intencionalmente
   * distinta) sino el test dedicado del plan.
   *
   * Los días del rango sin ninguna fila en una consulta agrupada no
   * aparecen en su `Map` — se rellenan en cero acá, del lado de TypeScript
   * (brief: "para que el rango salga completo"), iterando día a día con
   * Luxon en UTC (son sólo etiquetas `YYYY-MM-DD`, no instantes: no hay
   * aritmética de huso horario que hacer en este paso).
   */
  async series(from: string, to: string): Promise<FinanceSeries> {
    const { timezone, cutoffHour } = await this.loadSettings();
    const { start, end } = this.windowBounds(
      { kind: 'daily', from, to },
      timezone,
      cutoffHour,
    );

    const [ventasPorDia, comisionPorDia, costoInsumosPorDia, mermaPorDia, gastosPorDia] =
      await Promise.all([
        this.ventasPorDiaLine(start, end, timezone, cutoffHour),
        this.comisionPorDiaLine(start, end, timezone, cutoffHour),
        this.costoInsumosPorDiaLine(start, end, timezone, cutoffHour),
        this.mermaPorDiaLine(start, end, timezone, cutoffHour),
        this.gastosPorDiaLine(from, to),
      ]);

    const days: FinanceSeriesDay[] = [];
    let cursor = DateTime.fromISO(from, { zone: 'utc' });
    const last = DateTime.fromISO(to, { zone: 'utc' });
    while (cursor <= last) {
      const date = cursor.toISODate() as string;
      const ventasCents = ventasPorDia.get(date) ?? 0;
      const costosCents =
        (comisionPorDia.get(date) ?? 0) +
        (costoInsumosPorDia.get(date) ?? 0) +
        (mermaPorDia.get(date) ?? 0) +
        (gastosPorDia.get(date)?.gastosCents ?? 0);
      days.push({
        date,
        ventasCents,
        costosCents,
        margenCents: ventasCents - costosCents,
        tieneGastos: gastosPorDia.has(date),
      });
      cursor = cursor.plus({ days: 1 });
    }

    return {
      days,
      currentBusinessDate: currentBusinessDate(new Date(), timezone, cutoffHour),
    };
  }

  /**
   * Expresión SQL del día comercial de un instante (`col`): se le restan
   * `cutoffHour` horas en `timezone` antes de truncar al día — misma regla
   * que `currentBusinessDate` (Task 4), aplicada por fila en vez de una sola
   * vez. Devuelta como texto (`to_char`) a propósito: el parser default de
   * `pg` para columnas `date` las devuelve como `Date` de JS en medianoche
   * UTC, una fuente de errores de un día si se las compara o formatea mal;
   * un `string YYYY-MM-DD` crudo no tiene esa trampa.
   */
  private businessDateExpr(column: string): string {
    return `to_char((${column} AT TIME ZONE $3) - make_interval(hours => $4::int), 'YYYY-MM-DD')`;
  }

  /** Regla 1 del reporte (`ventasLine`), agrupado por día comercial en vez de por ventana. */
  private async ventasPorDiaLine(
    start: Date,
    end: Date,
    timezone: string,
    cutoffHour: number,
  ): Promise<Map<string, number>> {
    const rows: Array<{ business_date: string; ventas_cents: string }> =
      await this.dataSource.query(
        `select
           ${this.businessDateExpr('created_at')} as business_date,
           coalesce(round(sum(total_cents)::numeric), 0)::bigint as ventas_cents
         from orders
         where created_at >= $1 and created_at < $2
           and status in ${SALE_STATUSES_SQL}
         group by business_date`,
        [start, end, timezone, cutoffHour],
      );
    return new Map(rows.map((row) => [row.business_date, Number(row.ventas_cents)]));
  }

  /** Regla 2 del reporte (`comisionLine`), agrupado por día comercial del PEDIDO (no del pago). */
  private async comisionPorDiaLine(
    start: Date,
    end: Date,
    timezone: string,
    cutoffHour: number,
  ): Promise<Map<string, number>> {
    const rows: Array<{ business_date: string; comision_cents: string }> =
      await this.dataSource.query(
        `select
           ${this.businessDateExpr('o.created_at')} as business_date,
           coalesce(round(sum(p.fee_cents)::numeric), 0)::bigint as comision_cents
         from payments p
         join orders o on o.id = p.order_id
         where o.created_at >= $1 and o.created_at < $2
           and o.status in ${SALE_STATUSES_SQL}
         group by business_date`,
        [start, end, timezone, cutoffHour],
      );
    return new Map(rows.map((row) => [row.business_date, Number(row.comision_cents)]));
  }

  /** Regla 3 del reporte (`costoInsumosLine`), agrupado por día comercial DEL PEDIDO — sin filtro de estado, igual que el original. */
  private async costoInsumosPorDiaLine(
    start: Date,
    end: Date,
    timezone: string,
    cutoffHour: number,
  ): Promise<Map<string, number>> {
    const rows: Array<{ business_date: string; costo_insumos_cents: string }> =
      await this.dataSource.query(
        `select
           ${this.businessDateExpr('o.created_at')} as business_date,
           coalesce(round(sum(-sm.quantity * sm.unit_cost_cents)::numeric), 0)::bigint as costo_insumos_cents
         from stock_movements sm
         join orders o on o.id = sm.order_id
         where sm.type = 'consumption'
           and o.created_at >= $1 and o.created_at < $2
         group by business_date`,
        [start, end, timezone, cutoffHour],
      );
    return new Map(
      rows.map((row) => [row.business_date, Number(row.costo_insumos_cents)]),
    );
  }

  /** Mitad "merma" de la regla 4 del reporte (`mermaCompraLine`), agrupada por el PROPIO día comercial del movimiento — las compras quedan fuera (no entran a `costosCents`, igual que no entran a `margenCents`). */
  private async mermaPorDiaLine(
    start: Date,
    end: Date,
    timezone: string,
    cutoffHour: number,
  ): Promise<Map<string, number>> {
    const rows: Array<{ business_date: string; merma_cents: string }> =
      await this.dataSource.query(
        `select
           ${this.businessDateExpr('created_at')} as business_date,
           coalesce(round(sum(abs(quantity) * unit_cost_cents)::numeric), 0)::bigint as merma_cents
         from stock_movements
         where type = 'waste'
           and created_at >= $1 and created_at < $2
         group by business_date`,
        [start, end, timezone, cutoffHour],
      );
    return new Map(rows.map((row) => [row.business_date, Number(row.merma_cents)]));
  }

  /**
   * Regla de `gastosLine`: `expenses.date` es un día calendario puro, sin
   * corte de las 06:00 — se agrupa directo por esa columna, nunca por la
   * expresión de día comercial de arriba. El `Map` sirve también para
   * `tieneGastos` (`.has(date)`): una fila con `amount_cents = 0` sigue
   * estando en el `group by`, así que un gasto de $0 queda indistinguible
   * de "sin gastos" sólo si se mirara la SUMA — acá se mira la presencia de
   * la clave.
   */
  private async gastosPorDiaLine(
    from: string,
    to: string,
  ): Promise<Map<string, { gastosCents: number }>> {
    const rows: Array<{ business_date: string; gastos_cents: string }> =
      await this.dataSource.query(
        `select
           to_char(date, 'YYYY-MM-DD') as business_date,
           coalesce(round(sum(amount_cents)::numeric), 0)::bigint as gastos_cents
         from expenses
         where date >= $1 and date <= $2
         group by business_date`,
        [from, to],
      );
    return new Map(
      rows.map((row) => [row.business_date, { gastosCents: Number(row.gastos_cents) }]),
    );
  }

  private async loadSettings(): Promise<{
    timezone: string;
    cutoffHour: number;
  }> {
    const [row]: Array<{ timezone: string; report_day_cutoff_hour: number }> =
      await this.dataSource.query(
        `select timezone, report_day_cutoff_hour from store_settings where id = $1`,
        [STORE_SETTINGS_ID],
      );
    return { timezone: row.timezone, cutoffHour: row.report_day_cutoff_hour };
  }

  /**
   * Convierte una ventana de días comerciales (`from`/`to`, inclusive, en
   * `YYYY-MM-DD`) al rango de instantes [`start`, `end`) que corresponde,
   * aplicando la misma definición de "día comercial" que
   * `currentBusinessDate` (Task 4): el día `D` empieza a las `cutoffHour`
   * locales de `D` y termina (exclusivo) a las `cutoffHour` locales de
   * `D + 1`. Para una ventana de varios días (semanal/mensual) el rango es
   * simplemente desde el inicio de `from` hasta el fin de `to`.
   */
  private windowBounds(
    window: BusinessDayWindow,
    timezone: string,
    cutoffHour: number,
  ): WindowBounds {
    const start = DateTime.fromISO(window.from, { zone: timezone }).set({
      hour: cutoffHour,
      minute: 0,
      second: 0,
      millisecond: 0,
    });
    const end = DateTime.fromISO(window.to, { zone: timezone })
      .plus({ days: 1 })
      .set({ hour: cutoffHour, minute: 0, second: 0, millisecond: 0 });
    return { start: start.toJSDate(), end: end.toJSDate() };
  }

  /**
   * Versión pública de `windowBounds`, para módulos fuera de `finance` que
   * necesitan traducir un rango de días comerciales (`from`/`to`,
   * `YYYY-MM-DD`, inclusive) a un rango de instantes `[start, end)` sin
   * reimplementar esta aritmética (Task 1 del plan de fundaciones del
   * dashboard: `OrdersService.findHistory` filtra `orders.created_at` por
   * día comercial, igual que este service filtra sus propias líneas).
   * Carga la configuración REAL de `store_settings` (zona horaria + hora de
   * corte) con `loadSettings`, igual que `report` — nunca un valor fijo.
   * `kind` es irrelevante para `windowBounds` (sólo mira `from`/`to`), así
   * que se arma con un valor cualquiera del catálogo (`'daily'`).
   */
  async resolveBusinessDayWindowUtc(
    from: string,
    to: string,
  ): Promise<WindowBounds> {
    const { timezone, cutoffHour } = await this.loadSettings();
    return this.windowBounds({ kind: 'daily', from, to }, timezone, cutoffHour);
  }

  private async reportForWindow(
    window: BusinessDayWindow,
    timezone: string,
    cutoffHour: number,
  ): Promise<FinanceReportLines> {
    const { start, end } = this.windowBounds(window, timezone, cutoffHour);

    const [
      ventas,
      comision,
      reembolsosCents,
      costoInsumosCents,
      mermaCompra,
      costoInsumosSinDato,
      pedidosSinConsumo,
      gastosCents,
      gastosPorCategoria,
      descuentosPorCausa,
    ] = await Promise.all([
      this.ventasLine(start, end),
      this.comisionLine(start, end),
      this.reembolsosLine(start, end),
      this.costoInsumosLine(start, end),
      this.mermaCompraLine(start, end),
      this.insumosSinDatoLine(start, end),
      this.pedidosSinConsumoLine(start, end),
      this.gastosLine(window.from, window.to),
      this.gastosPorCategoriaLine(window.from, window.to),
      this.descuentosPorCausaLine(start, end),
    ]);

    // Regla 7: literal — reembolsos y compras NO entran acá, a propósito.
    const margenCents =
      ventas.totalCents -
      comision.comisionCents -
      costoInsumosCents -
      mermaCompra.mermaCents -
      gastosCents;

    return {
      ventas,
      comisionCents: comision.comisionCents,
      comisionSinDato: comision.comisionSinDato,
      reembolsosCents,
      costoInsumosCents,
      costoInsumosSinDato,
      pedidosSinConsumo,
      mermaCents: mermaCompra.mermaCents,
      gastosCents,
      gastosPorCategoria,
      descuentosPorCausa,
      comprasCents: mermaCompra.comprasCents,
      margenCents,
    };
  }

  /** Regla 1: pedidos cuyo estado ACTUAL es de venta, por día comercial de `orders.created_at`. */
  private async ventasLine(start: Date, end: Date): Promise<SalesLine> {
    const [row]: Array<{
      subtotal_cents: string;
      delivery_fee_cents: string;
      discount_total_cents: string;
      total_cents: string;
      pedidos: number;
    }> = await this.dataSource.query(
      `select
         coalesce(round(sum(subtotal_cents)::numeric), 0)::bigint as subtotal_cents,
         coalesce(round(sum(delivery_fee_cents)::numeric), 0)::bigint as delivery_fee_cents,
         coalesce(round(sum(discount_total_cents)::numeric), 0)::bigint as discount_total_cents,
         coalesce(round(sum(total_cents)::numeric), 0)::bigint as total_cents,
         coalesce(count(*), 0)::int as pedidos
       from orders
       where created_at >= $1 and created_at < $2
         and status in ${SALE_STATUSES_SQL}`,
      [start, end],
    );
    return {
      subtotalCents: Number(row.subtotal_cents),
      deliveryFeeCents: Number(row.delivery_fee_cents),
      discountTotalCents: Number(row.discount_total_cents),
      totalCents: Number(row.total_cents),
      pedidos: Number(row.pedidos),
    };
  }

  /**
   * Regla 2: `payments.fee_cents` de los pagos de los pedidos-venta de la
   * ventana. `comisionSinDato` cuenta los `approved` con `fee_cents is
   * null` — los valores conocidos siguen sumando normal (el `sum()` de
   * Postgres ya ignora los `NULL` fila por fila, sin colapsar el total).
   */
  private async comisionLine(
    start: Date,
    end: Date,
  ): Promise<{ comisionCents: number; comisionSinDato: number }> {
    const [row]: Array<{ comision_cents: string; comision_sin_dato: number }> =
      await this.dataSource.query(
        `select
           coalesce(round(sum(p.fee_cents)::numeric), 0)::bigint as comision_cents,
           coalesce(
             count(*) filter (where p.status = 'approved' and p.fee_cents is null),
             0
           )::int as comision_sin_dato
         from payments p
         join orders o on o.id = p.order_id
         where o.created_at >= $1 and o.created_at < $2
           and o.status in ${SALE_STATUSES_SQL}`,
        [start, end],
      );
    return {
      comisionCents: Number(row.comision_cents),
      comisionSinDato: Number(row.comision_sin_dato),
    };
  }

  /** Regla 2: `refunds.amount_cents` por día comercial de `refunds.created_at` — informativo, fuera del margen. */
  private async reembolsosLine(start: Date, end: Date): Promise<number> {
    const [row]: Array<{ reembolsos_cents: string }> =
      await this.dataSource.query(
        `select coalesce(round(sum(amount_cents)::numeric), 0)::bigint as reembolsos_cents
         from refunds
         where created_at >= $1 and created_at < $2`,
        [start, end],
      );
    return Number(row.reembolsos_cents);
  }

  /**
   * Regla 3: costo de consumo, fechado por el día comercial DEL PEDIDO (join
   * por `order_id` a `orders.created_at`, nunca por el propio `created_at`
   * del movimiento) — sin filtro de estado: un pedido cancelado después de
   * aceptado ya no es venta, pero su consumo ya escrito sigue costando.
   * `quantity` de un `consumption` siempre es negativa (`applyConsumption`),
   * por eso `-sm.quantity`. Redondeo único sobre la suma de productos
   * exactos (regla del brief), nunca por movimiento.
   */
  private async costoInsumosLine(start: Date, end: Date): Promise<number> {
    const [row]: Array<{ costo_insumos_cents: string }> =
      await this.dataSource.query(
        `select coalesce(
           round(sum(-sm.quantity * sm.unit_cost_cents)::numeric), 0
         )::bigint as costo_insumos_cents
         from stock_movements sm
         join orders o on o.id = sm.order_id
         where sm.type = 'consumption'
           and o.created_at >= $1 and o.created_at < $2`,
        [start, end],
      );
    return Number(row.costo_insumos_cents);
  }

  /**
   * Regla 4: merma y compras, cada una por su PROPIO `created_at` (no tienen
   * pedido del que heredar fecha) y con `abs(quantity)` — nunca confiando en
   * el signo crudo, porque `InventoryAdminController` no lo normaliza (sólo
   * `InventoryService.registerMovement` sí, y esta consulta no depende de
   * ese detalle de implementación). Regla 5: `adjustment` queda afuera del
   * `where` por completo.
   */
  private async mermaCompraLine(
    start: Date,
    end: Date,
  ): Promise<{ mermaCents: number; comprasCents: number }> {
    const [row]: Array<{ merma_cents: string; compras_cents: string }> =
      await this.dataSource.query(
        `select
           coalesce(round(sum(
             case when type = 'waste' then abs(quantity) * unit_cost_cents end
           )::numeric), 0)::bigint as merma_cents,
           coalesce(round(sum(
             case when type = 'purchase' then abs(quantity) * unit_cost_cents end
           )::numeric), 0)::bigint as compras_cents
         from stock_movements
         where type in ('waste', 'purchase')
           and created_at >= $1 and created_at < $2`,
        [start, end],
      );
    return {
      mermaCents: Number(row.merma_cents),
      comprasCents: Number(row.compras_cents),
    };
  }

  /**
   * Regla 8: cuenta TODO movimiento de stock de la ventana (consumo, merma o
   * compra — nunca `adjustment`) con `unit_cost_cents is null`, cada uno
   * fechado con su propia regla (consumo por el pedido, merma/compra por su
   * propio `created_at`) — es un contador único para "costo de insumos
   * desconocido", no sólo para la línea de consumo: una merma con costo
   * nulo también cuenta acá (ver el test dedicado del brief).
   */
  private async insumosSinDatoLine(start: Date, end: Date): Promise<number> {
    const [row]: Array<{ sin_dato: number }> = await this.dataSource.query(
      `select coalesce(count(*), 0)::int as sin_dato
       from (
         select sm.unit_cost_cents
         from stock_movements sm
         join orders o on o.id = sm.order_id
         where sm.type = 'consumption'
           and o.created_at >= $1 and o.created_at < $2
           and sm.unit_cost_cents is null
         union all
         select sm.unit_cost_cents
         from stock_movements sm
         where sm.type in ('waste', 'purchase')
           and sm.created_at >= $1 and sm.created_at < $2
           and sm.unit_cost_cents is null
       ) movimientos_sin_dato`,
      [start, end],
    );
    return Number(row.sin_dato);
  }

  /**
   * Regla 8: pedidos-VENTA (mismo conjunto de estados que `ventasLine`) de la
   * ventana con filas congeladas en `order_ingredient_consumptions` pero sin
   * ningún `stock_movements` de tipo `consumption` — el escenario de
   * `OrdersAdminController.accept` tragándose un fallo de
   * `applyConsumption` (el pedido queda `accepted` sin descuento de stock).
   */
  private async pedidosSinConsumoLine(start: Date, end: Date): Promise<number> {
    const [row]: Array<{ pedidos_sin_consumo: number }> =
      await this.dataSource.query(
        `select coalesce(count(*), 0)::int as pedidos_sin_consumo
         from orders o
         where o.created_at >= $1 and o.created_at < $2
           and o.status in ${SALE_STATUSES_SQL}
           and exists (
             select 1 from order_ingredient_consumptions c where c.order_id = o.id
           )
           and not exists (
             select 1 from stock_movements sm
             where sm.order_id = o.id and sm.type = 'consumption'
           )`,
        [start, end],
      );
    return Number(row.pedidos_sin_consumo);
  }

  /**
   * Regla del brief sobre gastos: `expenses.date` es un día calendario puro
   * (sin hora, ver `ExpensesService`/`EXPENSE_COLUMNS`) — se compara tal
   * cual contra `from`/`to` de la ventana, el corte de las 06:00 no lo toca
   * (a diferencia de todas las líneas de arriba, que comparan instantes).
   */
  private async gastosLine(from: string, to: string): Promise<number> {
    const [row]: Array<{ gastos_cents: string }> = await this.dataSource.query(
      `select coalesce(round(sum(amount_cents)::numeric), 0)::bigint as gastos_cents
       from expenses
       where date >= $1 and date <= $2`,
      [from, to],
    );
    return Number(row.gastos_cents);
  }

  /**
   * Sólo las categorías con algún gasto en el período (brief: "no las ocho
   * siempre") — `group by` ya garantiza que ningún grupo está vacío, así que
   * el `sum()` de cada fila nunca puede salir `NULL` acá; el `coalesce` es
   * puramente defensivo, para no dejar ésta como la única línea del archivo
   * sin él (regla 9).
   */
  private async gastosPorCategoriaLine(
    from: string,
    to: string,
  ): Promise<ExpenseByCategory[]> {
    const rows: Array<{ category: ExpenseCategory; amount_cents: string }> =
      await this.dataSource.query(
        `select category, coalesce(round(sum(amount_cents)::numeric), 0)::bigint as amount_cents
         from expenses
         where date >= $1 and date <= $2
         group by category
         order by category`,
        [from, to],
      );
    return rows.map((row) => ({
      category: row.category,
      amountCents: Number(row.amount_cents),
    }));
  }

  /**
   * Task 9: desglose de `order_discounts` por (origen, etiqueta) para los
   * pedidos-venta de la ventana. Mismo criterio de fecha y estado que
   * `ventasLine`, así que `Σ amountCents === ventas.discountTotalCents`. No
   * toca `margenCents`: el descuento ya está dentro de `orders.total_cents`.
   */
  private async descuentosPorCausaLine(
    start: Date,
    end: Date,
  ): Promise<DiscountByCause[]> {
    const rows: Array<{
      origin: DiscountOrigin;
      label_snapshot: string;
      amount_cents: string;
    }> = await this.dataSource.query(
      `select od.origin, od.label_snapshot,
              coalesce(round(sum(od.amount_cents)::numeric), 0)::bigint as amount_cents
         from order_discounts od
         join orders o on o.id = od.order_id
        where o.created_at >= $1 and o.created_at < $2
          and o.status in ${SALE_STATUSES_SQL}
        group by od.origin, od.label_snapshot
        order by amount_cents desc, od.label_snapshot asc`,
      [start, end],
    );
    return rows.map((row) => ({
      origin: row.origin,
      labelSnapshot: row.label_snapshot,
      amountCents: Number(row.amount_cents),
    }));
  }
}

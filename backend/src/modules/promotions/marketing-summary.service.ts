import { Injectable } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import {
  BusinessDayWindow,
  ReportPeriod,
  currentBusinessDate,
  resolveWindow,
} from '../finance/business-day';
import { FinanceService } from '../finance/finance.service';
import { SALE_STATUSES_SQL } from '../finance/sale-statuses';
import { STORE_SETTINGS_ID } from '../store/store-hours.service';

export interface MarketingSummaryRow {
  kind: 'promotion' | 'coupon' | 'loyalty_reward' | 'quote_honor';
  sourceId: string | null; // null sólo para quote_honor
  name: string; // nombre/código ACTUAL de la entidad
  active: boolean | null; // null para quote_honor
  resignedCents: number;
  orderCount: number;
  lifetimeUsed: number | null; // sólo cupones
  usageLimitTotal: number | null; // sólo cupones; null = sin límite
}

export interface MarketingSummaryComboRow {
  comboId: string;
  name: string;
  active: boolean;
  unitsSold: number;
  revenueCents: number;
}

export interface MarketingSummary {
  period: BusinessDayWindow;
  currentBusinessDate: string;
  rows: MarketingSummaryRow[];
  combos: MarketingSummaryComboRow[] | null; // null = no hay dato
  totalResignedCents: number;
}

/**
 * Label fijo de `createOrder`/`resolveCompetitiveDiscount` para todo
 * descuento `quote_honor` (ver `orders.service.ts`, línea cercana a 1046):
 * no hay tabla fuente de la que leerlo, así que se usa el mismo literal acá.
 */
const QUOTE_HONOR_NAME = 'Cotización respetada';

/**
 * Task 4 del plan de dashboard de marketing: el resumen por período de día
 * comercial que protege el invariante central del plan ("la plata resignada
 * de Marketing cierra exacto contra el desglose por causa de Finanzas" — ver
 * `FinanceService.descuentosPorCausaLine`). Mismo patrón de SQL crudo vía
 * `@InjectDataSource()` que `FinanceService`/`ExpensesService`, sin
 * `TypeOrmModule.forFeature`.
 *
 * Reglas (ver brief):
 * - Agrupa `order_discounts` por `source_id`, filtrando por el MISMO
 *   criterio de ventana/estado que `FinanceService.descuentosPorCausaLine`
 *   (`o.created_at` dentro de la ventana + `SALE_STATUSES_SQL`) — si este
 *   criterio se desvía del de Finanzas, el invariante deja de cerrar.
 * - Las promos/cupones/premios ACTIVOS aparecen siempre (incluso en cero):
 *   `LEFT JOIN` desde la tabla propia de cada tipo hacia el agregado de la
 *   ventana. Los INACTIVOS sólo aparecen si tuvieron movimiento en la
 *   ventana (si no, se omiten — nunca un cero que sugiera que siguen
 *   vigentes).
 * - `quote_honor` no tiene tabla propia: sólo aparece como fila cuando hubo
 *   movimiento en la ventana (no existe un "activo en cero" para él).
 * - `lifetimeUsed` (sólo cupones) es de TODA la vida del cupón, no de la
 *   ventana: cuenta `coupon_redemptions` con `released_at is null` sin
 *   filtro de fecha — es el acumulado de uso real, no algo del período.
 * - `combos`: `null` cuando la ventana no tiene ninguna fila de
 *   `order_combos` pero sí hay líneas de `order_items` con
 *   `combo_name_snapshot not null` (pedidos pre-Task 2, dato faltante, no
 *   cero). Agrupa por `combo_id` (no por nombre/snapshot): así un combo
 *   renombrado entre dos ventas no parte su fila — el nombre mostrado es el
 *   ACTUAL de `combos.name`, vía join, nunca el snapshot.
 */
@Injectable()
export class MarketingSummaryService {
  constructor(
    @InjectDataSource() private readonly dataSource: DataSource,
    private readonly financeService: FinanceService,
  ) {}

  async summary(
    period: ReportPeriod,
    date: string | null,
  ): Promise<MarketingSummary> {
    const { timezone, cutoffHour } = await this.loadSettings();
    // `today` es el día comercial EN CURSO según el reloj del servidor,
    // siempre — nunca lo que vino en `date`. Se usa para resolver la
    // ventana sólo cuando `date` viene ausente (regla 10, igual que
    // `FinanceService.report`), pero el campo `currentBusinessDate` de la
    // respuesta SIEMPRE lo refleja a él, no a la fecha pedida: un caller que
    // pide "ayer" no puede leer "ayer" como si fuera "hoy" en la respuesta
    // (Task 15 encadena el próximo período a partir de este campo).
    const today = currentBusinessDate(new Date(), timezone, cutoffHour);
    const businessDate = date ?? today;
    const window = resolveWindow(period, businessDate);
    // Reutiliza la aritmética de día comercial de Finanzas (Task 1 del plan
    // de fundaciones): nunca reimplementarla acá.
    const { start, end } = await this.financeService.resolveBusinessDayWindowUtc(
      window.from,
      window.to,
    );

    const [promotionRows, couponRows, loyaltyRewardRows, honorRow, combos] =
      await Promise.all([
        this.promotionRows(start, end),
        this.couponRows(start, end),
        this.loyaltyRewardRows(start, end),
        this.quoteHonorRow(start, end),
        this.comboRows(start, end),
      ]);

    const rows: MarketingSummaryRow[] = [
      ...promotionRows,
      ...couponRows,
      ...loyaltyRewardRows,
      ...(honorRow ? [honorRow] : []),
    ];

    const totalResignedCents = rows.reduce(
      (acc, row) => acc + row.resignedCents,
      0,
    );

    return {
      period: window,
      currentBusinessDate: today,
      rows,
      combos,
      totalResignedCents,
    };
  }

  /**
   * Igual que `DiscountEvaluatorService.readTimezone` (precedente para un
   * módulo que no es `finance` leyendo `store_settings`), pero trayendo
   * también `report_day_cutoff_hour`: acá hace falta para
   * `currentBusinessDate`, no sólo para resolver franjas horarias.
   */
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
   * Agregado de `order_discounts` de la ventana para un origen puntual,
   * agrupado por `source_id` — la pieza que cada *Rows method hace `LEFT
   * JOIN` desde su propia tabla (promotions/coupons/loyalty_rewards). Mismo
   * criterio de fecha/estado que `descuentosPorCausaLine` de Finanzas (regla
   * del invariante).
   */
  private windowAggregateSql(origin: string): string {
    return `select od.source_id,
                    coalesce(round(sum(od.amount_cents)::numeric), 0)::bigint as resigned_cents,
                    coalesce(count(distinct od.order_id), 0)::int as order_count
               from order_discounts od
               join orders o on o.id = od.order_id
              where od.origin = '${origin}'
                and o.created_at >= $1 and o.created_at < $2
                and o.status in ${SALE_STATUSES_SQL}
              group by od.source_id`;
  }

  private async promotionRows(
    start: Date,
    end: Date,
  ): Promise<MarketingSummaryRow[]> {
    const rows: Array<{
      source_id: string;
      name: string;
      active: boolean;
      resigned_cents: string;
      order_count: number;
    }> = await this.dataSource.query(
      `with promo_window as (${this.windowAggregateSql('promotion')})
       select p.id as source_id, p.name, p.active,
              coalesce(pw.resigned_cents, 0) as resigned_cents,
              coalesce(pw.order_count, 0) as order_count
         from promotions p
         left join promo_window pw on pw.source_id = p.id
        where p.active = true or pw.source_id is not null
        order by p.name`,
      [start, end],
    );
    return rows.map((row) => ({
      kind: 'promotion' as const,
      sourceId: row.source_id,
      name: row.name,
      active: row.active,
      resignedCents: Number(row.resigned_cents),
      orderCount: Number(row.order_count),
      lifetimeUsed: null,
      usageLimitTotal: null,
    }));
  }

  private async couponRows(
    start: Date,
    end: Date,
  ): Promise<MarketingSummaryRow[]> {
    const rows: Array<{
      source_id: string;
      name: string;
      active: boolean;
      usage_limit_total: number | null;
      resigned_cents: string;
      order_count: number;
      lifetime_used: number;
    }> = await this.dataSource.query(
      `with coupon_window as (${this.windowAggregateSql('coupon')}),
       coupon_lifetime as (
         -- "De toda la vida", sin filtro de ventana (regla del brief): sólo
         -- las redenciones VIVAS (released_at is null) cuentan contra el uso.
         select coupon_id, count(*)::int as lifetime_used
           from coupon_redemptions
          where released_at is null
          group by coupon_id
       )
       select c.id as source_id, c.code as name, c.active, c.usage_limit_total,
              coalesce(cw.resigned_cents, 0) as resigned_cents,
              coalesce(cw.order_count, 0) as order_count,
              coalesce(cl.lifetime_used, 0) as lifetime_used
         from coupons c
         left join coupon_window cw on cw.source_id = c.id
         left join coupon_lifetime cl on cl.coupon_id = c.id
        where c.active = true or cw.source_id is not null
        order by c.code`,
      [start, end],
    );
    return rows.map((row) => ({
      kind: 'coupon' as const,
      sourceId: row.source_id,
      name: row.name,
      active: row.active,
      resignedCents: Number(row.resigned_cents),
      orderCount: Number(row.order_count),
      lifetimeUsed: Number(row.lifetime_used),
      usageLimitTotal:
        row.usage_limit_total === null ? null : Number(row.usage_limit_total),
    }));
  }

  private async loyaltyRewardRows(
    start: Date,
    end: Date,
  ): Promise<MarketingSummaryRow[]> {
    const rows: Array<{
      source_id: string;
      name: string;
      active: boolean;
      resigned_cents: string;
      order_count: number;
    }> = await this.dataSource.query(
      `with reward_window as (${this.windowAggregateSql('loyalty_reward')})
       select r.id as source_id, r.name, r.active,
              coalesce(rw.resigned_cents, 0) as resigned_cents,
              coalesce(rw.order_count, 0) as order_count
         from loyalty_rewards r
         left join reward_window rw on rw.source_id = r.id
        where r.active = true or rw.source_id is not null
        order by r.name`,
      [start, end],
    );
    return rows.map((row) => ({
      kind: 'loyalty_reward' as const,
      sourceId: row.source_id,
      name: row.name,
      active: row.active,
      resignedCents: Number(row.resigned_cents),
      orderCount: Number(row.order_count),
      lifetimeUsed: null,
      usageLimitTotal: null,
    }));
  }

  /**
   * `quote_honor` no tiene tabla fuente (ver comentario de clase): a
   * diferencia de promos/cupones/premios, no hay un "activo en cero" para
   * él — la fila sólo existe cuando hubo movimiento real en la ventana.
   */
  private async quoteHonorRow(
    start: Date,
    end: Date,
  ): Promise<MarketingSummaryRow | null> {
    const [row]: Array<{ resigned_cents: string; order_count: number }> =
      await this.dataSource.query(
        `select coalesce(round(sum(od.amount_cents)::numeric), 0)::bigint as resigned_cents,
                coalesce(count(distinct od.order_id), 0)::int as order_count
           from order_discounts od
           join orders o on o.id = od.order_id
          where od.origin = 'quote_honor'
            and o.created_at >= $1 and o.created_at < $2
            and o.status in ${SALE_STATUSES_SQL}`,
        [start, end],
      );
    if (Number(row.order_count) === 0) return null;
    return {
      kind: 'quote_honor',
      sourceId: null,
      name: QUOTE_HONOR_NAME,
      active: null,
      resignedCents: Number(row.resigned_cents),
      orderCount: Number(row.order_count),
      lifetimeUsed: null,
      usageLimitTotal: null,
    };
  }

  /**
   * `order_combos` agrupado por `combo_id` (Task 2) para la ventana, con el
   * nombre/estado ACTUAL de `combos` (join, nunca el snapshot) — así un
   * combo renombrado entre dos ventas no parte su fila. Mismo criterio de
   * ventana/estado que el resto de este service. A diferencia de
   * promos/cupones/premios, un combo sin ninguna venta en la ventana no
   * aparece (no hay regla de "activo en cero" para combos).
   *
   * `null` vs `[]`: si no hay ninguna fila de `order_combos` en la ventana,
   * puede ser "de verdad cero combos vendidos" o "dato faltante" (pedidos
   * anteriores a la Task 2, que sólo dejaron la línea expandida en
   * `order_items.combo_name_snapshot`, sin fila en `order_combos`) — sólo
   * se distingue mirando si existe esa evidencia.
   */
  private async comboRows(
    start: Date,
    end: Date,
  ): Promise<MarketingSummaryComboRow[] | null> {
    const rows: Array<{
      combo_id: string;
      name: string;
      active: boolean;
      units_sold: string;
      revenue_cents: string;
    }> = await this.dataSource.query(
      `select c.id as combo_id, c.name, c.active,
              coalesce(sum(oc.quantity), 0)::bigint as units_sold,
              coalesce(sum(oc.quantity * oc.unit_price_snapshot_cents), 0)::bigint as revenue_cents
         from order_combos oc
         join orders o on o.id = oc.order_id
         join combos c on c.id = oc.combo_id
        where o.created_at >= $1 and o.created_at < $2
          and o.status in ${SALE_STATUSES_SQL}
        group by c.id, c.name, c.active
        order by c.name`,
      [start, end],
    );

    if (rows.length > 0) {
      return rows.map((row) => ({
        comboId: row.combo_id,
        name: row.name,
        active: row.active,
        unitsSold: Number(row.units_sold),
        revenueCents: Number(row.revenue_cents),
      }));
    }

    const hayDatoFaltante = await this.hasLegacyComboLines(start, end);
    return hayDatoFaltante ? null : [];
  }

  /** Evidencia de pedidos pre-Task 2 con línea de combo pero sin fila en `order_combos` (ver comentario de `comboRows`). */
  private async hasLegacyComboLines(start: Date, end: Date): Promise<boolean> {
    const [row]: Array<{ exists: boolean }> = await this.dataSource.query(
      `select exists(
         select 1
           from order_items oi
           join orders o on o.id = oi.order_id
          where oi.combo_name_snapshot is not null
            and o.created_at >= $1 and o.created_at < $2
            and o.status in ${SALE_STATUSES_SQL}
       ) as exists`,
      [start, end],
    );
    return row.exists;
  }
}

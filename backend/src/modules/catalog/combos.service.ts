import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectDataSource } from '@nestjs/typeorm';
import { DataSource } from 'typeorm';
import { PriceItemInput, PricedItem } from '../pricing/pricing.service';

/** Línea expandida de un combo: un `PriceItemInput` normal (lo que `PricingService` cotiza a precio de lista) con el nombre del combo para el snapshot de `order_items.combo_name_snapshot`. */
export interface ComboLineInput extends PriceItemInput {
  comboNameSnapshot: string;
}

export interface ExpandedCombos {
  /** En el orden en que vinieron los `comboIds`; dentro de cada combo, orden estable por producto/tamaño/masa. */
  items: ComboLineInput[];
  /** Precio del combo i, alineado con `comboIds`. */
  fixedPriceByCombo: number[];
  /** Cuántas líneas de `items` aportó el combo i (para que el caller sepa cómo re-agrupar). */
  lineCountByCombo: number[];
  /** Nombre del combo i, alineado con `comboIds` — Task 2, para `order_combos.combo_name_snapshot`. */
  nameByCombo: string[];
}

interface ComboRow {
  id: string;
  name: string;
  price_cents: number;
  active: boolean;
}

interface ComboItemRow {
  combo_id: string;
  product_id: string;
  size_id: string;
  crust_id: string;
  quantity: number;
}

/**
 * Combos cerrados a precio fijo: expande un combo a sus líneas reales (cada
 * una un producto/tamaño/masa de verdad, no una entidad "combo" aparte en el
 * pedido) y reparte el precio fijo del combo entre esas líneas.
 *
 * El combo nunca se cotiza directo: el caller (Task 4, pedidos) expande con
 * `expandCombos`, cotiza las líneas resultantes a precio de LISTA con
 * `PricingService.priceOrder` (porque son `PriceItemInput` normales), y recién
 * ahí llama `applyFixedPrice` para reescribir esos precios de lista al precio
 * fijo del combo. Por eso este servicio no depende de `PricingService` ni lo
 * importa más que por sus tipos.
 */
@Injectable()
export class CombosService {
  constructor(@InjectDataSource() private readonly dataSource: DataSource) {}

  /** Expande combos activos a líneas de pedido. Tira `NotFoundException` si un id no existe o está inactivo. */
  async expandCombos(comboIds: string[]): Promise<ExpandedCombos> {
    if (comboIds.length === 0) {
      return { items: [], fixedPriceByCombo: [], lineCountByCombo: [], nameByCombo: [] };
    }

    const comboRows: ComboRow[] = await this.dataSource.query(
      `select id, name, price_cents, active from combos where id = any($1)`,
      [comboIds],
    );
    const comboById = new Map(comboRows.map((row) => [row.id, row]));
    for (const id of comboIds) {
      const combo = comboById.get(id);
      if (!combo || !combo.active) {
        throw new NotFoundException(`Combo ${id} no encontrado o inactivo`);
      }
    }

    // Orden estable por nombre de producto/tamaño/masa: `combo_items` no
    // tiene columna de orden propia y su `id` (uuid v4) no refleja el orden
    // de inserción.
    const itemRows: ComboItemRow[] = await this.dataSource.query(
      `select ci.combo_id, ci.product_id, ci.size_id, ci.crust_id, ci.quantity
       from combo_items ci
       join products p on p.id = ci.product_id
       join sizes s on s.id = ci.size_id
       join crusts cr on cr.id = ci.crust_id
       where ci.combo_id = any($1)
       order by p.name asc, s.name asc, cr.name asc`,
      [comboIds],
    );
    const itemsByCombo = new Map<string, ComboItemRow[]>();
    for (const row of itemRows) {
      const list = itemsByCombo.get(row.combo_id) ?? [];
      list.push(row);
      itemsByCombo.set(row.combo_id, list);
    }

    const items: ComboLineInput[] = [];
    const fixedPriceByCombo: number[] = [];
    const lineCountByCombo: number[] = [];
    const nameByCombo: string[] = [];

    for (const comboId of comboIds) {
      const combo = comboById.get(comboId)!;
      const comboItems = itemsByCombo.get(comboId) ?? [];
      fixedPriceByCombo.push(Number(combo.price_cents));
      lineCountByCombo.push(comboItems.length);
      nameByCombo.push(combo.name);

      for (const item of comboItems) {
        items.push({
          sizeId: item.size_id,
          crustId: item.crust_id,
          quantity: Number(item.quantity),
          // Un ítem de combo es siempre un producto entero (sin mitades): el
          // ABM no permite elegir modificadores ni mitades para un ítem de
          // combo (ver la validación de "incotizable" en `CatalogAdminController`).
          halves: [{ productId: item.product_id }],
          comboNameSnapshot: combo.name,
        });
      }
    }

    return { items, fixedPriceByCombo, lineCountByCombo, nameByCombo };
  }

  /**
   * Reparte `comboPriceCents` entre las unidades de `lines` (ya preciadas a
   * precio de lista por `PricingService`), proporcional al `unitPriceCents`
   * de cada unidad. Devuelve copias con `unitPriceCents`/`lineTotalCents`
   * reescritos — nunca muta `lines`.
   *
   * Algoritmo (fijado por el diseño, ver el design doc de Task 3): sea
   * `listTotal` la suma de `unitPriceCents * quantity`. Para cada línea,
   * `unitPriceCents = floor(comboPriceCents * line.unitPriceCents / listTotal)`
   * y `lineTotalCents = unitPriceCents * quantity`. El `resto` (lo que falta
   * para llegar a `comboPriceCents`) se le suma, como `ceil(resto / quantity)`
   * adicional de unitario, a la línea de mayor `unitPriceCents` ORIGINAL
   * (desempate por el índice más bajo) — nunca a la línea ya ajustada, para
   * que el desempate no dependa del orden en que se recorrieron las líneas.
   *
   * Con `listTotal = 0` (todas las líneas a precio de lista 0) no hay
   * proporción que repartir: el precio del combo entero se asigna a la
   * primera línea, con la misma regla `floor` + `ceil(resto/quantity)`.
   *
   * Invariante: `Σ lineTotalCents >= comboPriceCents`, con el exceso siempre
   * menor que la `quantity` de la línea que absorbió el resto — nunca exacto
   * al centavo a propósito (ver el comentario del design doc: el exceso va
   * para el local, nunca para el cliente, igual que el `floor` del descuento
   * porcentual).
   */
  applyFixedPrice(lines: PricedItem[], comboPriceCents: number): PricedItem[] {
    if (lines.length === 0) {
      return [];
    }

    const listTotal = lines.reduce(
      (sum, line) => sum + line.unitPriceCents * line.quantity,
      0,
    );

    if (listTotal === 0) {
      const adjusted = lines.map((line) => ({ ...line }));
      const first = adjusted[0];
      const unit = this.distributeWhole(comboPriceCents, first.quantity);
      first.unitPriceCents = unit;
      first.lineTotalCents = unit * first.quantity;
      return adjusted;
    }

    const adjusted = lines.map((line) => {
      const unitPriceCents = Math.floor(
        (comboPriceCents * line.unitPriceCents) / listTotal,
      );
      return {
        ...line,
        unitPriceCents,
        lineTotalCents: unitPriceCents * line.quantity,
      };
    });

    const sumLineTotals = adjusted.reduce(
      (sum, line) => sum + line.lineTotalCents,
      0,
    );
    const resto = comboPriceCents - sumLineTotals;

    if (resto > 0) {
      let winnerIndex = 0;
      let winnerOriginalUnitPriceCents = lines[0].unitPriceCents;
      for (let i = 1; i < lines.length; i++) {
        if (lines[i].unitPriceCents > winnerOriginalUnitPriceCents) {
          winnerOriginalUnitPriceCents = lines[i].unitPriceCents;
          winnerIndex = i;
        }
      }
      const winner = adjusted[winnerIndex];
      winner.unitPriceCents += Math.ceil(resto / winner.quantity);
      winner.lineTotalCents = winner.unitPriceCents * winner.quantity;
    }

    return adjusted;
  }

  /** `floor` + `ceil(resto/quantity)` del precio entero del combo sobre una sola unidad, para el caso `listTotal = 0`. */
  private distributeWhole(priceCents: number, quantity: number): number {
    const base = Math.floor(priceCents / quantity);
    const resto = priceCents - base * quantity;
    return resto > 0 ? base + Math.ceil(resto / quantity) : base;
  }
}

/**
 * Tipos del dominio de stock del dashboard, espejo exacto de lo que expone
 * el backend — ver `backend/src/modules/inventory/inventory.service.ts`
 * (`StockScreenRowDto`, Task 4 del plan de la pantalla de Stock, y
 * `DetailedMovementDto`, Task 5) y `inventory-admin.controller.ts`.
 *
 * `StockIngredient`/`StockMovement` copian sus DTO campo por campo, SIN
 * renombrar nada en el camino — igual principio que `lib/products/types.ts`
 * con `AdminProductListItem`/`AdminProductDetailDto`. `createdAt` viaja como
 * string ISO (el backend serializa el `Date` de Postgres como JSON antes de
 * llegar acá), igual que `OrderDto.createdAt` en `lib/orders/types.ts`.
 *
 * `stockQuantity`/`minStock` viajan como strings numéricas (columnas
 * `numeric` de Postgres, serializadas tal cual) — a diferencia de las
 * cantidades de receta de `lib/products/quantity.ts`, acá NO hay conversión
 * a milésimas: el valor que manda el backend es el mismo que se manda de
 * vuelta en `IngredientFormInput.minStock`
 * (ver `CreateIngredientInput`/`UpdateIngredientInput` en
 * `backend/src/modules/catalog/catalog.service.ts`).
 */

/** Fila de `GET /admin/inventory/ingredients` (admin-only, Task 4). */
export interface StockIngredient {
  ingredientId: string;
  name: string;
  unit: string;
  stockQuantity: string;
  minStock: string;
  belowMinimum: boolean;
  costPerUnitCents: number;
  /** Precio de la última compra con precio propio. `null` si nunca hubo una. */
  lastPurchaseCostCents: number | null;
  archived: boolean;
  /** Tiene movimientos o está en alguna receta: la unidad ya no se puede cambiar. */
  unitLocked: boolean;
}

/** Los únicos tres tipos que un movimiento manual puede tener — `consumption` lo escribe sólo el backend al aceptar un pedido, nunca este dashboard. */
export type MovementType = 'purchase' | 'waste' | 'adjustment';

/** Fila de `GET /admin/inventory/movements/detailed` (admin-only, Task 5). */
export interface StockMovement {
  id: string;
  ingredientId: string;
  ingredientName: string;
  /**
   * A diferencia de `MovementType` (los tres tipos que un movimiento MANUAL
   * puede tener, el universo que acepta `registerMovement`), acá el backend
   * (`DetailedMovementDto.type: StockMovementType`,
   * `inventory.service.ts`) también puede mandar `'consumption'` — un
   * movimiento automático que escribe `applyConsumption` al aceptar un
   * pedido, nunca este dashboard. Task 8 (panel del insumo) necesita poder
   * tipar esas filas sin un cast.
   */
  type: MovementType | 'consumption';
  quantity: string;
  reason: string | null;
  /** El entero legible de `orders.order_number`, nunca el uuid. `null` si no es un consumo. */
  orderNumber: number | null;
  /** `users.name` de quien lo cargó. `null` en los consumos automáticos. */
  createdByName: string | null;
  unitCostCents: number | null;
  createdAt: string;
}

/**
 * Cuerpo de `POST /admin/ingredients` y `PATCH /admin/ingredients/:id` (este
 * último como `Partial<IngredientFormInput>`) — espejo de
 * `CreateIngredientInput`/`UpdateIngredientInput` del backend, sin
 * `stockQuantity`: el stock inicial/los ajustes de stock viajan únicamente
 * por `registerMovement`, nunca por el alta/edición del insumo.
 */
export interface IngredientFormInput {
  name: string;
  unit: string;
  minStock: string;
  costPerUnitCents: number;
}

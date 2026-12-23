import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/**
 * Ingrediente de stock (insumo), usado tanto en recetas (`ProductIngredient`)
 * como en movimientos de stock (fuera del alcance de esta tarea).
 * `costPerUnitCents` es dinero: entero en centavos, nunca `numeric`/float.
 * `stockQuantity`/`minStock` son cantidades físicas (pueden ser fraccionarias,
 * ej. kilogramos), por eso sí usan `numeric`.
 */
@Entity('ingredients')
export class Ingredient {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({ type: 'varchar' })
  unit: string;

  @Column({
    name: 'stock_quantity',
    type: 'numeric',
    precision: 10,
    scale: 3,
    default: 0,
  })
  stockQuantity: string;

  @Column({
    name: 'min_stock',
    type: 'numeric',
    precision: 10,
    scale: 3,
    default: 0,
  })
  minStock: string;

  @Column({ name: 'cost_per_unit_cents', type: 'integer' })
  costPerUnitCents: number;

  /**
   * Archivado lógico (Task 1 del plan de Stock). `null` = vivo. Los
   * listados/selectores (`listIngredientsForAdmin`, `listStock`, la
   * validación de receta al guardar) filtran `deleted_at is null`; los
   * joins que resuelven una receta YA existente (`pricing.service.ts`,
   * `loadRecipeForAdmin`/`loadIngredients` en `catalog.service.ts`) no
   * filtran, a propósito: un insumo archivado que sigue en la receta de un
   * producto ya existente tiene que seguir resolviendo precio y detalle.
   */
  @Column({ name: 'deleted_at', type: 'timestamptz', nullable: true })
  deletedAt: Date | null;
}

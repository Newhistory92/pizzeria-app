import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { OrderItemHalf } from './order-item-half.entity';

/** Tipo de modificador aplicado a una mitad: agregar un extra o quitar un ingrediente base. */
export enum OrderItemModifierKind {
  ADD = 'add',
  REMOVE = 'remove',
}

/** Nombre del tipo enum de Postgres para `order_item_modifiers.kind`. */
export const ORDER_ITEM_MODIFIER_KIND_ENUM_NAME = 'order_item_modifier_kind';

/**
 * Modificador de una mitad de ítem: un `add` (opción de modificador elegida,
 * con costo) o un `remove` (ingrediente base quitado, sin costo). Cuelga de
 * `order_item_halves`, no de `order_items`, porque en una pizza mitad y
 * mitad cada mitad tiene sus propios extras/quitados.
 */
@Entity('order_item_modifiers')
export class OrderItemModifier {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_item_half_id', type: 'uuid' })
  orderItemHalfId: string;

  @ManyToOne(() => OrderItemHalf, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_item_half_id' })
  orderItemHalf: OrderItemHalf;

  @Column({
    type: 'enum',
    enum: OrderItemModifierKind,
    enumName: ORDER_ITEM_MODIFIER_KIND_ENUM_NAME,
  })
  kind: OrderItemModifierKind;

  @Column({ name: 'ingredient_id_snapshot', type: 'uuid', nullable: true })
  ingredientIdSnapshot: string | null;

  @Column({ name: 'option_id_snapshot', type: 'uuid', nullable: true })
  optionIdSnapshot: string | null;

  @Column({ name: 'name_snapshot', type: 'varchar' })
  nameSnapshot: string;

  @Column({ name: 'price_snapshot_cents', type: 'integer' })
  priceSnapshotCents: number;
}

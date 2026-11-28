import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { OrderItem } from './order-item.entity';

/** Posición de una mitad dentro de un ítem: pizza entera o mitad y mitad. */
export enum OrderItemHalfPosition {
  FULL = 'full',
  LEFT = 'left',
  RIGHT = 'right',
}

/** Nombre del tipo enum de Postgres para `order_item_halves.half`. */
export const ORDER_ITEM_HALF_POSITION_ENUM_NAME = 'order_item_half_position';

/**
 * Mitad de un ítem de pedido (1 fila si es pizza entera, 2 si es mitad y
 * mitad). Guarda snapshot del producto elegido para esa mitad.
 */
@Entity('order_item_halves')
export class OrderItemHalf {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_item_id', type: 'uuid' })
  orderItemId: string;

  @ManyToOne(() => OrderItem, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_item_id' })
  orderItem: OrderItem;

  @Column({
    type: 'enum',
    enum: OrderItemHalfPosition,
    enumName: ORDER_ITEM_HALF_POSITION_ENUM_NAME,
  })
  half: OrderItemHalfPosition;

  @Column({ name: 'product_name_snapshot', type: 'varchar' })
  productNameSnapshot: string;

  @Column({ name: 'price_snapshot_cents', type: 'integer' })
  priceSnapshotCents: number;
}

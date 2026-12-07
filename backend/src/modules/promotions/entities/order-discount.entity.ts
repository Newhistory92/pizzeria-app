import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import { Order } from '../../orders/entities/order.entity';

/** De dónde vino un descuento aplicado a un pedido. */
export enum DiscountOrigin {
  PROMOTION = 'promotion',
  COUPON = 'coupon',
  LOYALTY_REWARD = 'loyalty_reward',
  QUOTE_HONOR = 'quote_honor',
}

/** Nombre del tipo enum de Postgres para `order_discounts.origin`. */
export const DISCOUNT_ORIGIN_ENUM_NAME = 'discount_origin';

/**
 * Descuento aplicado a un pedido. `source_id` apunta a la `Promotion`,
 * `Coupon` o `LoyaltyReward` que lo originó (sin FK: cada origen tiene su
 * propia tabla, y `quote_honor` no tiene fuente); nulo para ese último caso.
 * `label_snapshot` guarda el nombre a mostrar en el momento del pedido, y
 * `amount_cents` el monto descontado (dinero, centavos), por si la fuente
 * cambia o se borra después.
 */
@Entity('order_discounts')
export class OrderDiscount {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ name: 'order_id', type: 'uuid' })
  @Index('IDX_order_discounts_order')
  orderId: string;

  @ManyToOne(() => Order, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'order_id' })
  order: Order;

  @Column({
    type: 'enum',
    enum: DiscountOrigin,
    enumName: DISCOUNT_ORIGIN_ENUM_NAME,
  })
  origin: DiscountOrigin;

  @Column({ name: 'source_id', type: 'uuid', nullable: true })
  sourceId: string | null;

  @Column({ name: 'label_snapshot', type: 'varchar' })
  labelSnapshot: string;

  @Column({ name: 'amount_cents', type: 'integer' })
  amountCents: number;

  @CreateDateColumn({ name: 'created_at', type: 'timestamptz' })
  createdAt: Date;
}

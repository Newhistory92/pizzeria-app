import {
  Column,
  Entity,
  PrimaryGeneratedColumn,
  Unique,
} from 'typeorm';
import { DiscountType } from './promotion.entity';

/** Nombre del tipo enum de Postgres para `coupons.discount_type` (distinto de promociones). */
export const COUPON_DISCOUNT_TYPE_ENUM_NAME = 'coupon_discount_type';

/**
 * Cupón canjeable por código. Los campos `*_cents` son dinero (entero en
 * centavos). El descuento vive en una de dos columnas excluyentes según
 * `discount_type`: `discount_percent` (0-100, no es dinero) para `percent`,
 * o `discount_amount_cents` (dinero, centavos) para `fixed`. Nunca ambas.
 * Los límites nulos significan "sin límite".
 */
@Entity('coupons')
@Unique('UQ_coupons_code', ['code'])
export class Coupon {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  code: string;

  @Column({
    name: 'discount_type',
    type: 'enum',
    enum: DiscountType,
    enumName: COUPON_DISCOUNT_TYPE_ENUM_NAME,
  })
  discountType: DiscountType;

  @Column({ name: 'discount_percent', type: 'smallint', nullable: true })
  discountPercent: number | null;

  @Column({ name: 'discount_amount_cents', type: 'integer', nullable: true })
  discountAmountCents: number | null;

  @Column({ name: 'max_discount_amount_cents', type: 'integer', nullable: true })
  maxDiscountAmountCents: number | null;

  @Column({ name: 'min_order_amount_cents', type: 'integer', default: 0 })
  minOrderAmountCents: number;

  @Column({ name: 'usage_limit_per_user', type: 'integer', nullable: true })
  usageLimitPerUser: number | null;

  @Column({ name: 'usage_limit_total', type: 'integer', nullable: true })
  usageLimitTotal: number | null;

  @Column({ name: 'valid_from', type: 'timestamptz', nullable: true })
  validFrom: Date | null;

  @Column({ name: 'valid_to', type: 'timestamptz', nullable: true })
  validTo: Date | null;

  @Column({ type: 'boolean', default: true })
  active: boolean;
}

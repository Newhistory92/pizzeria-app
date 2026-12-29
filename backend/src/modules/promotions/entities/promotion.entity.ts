import { Column, Entity, PrimaryGeneratedColumn } from 'typeorm';

/** Tipo de descuento: porcentaje sobre el subtotal, monto fijo, o envío gratis. */
export enum DiscountType {
  PERCENT = 'percent',
  FIXED = 'fixed',
  FREE_DELIVERY = 'free_delivery',
}

/** Nombre del tipo enum de Postgres para `promotions.discount_type`. */
export const PROMOTION_DISCOUNT_TYPE_ENUM_NAME = 'promotion_discount_type';

/**
 * Promoción automática por día de semana y franja horaria. `start_time` /
 * `end_time` son `time` (sin fecha ni zona) para que una franja pueda cruzar
 * medianoche (ej. 22:00 a 02:00). `days_of_week` usa la misma convención que
 * `BusinessHours` (0 = domingo ... 6 = sábado).
 *
 * El descuento vive en una de dos columnas excluyentes según `discount_type`:
 * `discount_percent` (0-100, no es dinero) para `percent`, o
 * `discount_amount_cents` (dinero, centavos) para `fixed`. Nunca ambas.
 */
@Entity('promotions')
export class Promotion {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar' })
  name: string;

  @Column({
    name: 'discount_type',
    type: 'enum',
    enum: DiscountType,
    enumName: PROMOTION_DISCOUNT_TYPE_ENUM_NAME,
  })
  discountType: DiscountType;

  @Column({ name: 'discount_percent', type: 'smallint', nullable: true })
  discountPercent: number | null;

  @Column({ name: 'discount_amount_cents', type: 'integer', nullable: true })
  discountAmountCents: number | null;

  @Column({ name: 'days_of_week', type: 'smallint', array: true })
  daysOfWeek: number[];

  @Column({ name: 'start_time', type: 'time' })
  startTime: string;

  @Column({ name: 'end_time', type: 'time' })
  endTime: string;

  @Column({ type: 'boolean', default: true })
  active: boolean;

  /** Foto del banner (detalle), subida desde el admin. `null` sin foto. */
  @Column({ name: 'image_url', type: 'varchar', nullable: true })
  imageUrl: string | null;

  /** Foto del banner (tarjeta/miniatura), subida desde el admin. */
  @Column({ name: 'image_thumb_url', type: 'varchar', nullable: true })
  imageThumbUrl: string | null;

  /**
   * Producto al que lleva el banner en la app móvil. `null` = lleva al menú
   * general (comportamiento previo, sin cambios).
   */
  @Column({ name: 'product_id', type: 'uuid', nullable: true })
  productId: string | null;
}
